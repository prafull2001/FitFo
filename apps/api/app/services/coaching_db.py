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
