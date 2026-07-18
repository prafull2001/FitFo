"""Program Agent V2 Step 9 — admin route tests."""

from __future__ import annotations

from typing import Any
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers.admin_auth import require_admin_users_access
from app.routers import admin_program_agent_v2
from app.services.program_agent_v2_preview_contracts import (
    PreviewErrorType,
    PreviewResultStatus,
    PreviewSideEffectSummary,
    PreviewStage,
    PreviewStageResult,
    PreviewStageStatus,
    ProgramAgentV2PreviewError,
    ProgramAgentV2PreviewResponse,
)
from app.services.program_agent_v2_planner_contracts import InitialWeekPlanningBlocked


def _app() -> TestClient:
    app = FastAPI()
    app.include_router(admin_program_agent_v2.router)
    app.dependency_overrides[require_admin_users_access] = lambda: None
    return TestClient(app)


def _stages(
    *,
    fail_at: PreviewStage | None = None,
    block_planning: bool = False,
) -> tuple[PreviewStageResult, ...]:
    out: list[PreviewStageResult] = []
    failed = False
    for stage in PreviewStage:
        if failed:
            out.append(
                PreviewStageResult(
                    stage=stage,
                    status=PreviewStageStatus.NOT_RUN,
                    summary=f"{stage.value} not run",
                )
            )
            continue
        if fail_at is not None and stage == fail_at:
            out.append(
                PreviewStageResult(
                    stage=stage,
                    status=PreviewStageStatus.FAILED,
                    summary="failed",
                )
            )
            failed = True
            continue
        if block_planning and stage == PreviewStage.PLANNING:
            out.append(
                PreviewStageResult(
                    stage=stage,
                    status=PreviewStageStatus.BLOCKED,
                    summary="blocked",
                )
            )
            failed = True
            continue
        if block_planning and stage in {PreviewStage.ASSEMBLY, PreviewStage.QUALITY}:
            out.append(
                PreviewStageResult(
                    stage=stage,
                    status=PreviewStageStatus.NOT_RUN,
                    summary="not run",
                )
            )
            continue
        out.append(
            PreviewStageResult(
                stage=stage,
                status=PreviewStageStatus.SUCCEEDED,
                summary="ok",
            )
        )
    return tuple(out)


def test_feature_disabled(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "0")
    monkeypatch.setenv("ADMIN_USERS_ENABLED", "1")
    monkeypatch.setenv("ADMIN_API_TOKEN", "test-admin-token")
    client = TestClient(admin_program_agent_v2.router)  # type: ignore[arg-type]
    # Mount on app with real auth
    app = FastAPI()
    app.include_router(admin_program_agent_v2.router)
    client = TestClient(app)
    resp = client.post(
        "/admin/program-agent-v2/preview",
        json={"snapshot": {"intake": {"primary_goal": "build_muscle"}}},
        headers={"X-Admin-Token": "test-admin-token"},
    )
    assert resp.status_code == 503
    assert "disabled" in resp.json()["detail"].lower()


