"""Symmetric encryption for WHOOP OAuth tokens at rest.

WHOOP access/refresh tokens are long-lived credentials to a user's health data,
so we never store them in plaintext. Each token is sealed with a NaCl
``SecretBox`` (XSalsa20-Poly1305) keyed by ``WHOOP_TOKEN_ENC_KEY`` — a 32-byte
key, base64-encoded, generated once with ``openssl rand -base64 32``.

Ciphertext is stored base64 in ``whoop_connections.access_token_enc`` /
``refresh_token_enc``; the random nonce is prepended by ``SecretBox.encrypt`` so
each call produces different output for the same plaintext.

``pynacl`` is already a dependency (see ``telnyx_sms`` webhook verification).
"""

from __future__ import annotations

import base64
import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv


class WhoopCryptoNotConfiguredError(RuntimeError):
    pass


def is_configured() -> bool:
    """True when WHOOP_TOKEN_ENC_KEY is present and valid."""
    try:
        _secret_box()
        return True
    except WhoopCryptoNotConfiguredError:
        return False


def _load_env_if_missing() -> None:
    if (os.environ.get("WHOOP_TOKEN_ENC_KEY") or "").strip():
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


@lru_cache
def _secret_box():
    _load_env_if_missing()
    raw = (os.environ.get("WHOOP_TOKEN_ENC_KEY") or "").strip()
    if not raw:
        raise WhoopCryptoNotConfiguredError(
            "Set WHOOP_TOKEN_ENC_KEY (openssl rand -base64 32) to store WHOOP tokens."
        )
    try:
        key = base64.b64decode(raw)
    except Exception as exc:  # noqa: BLE001 - surface a clear config error
        raise WhoopCryptoNotConfiguredError(
            "WHOOP_TOKEN_ENC_KEY must be base64-encoded."
        ) from exc
    if len(key) != 32:
        raise WhoopCryptoNotConfiguredError(
            "WHOOP_TOKEN_ENC_KEY must decode to exactly 32 bytes."
        )
    from nacl.secret import SecretBox

    return SecretBox(key)


def encrypt_token(plaintext: str) -> str:
    """Seal a token and return base64 ciphertext (nonce prepended)."""
    box = _secret_box()
    sealed = box.encrypt(plaintext.encode("utf-8"))
    return base64.b64encode(sealed).decode("ascii")


def decrypt_token(ciphertext_b64: str) -> str:
    """Reverse :func:`encrypt_token`. Raises on tampered/invalid ciphertext."""
    box = _secret_box()
    sealed = base64.b64decode(ciphertext_b64)
    return box.decrypt(sealed).decode("utf-8")
