from __future__ import annotations

from typing import Any, Optional

from fastapi.testclient import TestClient

from app.main import app
from app.routers import admin_users


class _FakeResult:
    def __init__(self, data: list[dict[str, Any]], count: Optional[int] = None) -> None:
        self.data = data
        self.count = count


class _FakeNot:
    def __init__(self, query: "_FakeQuery") -> None:
        self._query = query

    def is_(self, column: str, value: Any) -> "_FakeQuery":
        self._query._raw_filters.append((column, "not.is", value))
        return self._query


class _FakeQuery:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self._rows = rows
        self._eq_filters: list[tuple[str, Any]] = []
        self._neq_filters: list[tuple[str, Any]] = []
        self._in_filters: list[tuple[str, set[Any]]] = []
        # (column, op, value) for PostgREST-style `.filter()` calls.
        self._raw_filters: list[tuple[str, str, Any]] = []
        self._search: Optional[str] = None
        self._orders: list[tuple[str, bool]] = []
        self._limit: Optional[int] = None
        self._range: Optional[tuple[int, int]] = None
        self._count_requested = False

    @property
    def not_(self) -> _FakeNot:
        return _FakeNot(self)

    def select(self, *_args: Any, **kwargs: Any) -> "_FakeQuery":
        if kwargs.get("count"):
            self._count_requested = True
        return self

    def eq(self, column: str, value: Any) -> "_FakeQuery":
        self._eq_filters.append((column, value))
        return self

    def neq(self, column: str, value: Any) -> "_FakeQuery":
        self._neq_filters.append((column, value))
        return self

    def filter(self, column: str, op: str, value: Any) -> "_FakeQuery":
        self._raw_filters.append((column, op, value))
        return self

    def ilike(self, column: str, value: Any) -> "_FakeQuery":
        self._raw_filters.append((column, "ilike", str(value).lower()))
        return self

    def in_(self, column: str, values: list[Any]) -> "_FakeQuery":
        self._in_filters.append((column, set(values)))
        return self

    def or_(self, expression: str) -> "_FakeQuery":
        marker = ".ilike.%"
        if marker in expression:
            self._search = expression.split(marker, 1)[1].split("%", 1)[0]
        return self

    def order(self, column: str, *, desc: bool = False) -> "_FakeQuery":
        self._orders.append((column, desc))
        return self

    def limit(self, count: int) -> "_FakeQuery":
        self._limit = count
        return self

    def range(self, start: int, end: int) -> "_FakeQuery":
        self._range = (start, end)
        return self

    def execute(self) -> _FakeResult:
        rows = [dict(row) for row in self._rows]

        for column, value in self._eq_filters:
            rows = [row for row in rows if row.get(column) == value]
        for column, value in self._neq_filters:
            rows = [row for row in rows if row.get(column) != value]
        for column, op, value in self._raw_filters:
            if op == "not.is" and value == "null":
                rows = [row for row in rows if row.get(column) is not None]
            elif op == "ilike":
                needle = str(value).lower()
                rows = [
                    row
                    for row in rows
                    if needle in str(row.get(column) or "").lower()
                ]
        for column, values in self._in_filters:
            rows = [row for row in rows if row.get(column) in values]
        if self._search:
            needle = self._search.lower()
            fields = ("full_name", "username", "phone", "email", "instagram_handle")
            rows = [
                row
                for row in rows
                if any(needle in str(row.get(field) or "").lower() for field in fields)
            ]

        # Total match count is reported before range/limit truncation, matching
        # PostgREST's `count=exact` semantics.
        match_count = len(rows)

        # Apply secondary order keys first so the primary key wins (stable sort).
        for column, desc in reversed(self._orders):
            rows.sort(key=lambda row: row.get(column) or "", reverse=desc)
        if self._range:
            start, end = self._range
            rows = rows[start : end + 1]
        if self._limit is not None:
            rows = rows[: self._limit]

        return _FakeResult(rows, count=match_count if self._count_requested else None)


