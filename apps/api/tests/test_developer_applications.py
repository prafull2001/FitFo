import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.routers import feedback
from app.services import developer_application_review
from app.services.developer_application_compat import split_legacy_metadata


class _FakeTable:
    def __init__(self) -> None:
        self.payload = None

    def insert(self, payload):
        self.payload = payload
        return self

    def execute(self):
        return SimpleNamespace(data=[{"id": self.payload["id"]}])


class _FakeSupabase:
    def __init__(self) -> None:
        self.table_client = _FakeTable()
        self.storage = _FakeStorage()

    def table(self, name):
        assert name == "developer_applications"
        return self.table_client


class _LegacySchemaTable(_FakeTable):
    def __init__(self) -> None:
        super().__init__()
        self.payloads = []

    def insert(self, payload):
        self.payload = payload
        self.payloads.append(payload)
        return self

    def execute(self):
        if "phone" in self.payload:
            raise RuntimeError(
                "PGRST204: Could not find the 'phone' column of "
                "'developer_applications' in the schema cache"
            )
        return super().execute()


class _LegacySchemaSupabase(_FakeSupabase):
    def __init__(self) -> None:
        self.table_client = _LegacySchemaTable()
        self.storage = _FakeStorage()


class _FakeBucket:
    def create_signed_upload_url(self, path):
        return {"token": "signed-video-token", "path": path}


class _FakeStorage:
    def from_(self, bucket):
        assert bucket == "developer-application-videos"
        return _FakeBucket()


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(feedback.router)
    return TestClient(app)


def test_validate_developer_resume_accepts_pdf() -> None:
    suffix, content_type = feedback._validate_developer_resume(
        "resume.pdf", b"%PDF-1.7\ncontent"
    )
    assert suffix == ".pdf"
    assert content_type == "application/pdf"


def test_validate_developer_resume_rejects_spoofed_extension() -> None:
    try:
        feedback._validate_developer_resume("resume.pdf", b"not really a pdf")
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 422
    else:
        raise AssertionError("spoofed resume should be rejected")


def test_developer_application_requires_complete_video_url() -> None:
    try:
        feedback._clean_application_url("loom.com/video", label="Intro video")
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 422
    else:
        raise AssertionError("incomplete URL should be rejected")


def test_submit_developer_application_allows_no_video() -> None:
    supabase = _FakeSupabase()
    future = datetime(2099, 1, 1, tzinfo=timezone.utc)
    with (
        patch.object(feedback, "_developer_application_deadline", return_value=future),
        patch.object(feedback, "_find_active_developer_application", return_value=None),
        patch.object(feedback, "upload_bytes_to_storage") as upload,
        patch.object(feedback, "get_supabase", return_value=supabase),
    ):
        response = _client().post(
            "/feedback/developer-application",
            data={
                "full_name": "Ada Lovelace",
                "email": "ADA@example.com",
                "phone": "+1 555 123 4567",
                "age": "20",
                "school": "FitFo University",
                "github_url": "https://github.com/ada",
                "portfolio_url": "",
                "linkedin_url": "",
                "instagram_url": "",
                "agree_review": "true",
            },
            files={"resume": ("Ada Resume.pdf", b"%PDF-1.7\nresume", "application/pdf")},
        )

    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert upload.call_args.kwargs["bucket"] == "developer-applications"
    assert supabase.table_client.payload["email"] == "ada@example.com"
    assert supabase.table_client.payload["phone"] == "+1 555 123 4567"
    assert supabase.table_client.payload["resume_filename"] == "Ada Resume.pdf"
    assert supabase.table_client.payload["video_url"] is None
    assert supabase.table_client.payload["video_filename"] is None


def test_submit_falls_back_when_production_schema_is_behind() -> None:
    supabase = _LegacySchemaSupabase()
    future = datetime(2099, 1, 1, tzinfo=timezone.utc)
    with (
        patch.object(feedback, "_developer_application_deadline", return_value=future),
        patch.object(feedback, "_find_active_developer_application", return_value=None),
        patch.object(feedback, "upload_bytes_to_storage"),
        patch.object(feedback, "get_supabase", return_value=supabase),
    ):
        response = _client().post(
            "/feedback/developer-application",
            data={
                "full_name": "Ada Lovelace",
                "email": "ada@example.com",
                "phone": "+1 555 123 4567",
                "age": "20",
                "school": "FitFo University",
                "video_url": "https://youtube.com/watch?v=example",
                "agree_review": "true",
            },
            files={"resume": ("resume.pdf", b"%PDF-1.7\nresume", "application/pdf")},
        )

    assert response.status_code == 200
    assert len(supabase.table_client.payloads) == 2
    legacy_payload = supabase.table_client.payloads[-1]
    assert "phone" not in legacy_payload
    assert legacy_payload["video_url"] == "https://youtube.com/watch?v=example"
    metadata, visible_notes = split_legacy_metadata(legacy_payload["admin_notes"])
    assert metadata["phone"] == "+1 555 123 4567"
    assert visible_notes is None


def test_saved_duplicate_returns_success_instead_of_blocking_resubmission() -> None:
    future = datetime(2099, 1, 1, tzinfo=timezone.utc)
    duplicate = {
        "id": "saved-application",
        "status": "new",
        "video_url": "",
        "video_uploaded_at": None,
    }
    with (
        patch.object(feedback, "_developer_application_deadline", return_value=future),
        patch.object(
            feedback,
            "_find_active_developer_application",
            return_value=duplicate,
        ),
    ):
        response = _client().post(
            "/feedback/developer-application",
            data={
                "full_name": "Alec Dron",
                "email": "alec@example.com",
                "phone": "+1 555 123 4567",
                "age": "20",
                "school": "FitFo University",
                "agree_review": "true",
            },
            files={"resume": ("resume.pdf", b"%PDF-1.7\nresume", "application/pdf")},
        )

    assert response.status_code == 200
    assert response.json() == {
        "ok": True,
        "id": "saved-application",
        "application_already_saved": True,
        "video_already_uploaded": False,
        "video_link_saved": False,
    }


