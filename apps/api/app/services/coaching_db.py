"""Coaching DB access.

Coaching tables live in the same FitFo Supabase project under a ``coaching_``
prefix. We reuse FitFo's existing service-role client factory so there is one
connection/config path for the whole API.
"""

from __future__ import annotations

from app.services.supabase_db import SupabaseNotConfiguredError, get_supabase

__all__ = ["get_coaching_supabase", "SupabaseNotConfiguredError"]


def get_coaching_supabase():
    """Service-role Supabase client (shared with the rest of apps/api)."""
    return get_supabase()


# Hosted Supabase caps a single PostgREST response (often 100–1000 rows). Page
# through large coaching tables so we never silently drop signups.
_COACHING_PAGE_SIZE = 1000


def fetch_all_rows(query_builder, *, page_size: int = _COACHING_PAGE_SIZE) -> list:
    """Execute a Supabase query builder across pages until every row is loaded."""
    rows: list = []
    offset = 0
    while True:
        batch = query_builder().range(offset, offset + page_size - 1).execute().data or []
        if not batch:
            break
        rows.extend(batch)
        if len(batch) < page_size:
            break
        offset += page_size
    return rows