class _FakeSupabase:
    def __init__(self) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = {
            "profiles": [
                {
                    "id": "user-a",
                    "full_name": "Alice Lifter",
                    "username": "alice",
                    "instagram_handle": "Alice.Fit",
                    "phone": "+15555550100",
                    "email": "alice@example.com",
                    "apple_user_id": "apple-a",
                    "avatar_url": None,
                    "free_access_started_at": None,
                    "creator_pass_code": None,
                    "creator_pass_redeemed_at": None,
                    "creator_code_trial_code": None,
                    "creator_code_trial_expires_at": None,
                    "created_at": "2026-06-01T00:00:00Z",
                    "updated_at": "2026-06-10T00:00:00Z",
                },
                {
                    "id": "user-b",
                    "full_name": "Nora NoIG",
                    "username": "nora",
                    "instagram_handle": None,
                    "phone": "+15555550200",
                    "email": "nora@example.com",
                    "apple_user_id": None,
                    "avatar_url": None,
                    "free_access_started_at": None,
                    "creator_pass_code": "TEAM",
                    "creator_pass_redeemed_at": "2026-06-04T00:00:00Z",
                    "creator_code_trial_code": None,
                    "creator_code_trial_expires_at": None,
                    "created_at": "2026-06-02T00:00:00Z",
                    "updated_at": "2026-06-02T00:00:00Z",
                },
                {
                    "id": "user-c",
                    "full_name": "Cal Importer",
                    "username": "cal",
                    "instagram_handle": "cal.training",
                    "phone": "+15555550300",
                    "email": "cal@example.com",
                    "apple_user_id": None,
                    "avatar_url": None,
                    "free_access_started_at": None,
                    "creator_pass_code": None,
                    "creator_pass_redeemed_at": None,
                    "creator_code_trial_code": None,
                    "creator_code_trial_expires_at": None,
                    "created_at": "2026-06-03T00:00:00Z",
                    "updated_at": "2026-06-03T00:00:00Z",
                },
            ],
            "revenuecat_users": [
                {
                    "supabase_user_id": "user-a",
                    "subscription_status": "active",
                    "product_id": "fitfo_premium_annual",
                    "trial_started_at": "2026-06-01T00:00:00Z",
                    "expires_at": "2026-07-01T00:00:00Z",
                    "last_event_type": "RENEWAL",
                    "last_event_at": "2026-06-10T00:00:00Z",
                }
            ],
            "subscription_state": [
                {
                    "user_id": "user-a",
                    "status": "active",
                    "period_type": "normal",
                    "product_id": "fitfo_premium_annual",
                    "trial_start_at": "2026-06-01T00:00:00Z",
                    "trial_end_at": "2026-06-08T00:00:00Z",
                    "current_period_start_at": "2026-06-08T00:00:00Z",
                    "current_period_end_at": "2026-07-08T00:00:00Z",
                    "next_charge_amount_micros": 5990000,
                    "next_charge_currency": "USD",
                    "cancel_reason": None,
                    "cancelled_at": None,
                    "last_event_type": "RENEWAL",
                    "last_event_at": "2026-06-10T00:00:00Z",
                    "updated_at": "2026-06-10T00:00:00Z",
                }
            ],
            "profile_onboarding": [
                {
                    "user_id": "user-a",
                    "goals": ["build_muscle"],
                    "sex": "female",
                    "training_split": "ppl",
                    "days_per_week": 5,
                    "weight_lbs": 145,
                    "height_inches": 66,
                    "experience_level": "intermediate",
                    "age": 29,
                    "completed_at": "2026-06-01T01:00:00Z",
                }
            ],
            "completed_workouts": [
                {
                    "id": "workout-a-1",
                    "user_id": "user-a",
                    "title": "Push",
                    "completed_at": "2026-06-11T00:00:00Z",
                    "created_at": "2026-06-11T00:00:00Z",
                    "updated_at": "2026-06-11T00:00:00Z",
                },
                {
                    "id": "workout-a-2",
                    "user_id": "user-a",
                    "title": "Pull",
                    "completed_at": "2026-06-12T00:00:00Z",
                    "created_at": "2026-06-12T00:00:00Z",
                    "updated_at": "2026-06-12T00:00:00Z",
                },
                {
                    "id": "workout-c-1",
                    "user_id": "user-c",
                    "title": "Legs",
                    "completed_at": "2026-06-09T00:00:00Z",
                    "created_at": "2026-06-09T00:00:00Z",
                    "updated_at": "2026-06-09T00:00:00Z",
                },
            ],
            "saved_workouts": [
                {
                    "id": "saved-a",
                    "user_id": "user-a",
                    "title": "Saved Push",
                    "job_id": "job-a",
                    "source_url": "https://instagram.com/reel/a",
                    "saved_at": "2026-06-05T00:00:00Z",
                    "created_at": "2026-06-05T00:00:00Z",
                    "updated_at": "2026-06-05T00:00:00Z",
                },
                {
                    "id": "saved-c-1",
                    "user_id": "user-c",
                    "title": "Saved Legs 1",
                    "job_id": "job-c-1",
                    "source_url": "https://instagram.com/reel/c1",
                    "saved_at": "2026-06-07T00:00:00Z",
                    "created_at": "2026-06-07T00:00:00Z",
                    "updated_at": "2026-06-07T00:00:00Z",
                },
                {
                    "id": "saved-c-2",
                    "user_id": "user-c",
                    "title": "Saved Legs 2",
                    "job_id": "job-c-2",
                    "source_url": "https://instagram.com/reel/c2",
                    "saved_at": "2026-06-08T00:00:00Z",
                    "created_at": "2026-06-08T00:00:00Z",
                    "updated_at": "2026-06-08T00:00:00Z",
                }
            ],
            "scheduled_workouts": [
                {
                    "id": "scheduled-c",
                    "user_id": "user-c",
                    "scheduled_for": "2026-08-16",
                    "created_at": "2026-06-04T00:00:00Z",
                    "updated_at": "2026-06-04T00:00:00Z",
                }
            ],
            "ingestion_jobs": [
                {
                    "id": "job-a",
                    "user_id": "user-a",
                    "source_url": "https://instagram.com/reel/a",
                    "status": "complete",
                    "created_at": "2026-06-06T00:00:00Z",
                    "updated_at": "2026-06-06T00:00:00Z",
                },
                {
                    "id": "job-c-1",
                    "user_id": "user-c",
                    "source_url": "https://instagram.com/reel/c1",
                    "status": "complete",
                    "created_at": "2026-06-07T00:00:00Z",
                    "updated_at": "2026-06-07T00:00:00Z",
                },
                {
                    "id": "job-c-2",
                    "user_id": "user-c",
                    "source_url": "https://instagram.com/reel/c2",
                    "status": "failed",
                    "created_at": "2026-06-08T00:00:00Z",
                    "updated_at": "2026-06-08T00:00:00Z",
                    "error": "Transcription failed",
                },
            ],
            "user_push_tokens": [],
            "active_workout_sessions": [],
            "ai_coach_usage": [],
            "user_friends": [],
            "referrals": [],
            "cancellation_feedback": [],
        }

    def table(self, name: str) -> _FakeQuery:
        return _FakeQuery(self.tables[name])