def test_unauthenticated_rejected(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    monkeypatch.setenv("ADMIN_USERS_ENABLED", "1")
    monkeypatch.setenv("ADMIN_API_TOKEN", "test-admin-token")
    app = FastAPI()
    app.include_router(admin_program_agent_v2.router)
    client = TestClient(app)
    resp = client.post(
        "/admin/program-agent-v2/preview",
        json={"snapshot": {"intake": {"primary_goal": "build_muscle"}}},
    )
    assert resp.status_code == 401


def test_invalid_request_422(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    resp = client.post("/admin/program-agent-v2/preview", json={"snapshot": {}})
    assert resp.status_code == 422


def test_save_flag_rejected(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    resp = client.post(
        "/admin/program-agent-v2/preview",
        json={"snapshot": {"a": 1}, "save": True},
    )
    assert resp.status_code == 422


def test_ready_200(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    with mock.patch(
        "app.routers.admin_program_agent_v2.get_preview_model_client",
        return_value=object(),
    ), mock.patch(
        "app.routers.admin_program_agent_v2.run_program_agent_v2_preview",
        return_value=_live_ready_response(),
    ) as run:
        resp = client.post(
            "/admin/program-agent-v2/preview",
            json={
                "snapshot": {"intake": {"primary_goal": "build_muscle", "x": 1}},
                "limit_per_role": 3,
            },
        )
    assert resp.status_code == 200
    assert resp.json()["status"] == "ready"
    assert run.call_count == 1
    assert "snapshot" not in resp.json()


def _live_ready_response() -> ProgramAgentV2PreviewResponse:
    """Build a contract-valid ready response using the real preview service."""
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from test_program_agent_v2_assembler import _snapshot
    from test_program_agent_v2_preview import CountingClient
    from app.services.program_agent_v2_preview import run_program_agent_v2_preview
    from app.services.program_agent_v2_preview_contracts import ProgramAgentV2PreviewRequest

    return run_program_agent_v2_preview(
        ProgramAgentV2PreviewRequest(
            snapshot=_snapshot(days=1, session_minutes=75),
            limit_per_role=3,
        ),
        model_client=CountingClient(),
    )


def test_blocked_200(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    blocked = ProgramAgentV2PreviewResponse(
        status=PreviewResultStatus.BLOCKED,
        stages=_stages(block_planning=True),
        planning_decision=InitialWeekPlanningBlocked(
            block_reasons=("missing: equipment",)
        ),
        block_reasons=("missing: equipment",),
        blocked_stage=PreviewStage.PLANNING,
    )
    with mock.patch(
        "app.routers.admin_program_agent_v2.get_preview_model_client",
        return_value=object(),
    ), mock.patch(
        "app.routers.admin_program_agent_v2.run_program_agent_v2_preview",
        return_value=blocked,
    ):
        resp = client.post(
            "/admin/program-agent-v2/preview",
            json={"snapshot": {"intake": {"primary_goal": "build_muscle"}}},
        )
    assert resp.status_code == 200
    assert resp.json()["status"] == "blocked"


def test_model_unavailable_503(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    from app.services.program_agent_v2_planner import ProgramAgentV2ModelUnavailableError

    with mock.patch(
        "app.routers.admin_program_agent_v2.get_preview_model_client",
        side_effect=ProgramAgentV2ModelUnavailableError("no model"),
    ):
        resp = client.post(
            "/admin/program-agent-v2/preview",
            json={"snapshot": {"intake": {"primary_goal": "build_muscle"}}},
        )
    assert resp.status_code == 503


def test_transport_502(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    err = ProgramAgentV2PreviewResponse(
        status=PreviewResultStatus.ERROR,
        stages=_stages(fail_at=PreviewStage.PLANNING),
        error=ProgramAgentV2PreviewError(
            type=PreviewErrorType.PLANNER_TRANSPORT_ERROR,
            stage=PreviewStage.PLANNING,
            message="planner transport failure",
            retryable=True,
        ),
    )
    with mock.patch(
        "app.routers.admin_program_agent_v2.get_preview_model_client",
        return_value=object(),
    ), mock.patch(
        "app.routers.admin_program_agent_v2.run_program_agent_v2_preview",
        return_value=err,
    ):
        resp = client.post(
            "/admin/program-agent-v2/preview",
            json={"snapshot": {"intake": {"primary_goal": "build_muscle"}}},
        )
    assert resp.status_code == 502


def test_unexpected_500_safe(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    with mock.patch(
        "app.routers.admin_program_agent_v2.get_preview_model_client",
        return_value=object(),
    ), mock.patch(
        "app.routers.admin_program_agent_v2.run_program_agent_v2_preview",
        side_effect=RuntimeError("boom stack"),
    ):
        resp = client.post(
            "/admin/program-agent-v2/preview",
            json={"snapshot": {"intake": {"primary_goal": "build_muscle"}}},
        )
    assert resp.status_code == 500
    detail = str(resp.json()["detail"]).lower()
    assert "boom stack" not in detail
    assert "traceback" not in detail


def test_no_write_services_called(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    with mock.patch(
        "app.routers.admin_program_agent_v2.get_preview_model_client",
        return_value=object(),
    ), mock.patch(
        "app.routers.admin_program_agent_v2.run_program_agent_v2_preview",
        return_value=_live_ready_response(),
    ), mock.patch(
        "app.services.coaching_programs.create_program",
        wraps=None,
    ) as create_program, mock.patch(
        "app.services.job_queue.enqueue_pipeline_job",
        create=True,
    ) as enqueue, mock.patch(
        "app.services.expo_push.send_push",
        create=True,
    ) as send_push:
        # Patch known write/dispatch entry points if importable.
        try:
            import app.services.coaching_programs as cp

            monkeypatch.setattr(cp, "create_program", mock.Mock(name="create_program"))
            create_spy = cp.create_program
        except Exception:  # noqa: BLE001
            create_spy = create_program
        resp = client.post(
            "/admin/program-agent-v2/preview",
            json={"snapshot": {"intake": {"primary_goal": "build_muscle", "z": 1}}},
        )
    assert resp.status_code == 200
    assert resp.json()["side_effects"]["database_writes"] == 0
    assert resp.json()["side_effects"]["programs_created"] == 0
    assert getattr(create_spy, "call_count", 0) == 0
    assert getattr(enqueue, "call_count", 0) == 0
    assert getattr(send_push, "call_count", 0) == 0


def test_route_is_synchronous_def(monkeypatch: Any) -> None:
    import asyncio
    import inspect

    from app.routers.admin_program_agent_v2 import preview_program_agent_v2

    assert not asyncio.iscoroutinefunction(preview_program_agent_v2)
    assert inspect.isfunction(preview_program_agent_v2)


def test_route_calls_preview_once(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    with mock.patch(
        "app.routers.admin_program_agent_v2.get_preview_model_client",
        return_value=object(),
    ), mock.patch(
        "app.routers.admin_program_agent_v2.run_program_agent_v2_preview",
        return_value=_live_ready_response(),
    ) as run:
        client.post(
            "/admin/program-agent-v2/preview",
            json={"snapshot": {"intake": {"primary_goal": "build_muscle", "y": 1}}},
        )
    assert run.call_count == 1


def test_non_admin_rejected(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    monkeypatch.setenv("ADMIN_USERS_ENABLED", "1")
    monkeypatch.setenv("ADMIN_API_TOKEN", "test-admin-token")
    app = FastAPI()
    app.include_router(admin_program_agent_v2.router)
    client = TestClient(app)
    resp = client.post(
        "/admin/program-agent-v2/preview",
        json={"snapshot": {"intake": {"primary_goal": "build_muscle"}}},
        headers={"X-Admin-Token": "wrong-token"},
    )
    assert resp.status_code == 401


def test_publish_and_calendar_flags_rejected(monkeypatch: Any) -> None:
    monkeypatch.setenv("PROGRAM_AGENT_V2_PREVIEW_ENABLED", "1")
    client = _app()
    for flag in ("publish", "activate", "calendar_sync"):
        resp = client.post(
            "/admin/program-agent-v2/preview",
            json={"snapshot": {"a": 1}, flag: True},
        )
        assert resp.status_code == 422, flag
