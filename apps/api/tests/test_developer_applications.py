import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import feedback
from app.services import developer_application_review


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

    def table(self, name):
        assert name == "developer_applications"
        return self.table_client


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


def test_submit_developer_application_persists_resume_and_fields() -> None:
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
                "age": "20",
                "school": "FitFo University",
                "github_url": "https://github.com/ada",
                "portfolio_url": "",
                "linkedin_url": "",
                "instagram_url": "",
                "video_url": "https://www.loom.com/share/example",
                "agree_review": "true",
            },
            files={"resume": ("Ada Resume.pdf", b"%PDF-1.7\nresume", "application/pdf")},
        )

    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert upload.call_args.kwargs["bucket"] == "developer-applications"
    assert supabase.table_client.payload["email"] == "ada@example.com"
    assert supabase.table_client.payload["resume_filename"] == "Ada Resume.pdf"
    assert supabase.table_client.payload["video_url"].startswith("https://")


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
