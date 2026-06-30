from app.services import coaching_2on1_launch as launch


def test_issue_access_code_returns_existing_by_default():
    lead = {"id": "lead-1", "community_access_code": "JN-OLD123"}
    assert launch.issue_access_code(lead) == "JN-OLD123"


def test_issue_access_code_force_new_rotates_unredeemed(monkeypatch):
    lead = {
        "id": "lead-1",
        "community_access_code": "JN-OLD123",
        "code_redeemed_at": None,
    }
    updates: list[dict] = []

    class _Table:
        def update(self, payload):
            updates.append(payload)
            return self

        def eq(self, *_args, **_kwargs):
            return self

        def execute(self):
            return None

    class _Supa:
        def table(self, _name):
            return _Table()

    monkeypatch.setattr(launch, "get_coaching_supabase", lambda: _Supa())
    monkeypatch.setattr(launch, "_gen_access_code", lambda: "JN-NEW456")

    code = launch.issue_access_code(lead, force_new=True)

    assert code == "JN-NEW456"
    assert updates[0]["community_access_code"] == "JN-NEW456"


def test_issue_access_code_force_new_rotates_redeemed(monkeypatch):
    lead = {
        "id": "lead-1",
        "community_access_code": "JN-OLD123",
        "code_redeemed_at": "2026-01-01T00:00:00Z",
        "redeemed_profile_id": "profile-old",
    }
    updates: list[dict] = []

    class _Table:
        def update(self, payload):
            updates.append(payload)
            return self

        def eq(self, *_args, **_kwargs):
            return self

        def execute(self):
            return None

    class _Supa:
        def table(self, _name):
            return _Table()

    monkeypatch.setattr(launch, "get_coaching_supabase", lambda: _Supa())
    monkeypatch.setattr(launch, "_gen_access_code", lambda: "JN-NEW456")

    code = launch.issue_access_code(lead, force_new=True)

    assert code == "JN-NEW456"
    assert updates[0]["community_access_code"] == "JN-NEW456"
    assert updates[0]["code_redeemed_at"] is None
    assert updates[0]["redeemed_profile_id"] is None