def test_saved_duplicate_does_not_fail_for_a_different_optional_video() -> None:
    future = datetime(2099, 1, 1, tzinfo=timezone.utc)
    duplicate = {
        "id": "saved-application",
        "status": "new",
        "video_path": "saved-application/original.mp4",
        "video_size_bytes": 100,
        "video_content_type": "video/mp4",
        "video_uploaded_at": None,
    }
    with (
        patch.object(feedback, "_developer_application_deadline", return_value=future),
        patch.object(
            feedback,
            "_find_active_developer_application",
            return_value=duplicate,
        ),
    ):
        response = _client().post(
            "/feedback/developer-application",
            data={
                "full_name": "Alec Dron",
                "email": "alec@example.com",
                "phone": "+1 555 123 4567",
                "age": "20",
                "school": "FitFo University",
                "video_filename": "retry.mp4",
                "video_content_type": "video/mp4",
                "video_size_bytes": "200",
                "agree_review": "true",
            },
            files={"resume": ("resume.pdf", b"%PDF-1.7\nresume", "application/pdf")},
        )

    assert response.status_code == 200
    assert response.json()["application_already_saved"] is True
    assert response.json()["video_upload_skipped"] is True


def test_fifty_mb_video_metadata_is_allowed_for_resumable_upload() -> None:
    filename, content_type, size = feedback._validate_developer_video_metadata(
        "intro.mov",
        "video/quicktime",
        50 * 1024 * 1024,
    )
    assert filename == "intro.mov"
    assert content_type == "video/quicktime"
    assert size == 50 * 1024 * 1024


def test_video_over_current_storage_limit_is_rejected() -> None:
    with pytest.raises(HTTPException) as exception:
        feedback._validate_developer_video_metadata(
            "intro.mp4",
            "video/mp4",
            50 * 1024 * 1024 + 1,
        )

    assert exception.value.status_code == 422
    assert "50 MB upload limit" in exception.value.detail
    assert "public video link" in exception.value.detail


def test_video_tus_endpoint_uses_signed_upload_route() -> None:
    # Signed upload tokens are only accepted on the `/sign` route; the plain
    # resumable route requires a bearer token the public form cannot send.
    with patch.dict(
        "os.environ", {"SUPABASE_URL": "https://abcdefgh.supabase.co"}, clear=False
    ):
        endpoint = feedback._developer_video_tus_endpoint()
    assert endpoint == (
        "https://abcdefgh.storage.supabase.co/storage/v1/upload/resumable/sign"
    )


def test_submit_with_video_file_returns_direct_resumable_upload_ticket() -> None:
    supabase = _FakeSupabase()
    future = datetime(2099, 1, 1, tzinfo=timezone.utc)
    with (
        patch.object(feedback, "_developer_application_deadline", return_value=future),
        patch.object(feedback, "_find_active_developer_application", return_value=None),
        patch.object(feedback, "upload_bytes_to_storage"),
        patch.object(feedback, "get_supabase", return_value=supabase),
        patch.object(
            feedback,
            "_developer_video_tus_endpoint",
            return_value="https://project.storage.supabase.co/storage/v1/upload/resumable",
        ),
    ):
        response = _client().post(
            "/feedback/developer-application",
            data={
                "full_name": "Grace Hopper",
                "email": "grace@example.com",
                "phone": "+1 555 987 6543",
                "age": "21",
                "school": "FitFo University",
                "video_url": "",
                "video_filename": "intro.mov",
                "video_content_type": "video/quicktime",
                "video_size_bytes": str(40 * 1024 * 1024),
                "agree_review": "true",
            },
            files={"resume": ("resume.pdf", b"%PDF-1.7\nresume", "application/pdf")},
        )

    assert response.status_code == 200
    payload = response.json()
    assert payload["video_upload"]["token"] == "signed-video-token"
    assert payload["video_upload"]["bucket"] == "developer-application-videos"
    assert payload["video_upload"]["path"].endswith("/intro.mov")
    assert supabase.table_client.payload["video_size_bytes"] == 40 * 1024 * 1024


def test_ai_review_is_normalized_and_does_not_receive_age_or_school() -> None:
    response = {
        "score": 108,
        "recommendation": "strong_interview",
        "summary": "Shipped multiple production systems and shows clear ownership.",
        "strengths": ["Production ownership", "Strong project evidence"],
        "concerns": ["Ask about collaboration"],
    }
    chat = AsyncMock(return_value=response)
    application = {
        "age": 20,
        "school": "Prestigious University",
        "github_url": "https://github.com/ada",
        "portfolio_url": None,
        "linkedin_url": None,
        "instagram_url": None,
        "video_url": "https://loom.com/share/example",
        "resume_filename": "resume.doc",
        "resume_content_type": "application/msword",
    }
    with (
        patch.object(developer_application_review.llm_json, "chat_json", chat),
        patch.object(
            developer_application_review.llm_json,
            "model",
            return_value="test-model",
        ),
    ):
        result = asyncio.run(
            developer_application_review.review_application(
                application,
                resume_content=bytes.fromhex("D0CF11E0") + b"legacy doc",
            )
        )

    assert result["ai_score"] == 100
    assert result["ai_recommendation"] == "strong_interview"
    assert result["ai_model"] == "test-model"
    payload = chat.await_args.args[1]
    assert "age" not in str(payload).lower()
    assert "school" not in str(payload).lower()
    assert "Prestigious University" not in str(payload)
