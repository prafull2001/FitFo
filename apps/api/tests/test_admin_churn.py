from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from unittest.mock import patch

from app.services import admin_churn


class _FakeResult:
    def __init__(self, data: list[dict[str, Any]]) -> None:
        self.data = data


class _FakeQuery:
    def __init__(self, table: str, store: dict[str, list[dict[str, Any]]]) -> None:
        self._table = table
        self._store = store
        self._in_filters: list[tuple[str, set[Any]]] = []
        self._eq_filters: list[tuple[str, Any]] = []
        self._limit: Optional[int] = None

    def select(self, *_args: Any, **_kwargs: Any) -> "_FakeQuery":
        return self

    def eq(self, column: str, value: Any) -> "_FakeQuery":
        self._eq_filters.append((column, value))
        return self

    def in_(self, column: str, values: list[Any]) -> "_FakeQuery":
        self._in_filters.append((column, set(values)))
        return self

    def order(self, *_args: Any, **_kwargs: Any) -> "_FakeQuery":
        return self

    def limit(self, count: int) -> "_FakeQuery":
        self._limit = count
        return self

    def execute(self) -> _FakeResult:
        rows = list(self._store.get(self._table, []))
        for column, value in self._eq_filters:
            rows = [r for r in rows if r.get(column) == value]
        for column, values in self._in_filters:
            rows = [r for r in rows if r.get(column) in values]
        if self._limit is not None:
            rows = rows[: self._limit]
        return _FakeResult(rows)


class _FakeSupa:
    def __init__(self, store: dict[str, list[dict[str, Any]]]) -> None:
        self._store = store

    def table(self, name: str) -> _FakeQuery:
        return _FakeQuery(name, self._store)


def test_list_churn_board_merges_pro_coaching_and_feedback() -> None:
    now = datetime.now(timezone.utc)
    user_id = "11111111-1111-1111-1111-111111111111"
    store: dict[str, list[dict[str, Any]]] = {
        "subscription_state": [
            {
                "id": "sub-1",
                "user_id": user_id,
                "status": "cancelled",
                "product_id": "fitfo_premium_monthly",
                "period_type": "normal",
                "trial_start_at": None,
                "trial_end_at": None,
                "current_period_start_at": (now - timedelta(days=40)).isoformat(),
                "current_period_end_at": (now + timedelta(days=5)).isoformat(),
                "cancel_reason": "UNSUBSCRIBE",
                "cancelled_at": (now - timedelta(days=2)).isoformat(),
                "last_event_type": "CANCELLATION",
                "last_event_at": (now - timedelta(days=2)).isoformat(),
                "updated_at": (now - timedelta(days=2)).isoformat(),
            }
        ],
        "revenuecat_users": [],
        "coaching_entitlements": [
            {
                "id": "ent-1",
                "coach_id": "coach-1",
                "offer_id": "offer-1",
                "profile_id": user_id,
                "email": "sam@example.com",
                "access_active": False,
                "status": "cancelled",
                "granted_at": (now - timedelta(days=60)).isoformat(),
                "revoked_at": (now - timedelta(days=1)).isoformat(),
                "current_period_end": (now - timedelta(days=1)).isoformat(),
                "cancel_at_period_end": False,
                "cancel_requested_at": (now - timedelta(days=3)).isoformat(),
                "cancellation_reason": "Too expensive",
                "canceled_by": "client",
                "updated_at": (now - timedelta(days=1)).isoformat(),
                "created_at": (now - timedelta(days=60)).isoformat(),
            }
        ],
        "cancellation_feedback": [
            {
                "id": "fb-1",
                "name": "Sam",
                "phone": None,
                "email": "sam@example.com",
                "wants_cancellation": True,
                "cancel_reason": "Too expensive",
                "answers": {"q1": {"question": "Why?", "value": "Budget"}},
                "user_agent": None,
                "created_at": (now - timedelta(days=3)).isoformat(),
            }
        ],
        "profiles": [
            {
                "id": user_id,
                "full_name": "Sam Lifter",
                "username": "sam",
                "phone": None,
                "email": "sam@example.com",
                "avatar_url": None,
                "instagram_handle": "samlifts",
                "created_at": (now - timedelta(days=100)).isoformat(),
                "updated_at": (now - timedelta(days=4)).isoformat(),
            }
        ],
        "completed_workouts": [
            {
                "user_id": user_id,
                "completed_at": (now - timedelta(days=10)).isoformat(),
            },
            {
                "user_id": user_id,
                "completed_at": (now - timedelta(days=20)).isoformat(),
            },
        ],
        "coaching_coaches": [
            {
                "id": "coach-1",
                "brand_name": "Iron Coach",
                "name": "Iron",
                "handle": "iron",
            }
        ],
    }

    with patch.object(admin_churn, "get_supabase", return_value=_FakeSupa(store)):
        result = admin_churn.list_churn_board(days=90, limit=50)

    assert result["summary"]["pro_churned"] >= 1 or result["summary"]["pending_cancel"] >= 1
    assert result["summary"]["coaching_churned"] >= 1
    assert result["total"] >= 2
    reasons = {r["reason"] for r in result["summary"]["reason_tally"]}
    assert "Too expensive" in reasons or "UNSUBSCRIBE" in reasons

    coaching = next(i for i in result["items"] if i["product"] == "coaching")
    assert coaching["reason"] == "Too expensive"
    assert coaching["canceled_by"] == "client"
    assert coaching["coach_name"] == "Iron Coach"
    assert coaching["history"]["workout_count"] == 2
    assert coaching["user_id"] == user_id
    assert coaching["feedback"] is not None


def test_list_churn_board_product_filter_feedback_only() -> None:
    now = datetime.now(timezone.utc)
    store: dict[str, list[dict[str, Any]]] = {
        "subscription_state": [],
        "revenuecat_users": [],
        "coaching_entitlements": [],
        "cancellation_feedback": [
            {
                "id": "fb-2",
                "name": "Alex",
                "phone": "+15551212",
                "email": None,
                "wants_cancellation": True,
                "cancel_reason": "Not enough features",
                "answers": None,
                "user_agent": None,
                "created_at": now.isoformat(),
            }
        ],
        "profiles": [],
        "completed_workouts": [],
        "coaching_coaches": [],
    }

    with patch.object(admin_churn, "get_supabase", return_value=_FakeSupa(store)):
        result = admin_churn.list_churn_board(product="feedback", days=30)

    assert result["total"] == 1
    assert result["items"][0]["product"] == "feedback"
    assert result["items"][0]["reason"] == "Not enough features"
    assert result["summary"]["feedback_submissions"] == 1
