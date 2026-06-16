"""Shared guards for internal admin endpoints."""

from __future__ import annotations

import hmac
import os
from typing import Optional

from fastapi import Header, HTTPException


def require_admin_users_access(
    x_admin_token: Optional[str] = Header(default=None, alias="X-Admin-Token"),
) -> None:
    """Require the admin dashboard toggle and server-to-server token."""
    if (os.environ.get("ADMIN_USERS_ENABLED") or "").strip() != "1":
        raise HTTPException(
            status_code=503,
            detail="Admin users is disabled. Set ADMIN_USERS_ENABLED=1.",
        )

    expected = (os.environ.get("ADMIN_API_TOKEN") or "").strip()
    if not expected:
        raise HTTPException(
            status_code=503,
            detail="Admin API token is not configured. Set ADMIN_API_TOKEN.",
        )

    supplied = (x_admin_token or "").strip()
    if not supplied or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid admin token.")
