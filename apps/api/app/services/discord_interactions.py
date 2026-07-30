"""On-demand `/stats` slash command for the Discord stats bot (FITFO-679).

The scheduled posts in `discord_announcements.py` go OUT through an incoming
webhook, which is one-way: a webhook URL can post to a channel but can never
read it. So "let me text the bot to pull stats" needs a second, inbound path.

This is that path, built as a Discord **application command over HTTP
interactions** rather than a gateway bot. Discord POSTs each command to a
public URL and we answer on the same request — no persistent WebSocket
process to supervise, no privileged Message Content intent to justify in App
review, and it fits the existing FastAPI + systemd deployment exactly as it
stands. A gateway bot reading every message in #announcements would need all
three of those things to do strictly less.

Two hard requirements Discord imposes, both handled here:

  1) **Ed25519 signature verification.** Every request carries
     `X-Signature-Ed25519` + `X-Signature-Timestamp` signed with the app's
     public key. Discord probes the endpoint with deliberately INVALID
     signatures when you save the URL and refuses to accept it unless those
     get a 401 — so this is not optional, and it is also what stops anyone
     who learns the URL from making the bot post whatever they like.

  2) **A response within 3 seconds.** Building the board calls the
     RevenueCat Charts API several times and routinely exceeds that, so the
     command ACKs immediately with a DEFERRED response ("thinking…") and the
     caller then edits that message with the real stats once they are ready.

Config:
  DISCORD_PUBLIC_KEY       required; from the app's General Information page.
  DISCORD_APPLICATION_ID   required to edit the deferred reply.
  DISCORD_BOT_TOKEN        only needed to REGISTER the command (see
                           `register_commands`), never at request time.
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, Optional, Tuple

import httpx

logger = logging.getLogger(__name__)

# Imported at module scope, not inside verify_signature(). These names are
# referenced from an `except` clause, and a name bound by an import INSIDE the
# same try block is still unbound if that import is what failed — Python then
# raises UnboundLocalError while matching the handler, which escapes the
# handler itself and surfaces as a 500. That is the worst possible failure
# mode here: Discord reads a 500 as "endpoint broken" instead of "signature
# rejected", and the endpoint stops failing closed in a legible way.
try:
    from nacl.exceptions import BadSignatureError as _BadSignatureError
    from nacl.signing import VerifyKey as _VerifyKey
except Exception:  # pragma: no cover - exercised only on a broken install
    _BadSignatureError = None
    _VerifyKey = None

# Discord interaction / response type numbers (from the API docs).
_PING = 1
_APPLICATION_COMMAND = 2
_PONG = 1
_DEFERRED_CHANNEL_MESSAGE = 5

_API_BASE = "https://discord.com/api/v10"

COMMAND_NAME = "stats"
# kind -> the announcement builder it maps onto. Apostrophe-free on purpose:
# this text is registered by pasting `command_definition()` into a shell curl,
# and an apostrophe inside single-quoted JSON turns that into a quoting mess.
_KIND_CHOICES = {
    "morning": "full recap of yesterday (complete UTC day)",
    "midday": "today so far (partial UTC day)",
    "evening": "today near-final wrap",
}
_DEFAULT_KIND = "morning"


def public_key() -> Optional[str]:
    return (os.environ.get("DISCORD_PUBLIC_KEY") or "").strip() or None


def application_id() -> Optional[str]:
    return (os.environ.get("DISCORD_APPLICATION_ID") or "").strip() or None


def is_configured() -> bool:
    return bool(public_key() and application_id())


# ---------------------------------------------------------------------------
# Signature verification
# ---------------------------------------------------------------------------
def verify_signature(body: bytes, signature: Optional[str], timestamp: Optional[str]) -> bool:
    """True only for a request genuinely signed by Discord for our app.

    Fails CLOSED on every error path — missing header, malformed hex, no
    configured key, or an unexpected verification error all return False,
    because a request we cannot prove came from Discord must not be able to
    make the bot speak.
    """
    key = public_key()
    if not key or not signature or not timestamp:
        return False
    if _VerifyKey is None:
        # Dependency genuinely absent (pynacl not installed in this venv).
        # Say so loudly and once per request rather than 500ing: a missing
        # dependency and a forged signature must not look the same from
        # outside, but both must still be rejected.
        logger.error(
            "PyNaCl is not importable, so Discord signatures cannot be "
            "verified and every interaction will be rejected. Install "
            "requirements.txt into the API venv."
        )
        return False
    try:
        _VerifyKey(bytes.fromhex(key)).verify(
            timestamp.encode() + body, bytes.fromhex(signature)
        )
        return True
    except Exception as exc:
        # A rejected signature is routine — Discord probes this endpoint with
        # deliberately invalid ones — so it must not be logged as a problem.
        # Anything else (malformed hex, wrong key length) is a real config
        # error worth surfacing.
        if _BadSignatureError is not None and isinstance(exc, _BadSignatureError):
            return False
        logger.warning("discord signature verification error: %s", exc)
        return False


# ---------------------------------------------------------------------------
# Interaction handling
# ---------------------------------------------------------------------------
def _requested_kind(interaction: Dict[str, Any]) -> str:
    """The `kind` option, defaulting to morning. Never trusts the value."""
    data = interaction.get("data") or {}
    for opt in data.get("options") or []:
        if isinstance(opt, dict) and opt.get("name") == "kind":
            value = str(opt.get("value") or "").strip().lower()
            if value in _KIND_CHOICES:
                return value
    return _DEFAULT_KIND


def route_interaction(interaction: Dict[str, Any]) -> Tuple[Dict[str, Any], Optional[str]]:
    """Map a verified interaction to (immediate response, kind to build).

    A non-None second element means the caller must do the slow board build
    in the background and then edit the deferred message.
    """
    itype = interaction.get("type")
    if itype == _PING:
        return {"type": _PONG}, None
    if itype != _APPLICATION_COMMAND:
        return {"type": _PONG}, None

    name = (interaction.get("data") or {}).get("name")
    if name != COMMAND_NAME:
        return {"type": _PONG}, None

    # ACK now, fill in later — the board build blows the 3s budget.
    return {"type": _DEFERRED_CHANNEL_MESSAGE}, _requested_kind(interaction)


def complete_deferred(token: str, kind: str) -> bool:
    """Build the stats and edit the deferred reply. Never raises.

    Runs off the request path (the HTTP response has already gone back to
    Discord by now), so a failure here can only degrade this one reply.
    """
    from app.services import discord_announcements as ann

    try:
        payload = ann.build_announcement(kind)
    except Exception:
        logger.exception("discord /stats build failed for kind=%s", kind)
        payload = {
            "content": (
                f"Could not build the {kind} stats — the API logged the error. "
                "The scheduled posts are unaffected."
            )
        }

    app_id = application_id()
    if not app_id:
        logger.warning("discord /stats cannot edit reply: DISCORD_APPLICATION_ID unset")
        return False

    # Only the message fields are valid on a webhook edit; `username` /
    # `avatar_url` are ignored here (the app's own identity is used).
    body = {
        "embeds": payload.get("embeds") or [],
        "allowed_mentions": {"parse": []},
    }
    if payload.get("content"):
        body["content"] = payload["content"]

    try:
        resp = httpx.patch(
            f"{_API_BASE}/webhooks/{app_id}/{token}/messages/@original",
            json=body,
            timeout=httpx.Timeout(15.0, connect=10.0),
        )
    except httpx.HTTPError as exc:
        logger.warning("discord /stats followup failed: %s", exc)
        return False

    if resp.status_code >= 300:
        logger.warning(
            "discord /stats followup rejected: HTTP %s %s",
            resp.status_code,
            resp.text[:300],
        )
        return False
    return True


# ---------------------------------------------------------------------------
# One-time command registration
# ---------------------------------------------------------------------------
def command_definition() -> Dict[str, Any]:
    return {
        "name": COMMAND_NAME,
        "description": "Pull the FitFo stats ledger on demand",
        "options": [
            {
                "type": 3,  # STRING
                "name": "kind",
                "description": "Which report to build (default: yesterday recap)",
                "required": False,
                "choices": [
                    {"name": f"{k} — {desc}", "value": k}
                    for k, desc in _KIND_CHOICES.items()
                ],
            }
        ],
    }


def register_commands(guild_id: Optional[str] = None) -> Tuple[bool, str]:
    """Register /stats with Discord. Returns (ok, human-readable detail).

    Guild-scoped registration appears instantly and is the right choice for a
    single-server internal tool; global registration can take up to an hour
    to propagate.
    """
    token = (os.environ.get("DISCORD_BOT_TOKEN") or "").strip()
    app_id = application_id()
    if not token:
        return False, "DISCORD_BOT_TOKEN is not set on this environment."
    if not app_id:
        return False, "DISCORD_APPLICATION_ID is not set on this environment."

    url = (
        f"{_API_BASE}/applications/{app_id}/guilds/{guild_id}/commands"
        if guild_id
        else f"{_API_BASE}/applications/{app_id}/commands"
    )
    try:
        resp = httpx.post(
            url,
            headers={"Authorization": f"Bot {token}"},
            json=command_definition(),
            timeout=httpx.Timeout(15.0, connect=10.0),
        )
    except httpx.HTTPError as exc:
        return False, f"request failed: {exc}"

    if resp.status_code >= 300:
        return False, f"HTTP {resp.status_code}: {resp.text[:300]}"
    scope = f"guild {guild_id}" if guild_id else "globally (may take ~1h to appear)"
    return True, f"/{COMMAND_NAME} registered {scope}."
