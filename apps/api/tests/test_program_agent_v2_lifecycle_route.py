"""Program Agent V2 Step 12 — lifecycle route tests."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import coaching_program_agent_v2
from app.services.coaching_auth import require_coach
from app.services.program_agent_v2_lifecycle_contracts import ProgramWeekLifecycleStatus

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_lifecycle import _create_command  # noqa: E402


def _app(repo=None) -> TestClient:
    app = FastAPI()
    app.include_router(coaching_program_agent_v2.router)
    app.include_router(coaching_program_agent_v2.client_router)
    app.dependency_overrides[require_coach] = lambda: {"id": "coach-12345678", "handle": "jacob"}
    if repo is not None:
        app.dependency_overrides[coaching_program_agent_v2.get_lifecycle_repository] = lambda: repo
    return TestClient(app)


def test_get_lifecycle_repository_returns_postgres(monkeypatch: Any) -> None:
    monkeypatch.setenv("SUPABASE_DB_URL", "postgresql://test@localhost/testdb")
    coaching_program_agent_v2._repo_singleton = None
    repo = coaching_program_agent_v2.get_lifecycle_repository()
    from app.services.program_agent_v2_lifecycle_postgres import PostgresProgramAgentV2LifecycleRepository

    assert isinstance(repo, PostgresProgramAgentV2LifecycleRepository)
    coaching_program_agent_v2._repo_singleton = None


def test_lifecycle_feature_disabled(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_LIFECYCLE_ENABLED", "0")
    client = _app()
    resp = client.post(
        "/coaching/coach/program-agent-v2/programs",
        json={},
        headers={"Idempotency-Key": "k1"},
    )
    assert resp.status_code == 404


def test_missing_idempotency_key(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_LIFECYCLE_ENABLED", "1")
    client = _app()
    resp = client.post("/coaching/coach/program-agent-v2/programs", json={})
    assert resp.status_code == 422


def test_create_calls_service_once(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_LIFECYCLE_ENABLED", "1")
    command = _create_command()
    client = _app()
    from app.services.program_agent_v2_lifecycle_contracts import ProgramLifecycleRecord

    record = ProgramLifecycleRecord.model_validate(
        {
            "program_id": "program-12345678",
            "client_id": "client-12345678",
            "coach_id": "coach-12345678",
            "coaching_relationship_id": "relationship-12345678",
            "lifecycle_status": "draft",
            "current_active_week_number": None,
            "latest_staged_week_number": 1,
            "lock_version": 1,
            "weeks": [],
            "created_at": "2026-07-18T12:00:00+00:00",
            "updated_at": "2026-07-18T12:00:00+00:00",
        }
    )
    with mock.patch(
        "app.routers.coaching_program_agent_v2.create_program_from_reviewed_week",
        return_value=record,
    ) as create:
        resp = client.post(
            "/coaching/coach/program-agent-v2/programs",
            json=command.model_dump(mode="json"),
            headers={"Idempotency-Key": "create-route-1"},
        )
    assert resp.status_code == 201
    assert create.call_count == 1


def test_save_flag_rejected(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_LIFECYCLE_ENABLED", "1")
    client = _app()
    body = _create_command().model_dump(mode="json")
    body["save"] = True
    resp = client.post(
        "/coaching/coach/program-agent-v2/programs",
        json=body,
        headers={"Idempotency-Key": "k-save"},
    )
    assert resp.status_code == 422


def test_generation_feature_disabled(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_LIFECYCLE_ENABLED", "1")
    monkeypatch.setenv("PROGRAM_AGENT_V2_NEXT_WEEK_GENERATION_ENABLED", "0")
    client = _app()
    resp = client.post(
        "/coaching/coach/program-agent-v2/programs/p1/weeks/1/generate-next",
        json={"expected_program_lock_version": 1},
        headers={"Idempotency-Key": "gen-1"},
    )
    assert resp.status_code == 404
