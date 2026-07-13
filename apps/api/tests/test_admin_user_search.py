"""Tests for admin user search relevance and PostgREST filter building."""

from __future__ import annotations

from app.services import admin_user_search as search


def test_postgrest_ilike_quotes_spaces() -> None:
    pattern = search.postgrest_ilike_pattern("nathan encinias")
    assert pattern == '"%nathan encinias%"'


def test_profile_search_or_clause_skips_uuid_ilike() -> None:
    clause = search.build_profile_search_or_clause("gabby")
    parts = clause.split(",")
    assert not any(part.startswith("id.ilike.") for part in parts)
    assert any(part.startswith("full_name.ilike.") for part in parts)
    assert any(part.startswith("username.ilike.") for part in parts)


def test_is_uuid_like() -> None:
    assert search.is_uuid_like("550e8400-e29b-41d4-a716-446655440000") is True
    assert search.is_uuid_like("gabby") is False


def test_search_tokens_splits_names() -> None:
    assert search.search_tokens("Nathan Encinias") == ["nathan", "encinias"]


def test_profile_matches_any_token() -> None:
    profile = {"full_name": "Nate Encinias", "username": "naenae_nate"}
    assert search.profile_matches_search(
        profile,
        needle="nathan encinias",
        tokens=["nathan", "encinias"],
    ) is True


def test_relevance_ranks_more_token_hits_higher() -> None:
    stronger = {"id": "1", "full_name": "Nate Encinias", "username": "naenae_nate"}
    weaker = {"id": "2", "full_name": "Someone Else", "username": "encinias"}
    needle = "nate encinias"
    tokens = search.search_tokens(needle)
    assert search.profile_search_relevance(stronger, needle=needle, tokens=tokens) > (
        search.profile_search_relevance(weaker, needle=needle, tokens=tokens)
    )


def test_phone_digits_match_without_formatting() -> None:
    profile = {"full_name": "Gabriella", "phone": "+15056298363"}
    assert search.profile_matches_search(
        profile,
        needle="5056298363",
        tokens=["5056298363"],
    ) is True