def _enable_admin(monkeypatch: Any) -> None:
    monkeypatch.setenv("ADMIN_USERS_ENABLED", "1")
    monkeypatch.setenv("ADMIN_API_TOKEN", "test-admin-token")
    monkeypatch.setattr(admin_users, "get_supabase", lambda: _FakeSupabase())


def test_disabled_admin_route_returns_503(monkeypatch: Any) -> None:
    monkeypatch.setenv("ADMIN_USERS_ENABLED", "0")
    monkeypatch.setenv("ADMIN_API_TOKEN", "test-admin-token")
    client = TestClient(app)

    response = client.get("/admin/users", headers={"X-Admin-Token": "test-admin-token"})

    assert response.status_code == 503


def test_missing_or_wrong_admin_token_returns_401(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    missing = client.get("/admin/users")
    wrong = client.get("/admin/users", headers={"X-Admin-Token": "wrong"})

    assert missing.status_code == 401
    assert wrong.status_code == 401


def test_list_users_supports_search_sort_and_filters(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users?sort=workouts&direction=desc&has_instagram=true",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 2
    assert [item["profile"]["id"] for item in body["users"]] == ["user-a", "user-c"]
    assert body["users"][0]["activity"]["workout_count"] == 2
    assert body["users"][0]["activity"]["import_count"] == 1
    assert body["users"][0]["outreach"]["instagram_dm_url"] == (
        "https://ig.me/m/alice.fit"
    )

    search = client.get(
        "/admin/users?search=nora",
        headers={"X-Admin-Token": "test-admin-token"},
    )
    assert search.status_code == 200
    assert search.json()["total"] == 1
    assert search.json()["users"][0]["profile"]["id"] == "user-b"

    active = client.get(
        "/admin/users?subscription_status=active",
        headers={"X-Admin-Token": "test-admin-token"},
    )
    assert active.status_code == 200
    assert active.json()["total"] == 1
    assert active.json()["users"][0]["profile"]["id"] == "user-a"


def test_list_users_creator_pass_filter_uses_prefilter(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users?subscription_status=creator_pass",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 1
    assert body["users"][0]["profile"]["id"] == "user-b"


def test_list_users_has_workouts_false_uses_prefilter(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users?has_workouts=false",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 1
    assert body["users"][0]["profile"]["id"] == "user-b"


def test_list_users_subscription_and_workouts_filters_intersect(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users?subscription_status=active&has_workouts=true",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 1
    assert body["users"][0]["profile"]["id"] == "user-a"


def test_list_users_default_view_uses_db_pagination(monkeypatch: Any) -> None:
    # Default sort (signed_up) with no hydration-derived filters should hit the
    # fast path: paginate in the DB and hydrate only the returned page.
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users?limit=2&sort=signed_up",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 3
    # Newest first: user-c (06-03), user-b (06-02), then user-a — page size 2.
    assert [item["profile"]["id"] for item in body["users"]] == ["user-c", "user-b"]
    # Hydration still attaches activity for the returned page.
    assert body["users"][0]["activity"]["import_count"] == 2
    assert body["users"][0]["activity"]["last_active_at"] != "2026-08-16T00:00:00+00:00"


def test_list_users_has_instagram_filter_paginates_in_db(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users?sort=signed_up&has_instagram=true",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    # Only Alice and Cal have an instagram handle; newest first.
    assert body["total"] == 2
    assert [item["profile"]["id"] for item in body["users"]] == ["user-c", "user-a"]


def test_list_users_has_workouts_filter_counts_all_users_before_pagination(
    monkeypatch: Any,
) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users?sort=signed_up&has_workouts=true&limit=1",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 2
    assert [item["profile"]["id"] for item in body["users"]] == ["user-c"]


def test_get_user_detail_returns_activity_and_recent_rows(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users/user-a",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["profile"]["id"] == "user-a"
    assert body["activity"]["workout_count"] == 2
    assert body["activity"]["saved_count"] == 1
    assert body["activity"]["import_count"] == 1
    assert body["outreach"]["instagram_dm_url"] == "https://ig.me/m/alice.fit"
    assert [item["id"] for item in body["recent_workouts"]] == [
        "workout-a-2",
        "workout-a-1",
    ]
    assert body["saved_routines"][0]["id"] == "saved-a"
    assert body["recent_imports"][0]["id"] == "saved-a"
    intel = body["engagement_intel"]
    assert intel["counts"]["workouts_completed"] == 2
    assert intel["funnel_stage"] in {"activated", "dormant"}
    assert intel["counts"]["coach_messages"] == 0
    assert intel["signals"]["onboarding_completed"] is True
    assert intel["signals"]["has_push_token"] is False
    assert any("never used ai coach" in line.lower() for line in intel["why_not_using"])


def test_get_user_detail_engagement_intel_flags_one_and_done(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users/user-c",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    intel = response.json()["engagement_intel"]
    assert intel["verdict"] == "One workout, never came back"
    assert intel["funnel_stage"] == "one_workout"
    assert intel["counts"]["imports"] == 2
    assert intel["counts"]["failed_imports"] == 1
    assert intel["counts"]["scheduled_workouts"] == 1
    assert any("failed" in line.lower() for line in intel["why_not_using"])


def test_list_users_search_combined_with_subscription_filter(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    response = client.get(
        "/admin/users?search=alice&subscription_status=active",
        headers={"X-Admin-Token": "test-admin-token"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 1
    assert body["users"][0]["profile"]["id"] == "user-a"


def test_list_users_has_imports_and_onboarding_filters(monkeypatch: Any) -> None:
    _enable_admin(monkeypatch)
    client = TestClient(app)

    imports = client.get(
        "/admin/users?has_imports=true",
        headers={"X-Admin-Token": "test-admin-token"},
    )
    assert imports.status_code == 200
    assert imports.json()["total"] == 2
    assert {item["profile"]["id"] for item in imports.json()["users"]} == {
        "user-a",
        "user-c",
    }

    onboarded = client.get(
        "/admin/users?has_onboarding=true",
        headers={"X-Admin-Token": "test-admin-token"},
    )
    assert onboarded.status_code == 200
    assert onboarded.json()["total"] == 1
    assert onboarded.json()["users"][0]["profile"]["id"] == "user-a"


def test_apply_filters_helpers() -> None:
    users = [
        {
            "profile": {
                "id": "1",
                "email": "alice@example.com",
                "phone": "+15555550100",
                "instagram_handle": "alice",
            },
            "subscription": {"status": "active"},
            "revenuecat": None,
            "onboarding": {"completed_at": "2026-01-01T00:00:00Z"},
            "activity": {"workout_count": 2, "import_count": 1},
        },
        {
            "profile": {
                "id": "2",
                "email": "",
                "phone": "",
                "instagram_handle": None,
            },
            "subscription": None,
            "revenuecat": {"subscription_status": "unknown"},
            "onboarding": None,
            "activity": {"workout_count": 0, "import_count": 0},
        },
    ]

    filtered = admin_users._apply_filters(
        users,
        subscription_status="active",
        has_instagram=True,
        has_workouts=True,
        has_imports=True,
        has_email=True,
        has_phone=True,
        has_onboarding=True,
    )
    assert [user["profile"]["id"] for user in filtered] == ["1"]


def test_developer_application_retries_merge_into_viewable_record() -> None:
    applications = [
        {
            "id": "newer-link",
            "full_name": "Applicant",
            "school": "University",
            "phone": "+1 555 555 0100",
            "video_url": "https://youtu.be/example",
            "video_file_url": None,
            "video_upload_status": "link",
            "github_url": None,
            "portfolio_url": None,
            "linkedin_url": None,
            "instagram_url": None,
        },
        {
            "id": "older-failed-file",
            "full_name": "Applicant",
            "school": "University",
            "phone": "15555550100",
            "video_url": None,
            "video_file_url": None,
            "video_filename": "intro.mp4",
            "video_upload_status": "failed",
            "github_url": "https://github.com/applicant",
            "portfolio_url": None,
            "linkedin_url": None,
            "instagram_url": None,
        },
    ]

    deduped = admin_users._dedupe_developer_applications(applications)

    assert len(deduped) == 1
    assert deduped[0]["id"] == "newer-link"
    assert deduped[0]["video_upload_status"] == "link"
    assert deduped[0]["github_url"] == "https://github.com/applicant"
