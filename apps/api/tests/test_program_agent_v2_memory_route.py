"""Program Agent V2 Step 13 — memory route tests."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import coaching_program_agent_v2_memory
from app.services.coaching_auth import require_coach

sys.path.insert(0, str(Path(__file__).resolve().parent))


def _app(repo=None) -> TestClient:
    app = FastAPI()
    app.include_router(coaching_program_agent_v2_memory.router)
    app.dependency_overrides[require_coach] = lambda: {"id": "coach-12345678", "handle": "jacob"}
    if repo is not None:
        app.dependency_overrides[coaching_program_agent_v2_memory.get_memory_repository] = lambda: repo
    return TestClient(app)


def test_get_memory_repository_returns_postgres(monkeypatch: Any) -> None:
    monkeypatch.setenv("SUPABASE_DB_URL", "postgresql://test@localhost/testdb")
    coaching_program_agent_v2_memory._repo_singleton = None
    repo = coaching_program_agent_v2_memory.get_memory_repository()
    from app.services.program_agent_v2_memory_postgres import PostgresProgramAgentV2MemoryRepository

    assert isinstance(repo, PostgresProgramAgentV2MemoryRepository)
    coaching_program_agent_v2_memory._repo_singleton = None


def test_memory_feature_disabled(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_MEMORY_ENABLED", "0")
    client = _app()
    resp = client.post(
        "/coaching/coach/program-agent-v2/memory/proposals/generate",
        json={
            "client_id": "client-12345678",
            "coaching_relationship_id": "relationship-12345678",
            "through_week_revision_id": "weekrev-12345678",
            "expected_latest_completed_week_number": 1,
        },
        headers={"Idempotency-Key": "k1"},
    )
    assert resp.status_code == 404


def test_missing_idempotency_key(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_MEMORY_ENABLED", "1")
    monkeypatch.setenv("SUPABASE_DB_URL", "postgresql://test@localhost/testdb")
    client = _app()
    resp = client.post(
        "/coaching/coach/program-agent-v2/memory/proposals/generate",
        json={
            "client_id": "client-12345678",
            "coaching_relationship_id": "relationship-12345678",
            "through_week_revision_id": "weekrev-12345678",
            "expected_latest_completed_week_number": 1,
        },
    )
    assert resp.status_code == 422


def test_list_memory_client_safe(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_MEMORY_ENABLED", "1")
    monkeypatch.setenv("SUPABASE_DB_URL", "postgresql://test@localhost/testdb")
    from app.services.program_agent_v2_memory_repository import InMemoryProgramAgentV2MemoryRepository

    repo = InMemoryProgramAgentV2MemoryRepository(
        membership_checker=lambda coach, client: coach == "coach-12345678"
    )
    client = _app(repo=repo)
    with mock.patch(
        "app.routers.coaching_program_agent_v2_memory.load_approved_memory_context",
        return_value=mock.Mock(model_dump=lambda mode="json": {"context_fingerprint": "a" * 64}),
    ):
        resp = client.get("/coaching/coach/program-agent-v2/memory/clients/client-12345678/memory")
    assert resp.status_code == 200
    assert "evidence_fingerprint" not in resp.text
