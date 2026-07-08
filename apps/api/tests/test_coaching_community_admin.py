from app.services.coaching_community import filter_communities_for_admin_claim_codes


def _row(
    *,
    cid: str,
    name: str,
    coach_id: str,
    handle: str,
    is_default: bool = False,
) -> dict:
    return {
        "id": cid,
        "name": name,
        "coach_id": coach_id,
        "is_default": is_default,
        "coach": {"id": coach_id, "name": handle.title(), "handle": handle},
    }


def test_filter_drops_generic_default_when_named_community_exists():
    rows = [
        _row(
            cid="1",
            name="Coaching Community",
            coach_id="coach-jacob",
            handle="jacoboestreichercoaching",
            is_default=True,
        ),
        _row(
            cid="2",
            name="Jacob & Nuno",
            coach_id="coach-jacob",
            handle="jacoboestreichercoaching",
        ),
    ]
    out = filter_communities_for_admin_claim_codes(rows)
    assert [row["id"] for row in out] == ["2"]


def test_filter_keeps_generic_default_when_only_option():
    rows = [
        _row(
            cid="1",
            name="Coaching Community",
            coach_id="coach-jesse",
            handle="jesse",
            is_default=True,
        ),
    ]
    out = filter_communities_for_admin_claim_codes(rows)
    assert [row["id"] for row in out] == ["1"]


def test_filter_collapses_jacob_nuno_duplicates_to_launch_name():
    rows = [
        _row(
            cid="1",
            name="Coaching Community",
            coach_id="coach-jacob",
            handle="jacoboestreichercoaching",
            is_default=True,
        ),
        _row(
            cid="2",
            name="Jacob & Nuno",
            coach_id="coach-jacob",
            handle="jacoboestreichercoaching",
        ),
        _row(
            cid="3",
            name="Nuno & Jacob",
            coach_id="coach-nuno",
            handle="nunoliftz",
            is_default=True,
        ),
    ]
    out = filter_communities_for_admin_claim_codes(rows)
    assert [row["id"] for row in out] == ["2"]


def test_filter_keeps_unrelated_coaches():
    rows = [
        _row(
            cid="1",
            name="Coaching Community",
            coach_id="coach-jesse",
            handle="jesse",
            is_default=True,
        ),
        _row(
            cid="2",
            name="Jacob & Nuno",
            coach_id="coach-jacob",
            handle="jacoboestreichercoaching",
        ),
        _row(
            cid="3",
            name="Nuno & Jacob",
            coach_id="coach-nuno",
            handle="nunoliftz",
            is_default=True,
        ),
    ]
    out = filter_communities_for_admin_claim_codes(rows)
    assert {row["id"] for row in out} == {"1", "2"}
