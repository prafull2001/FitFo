from app.services.launch_creators import (
    LAUNCH_CREATOR_ROSTER,
    normalize_handle,
    roster_handles,
    seed_profile,
)


def test_launch_roster_has_three_coaches():
    assert len(LAUNCH_CREATOR_ROSTER) == 3
    handles = roster_handles()
    assert "jesse_wilson7" in handles
    assert "nunoliftz" in handles


def test_normalize_handle():
    assert normalize_handle("@Jesse_Wilson7") == "jesse_wilson7"


def test_seed_profile_includes_social_links():
    seed = LAUNCH_CREATOR_ROSTER[1]
    profile = seed_profile(seed)
    assert profile["social_links"]["tiktok"]
    assert profile["tagline"] == seed["role"]
