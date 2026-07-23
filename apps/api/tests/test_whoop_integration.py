"""Unit tests for the WHOOP integration.

Covers the pure/unit-testable seams: record → DB mappers, webhook signature
verification, OAuth state signing, token refresh, and webhook-event routing.
External calls (WHOOP HTTP, Supabase) are monkeypatched.
"""

import base64
import hashlib
import hmac
import os
import time

import pytest

from app.services import (
    jwt_auth,
    supabase_db,
    whoop_client,
    whoop_crypto,
    whoop_oauth,
    whoop_sync,
    whoop_webhook,
)


# WHOOP OpenAPI example payloads ------------------------------------------------

RECOVERY_RECORD = {
    "cycle_id": 93845,
    "sleep_id": "ecfc6a15-4661-442f-a9a4-f160dd7afae8",
    "user_id": 10129,
    "created_at": "2022-04-24T11:25:44.774Z",
    "updated_at": "2022-04-24T14:25:44.774Z",
    "score_state": "SCORED",
    "score": {
        "user_calibrating": False,
        "recovery_score": 44,
        "resting_heart_rate": 64,
        "hrv_rmssd_milli": 31.813562,
        "spo2_percentage": 95.6875,
        "skin_temp_celsius": 33.7,
    },
}

SLEEP_RECORD = {
    "id": "ecfc6a15-4661-442f-a9a4-f160dd7afae8",
    "cycle_id": 93845,
    "user_id": 10129,
    "created_at": "2022-04-24T11:25:44.774Z",
    "updated_at": "2022-04-24T14:25:44.774Z",
    "start": "2022-04-24T02:25:44.774Z",
    "end": "2022-04-24T10:25:44.774Z",
    "timezone_offset": "-05:00",
    "nap": False,
    "score_state": "SCORED",
    "score": {
        "stage_summary": {
            "total_in_bed_time_milli": 30272735,
            "total_awake_time_milli": 1403507,
            "total_no_data_time_milli": 0,
            "total_light_sleep_time_milli": 14905851,
            "total_slow_wave_sleep_time_milli": 6630370,
            "total_rem_sleep_time_milli": 5879573,
            "sleep_cycle_count": 3,
            "disturbance_count": 12,
        },
        "respiratory_rate": 16.11328125,
        "sleep_performance_percentage": 98.0,
        "sleep_consistency_percentage": 90.0,
        "sleep_efficiency_percentage": 91.69533848,
    },
}

CYCLE_RECORD = {
    "id": 93845,
    "user_id": 10129,
    "created_at": "2022-04-24T11:25:44.774Z",
    "updated_at": "2022-04-24T14:25:44.774Z",
    "start": "2022-04-24T02:25:44.774Z",
    "end": "2022-04-24T10:25:44.774Z",
    "timezone_offset": "-05:00",
    "score_state": "SCORED",
    "score": {
        "strain": 5.2951527,
        "kilojoule": 8288.297,
        "average_heart_rate": 68,
        "max_heart_rate": 141,
    },
}


# Mappers -----------------------------------------------------------------------

def test_map_recovery():
    row = whoop_sync.map_recovery(RECOVERY_RECORD)
    assert row["cycle_id"] == 93845
    assert row["sleep_id"] == "ecfc6a15-4661-442f-a9a4-f160dd7afae8"
    assert row["recovery_score"] == 44
    assert row["resting_heart_rate"] == 64
    assert row["hrv_rmssd_milli"] == pytest.approx(31.813562)
    assert row["score_state"] == "SCORED"
    assert row["whoop_updated_at"] == "2022-04-24T14:25:44.774Z"
    assert row["raw"] is RECOVERY_RECORD


def test_map_sleep():
    row = whoop_sync.map_sleep(SLEEP_RECORD)
    assert row["sleep_id"] == "ecfc6a15-4661-442f-a9a4-f160dd7afae8"
    assert row["cycle_id"] == 93845
    assert row["start_at"] == "2022-04-24T02:25:44.774Z"
    assert row["nap"] is False
    assert row["sleep_performance_pct"] == pytest.approx(98.0)
    assert row["sleep_efficiency_pct"] == pytest.approx(91.69533848)
    assert row["respiratory_rate"] == pytest.approx(16.11328125)
    assert row["total_in_bed_time_milli"] == 30272735
    assert row["total_rem_sleep_time_milli"] == 5879573
    assert row["sleep_cycle_count"] == 3
    assert row["disturbance_count"] == 12


def test_map_cycle():
    row = whoop_sync.map_cycle(CYCLE_RECORD)
    assert row["cycle_id"] == 93845
    assert row["strain"] == pytest.approx(5.2951527)
    assert row["kilojoule"] == pytest.approx(8288.297)
    assert row["average_heart_rate"] == 68
    assert row["max_heart_rate"] == 141
    assert row["score_state"] == "SCORED"


def test_mappers_tolerate_unscored_records():
    # PENDING_SCORE records omit "score"; mappers must not crash.
    unscored = {"id": 1, "cycle_id": 1, "score_state": "PENDING_SCORE"}
    assert whoop_sync.map_cycle(unscored)["strain"] is None
    assert whoop_sync.map_recovery(unscored)["recovery_score"] is None
    assert whoop_sync.map_sleep(unscored)["sleep_performance_pct"] is None


# Webhook signature -------------------------------------------------------------

def _sign(secret: str, timestamp: str, body: bytes) -> str:
    digest = hmac.new(secret.encode(), timestamp.encode() + body, hashlib.sha256).digest()
    return base64.b64encode(digest).decode()


def test_webhook_signature_accepts_valid(monkeypatch):
    monkeypatch.setenv("WHOOP_CLIENT_SECRET", "s3cret")
    body = b'{"type":"recovery.updated","user_id":10129,"id":"abc"}'
    ts = str(int(time.time() * 1000))
    sig = _sign("s3cret", ts, body)
    assert whoop_webhook.verify_signature(raw_body=body, signature_b64=sig, timestamp=ts)


def test_webhook_signature_rejects_tampered_body(monkeypatch):
    monkeypatch.setenv("WHOOP_CLIENT_SECRET", "s3cret")
    ts = str(int(time.time() * 1000))
    sig = _sign("s3cret", ts, b"original")
    assert not whoop_webhook.verify_signature(
        raw_body=b"tampered", signature_b64=sig, timestamp=ts
    )


def test_webhook_signature_rejects_stale_timestamp(monkeypatch):
    monkeypatch.setenv("WHOOP_CLIENT_SECRET", "s3cret")
    body = b"x"
    ts = str(int((time.time() - 3600) * 1000))  # an hour old
    sig = _sign("s3cret", ts, body)
    assert not whoop_webhook.verify_signature(
        raw_body=body, signature_b64=sig, timestamp=ts
    )


def test_webhook_signature_open_when_secret_unset(monkeypatch):
    monkeypatch.delenv("WHOOP_CLIENT_SECRET", raising=False)
    # Force the lazy .env loader to a no-op so a real .env can't set the secret.
    monkeypatch.setattr(whoop_webhook, "_load_env_if_missing", lambda: None)
    assert whoop_webhook.verify_signature(raw_body=b"x", signature_b64=None, timestamp=None)


# OAuth state + authorize URL ---------------------------------------------------

def test_state_round_trip(monkeypatch):
    monkeypatch.setenv("APP_JWT_SECRET", "test-secret")
    jwt_auth._jwt_secret.cache_clear()
    state = whoop_oauth.create_state("profile-123")
    assert whoop_oauth.profile_id_from_state(state) == "profile-123"


def test_state_rejects_tampered(monkeypatch):
    monkeypatch.setenv("APP_JWT_SECRET", "test-secret")
    jwt_auth._jwt_secret.cache_clear()
    with pytest.raises(jwt_auth.InvalidAccessTokenError):
        whoop_oauth.profile_id_from_state("not-a-jwt")


def test_is_configured_requires_token_enc_key(monkeypatch):
    monkeypatch.setenv("WHOOP_CLIENT_ID", "client-abc")
    monkeypatch.setenv("WHOOP_CLIENT_SECRET", "sekret")
    monkeypatch.setenv("WHOOP_REDIRECT_URI", "https://api.fitfo.app/whoop/callback")
    monkeypatch.delenv("WHOOP_TOKEN_ENC_KEY", raising=False)
    whoop_crypto._secret_box.cache_clear()
    assert not whoop_oauth.is_configured()


def test_build_authorize_url(monkeypatch):
    monkeypatch.setenv("WHOOP_CLIENT_ID", "client-abc")
    monkeypatch.setenv("WHOOP_CLIENT_SECRET", "sekret")
    monkeypatch.setenv("WHOOP_REDIRECT_URI", "https://api.fitfo.app/whoop/callback")
    monkeypatch.setenv("WHOOP_TOKEN_ENC_KEY", base64.b64encode(b"k" * 32).decode())
    whoop_crypto._secret_box.cache_clear()
    assert whoop_oauth.is_configured()
    url = whoop_oauth.build_authorize_url(state="STATE123")
    assert url.startswith("https://api.prod.whoop.com/oauth/oauth2/auth?")
    assert "client_id=client-abc" in url
    assert "response_type=code" in url
    assert "state=STATE123" in url
    assert "offline" in url  # refresh-token scope must be requested


# Token refresh -----------------------------------------------------------------

def test_get_valid_access_token_refreshes_when_near_expiry(monkeypatch):
    calls = {}

    monkeypatch.setattr(
        supabase_db,
        "get_whoop_connection",
        lambda pid: {
            "profile_id": pid,
            "access_token_enc": "OLD_ENC",
            "refresh_token_enc": "REFRESH_ENC",
            "token_expires_at": "2000-01-01T00:00:00+00:00",  # long expired
            "revoked_at": None,
        },
    )
    # Bypass real crypto (no nacl needed): treat enc/dec as identity-ish.
    monkeypatch.setattr(whoop_oauth.whoop_crypto, "decrypt_token", lambda v: v)
    monkeypatch.setattr(whoop_oauth.whoop_crypto, "encrypt_token", lambda v: f"ENC({v})")
    monkeypatch.setattr(
        whoop_oauth,
        "refresh_tokens",
        lambda rt: {"access_token": "NEW_ACCESS", "refresh_token": "NEW_REFRESH", "expires_in": 3600},
    )
    monkeypatch.setattr(
        supabase_db,
        "update_whoop_tokens",
        lambda pid, **kw: calls.update({"pid": pid, **kw}),
    )

    token = whoop_oauth.get_valid_access_token("p1")
    assert token == "NEW_ACCESS"
    assert calls["access_token_enc"] == "ENC(NEW_ACCESS)"
    assert calls["refresh_token_enc"] == "ENC(NEW_REFRESH)"


def test_get_valid_access_token_no_connection(monkeypatch):
    monkeypatch.setattr(supabase_db, "get_whoop_connection", lambda pid: None)
    with pytest.raises(whoop_oauth.WhoopNotConnectedError):
        whoop_oauth.get_valid_access_token("p1")


# Webhook-event routing ---------------------------------------------------------

def test_handle_sleep_updated(monkeypatch):
    upserts = {}
    monkeypatch.setattr(whoop_oauth, "get_valid_access_token", lambda pid: "tok")
    monkeypatch.setattr(whoop_client, "get_sleep_by_id", lambda t, sid: SLEEP_RECORD)
    monkeypatch.setattr(
        supabase_db, "upsert_whoop_sleep", lambda pid, row: upserts.update({"sleep": row})
    )
    whoop_sync.handle_webhook_event("p1", "sleep.updated", SLEEP_RECORD["id"])
    assert upserts["sleep"]["sleep_id"] == SLEEP_RECORD["id"]


def test_handle_recovery_updated_resolves_sleep_to_cycle(monkeypatch):
    seen = {}
    monkeypatch.setattr(whoop_oauth, "get_valid_access_token", lambda pid: "tok")
    monkeypatch.setattr(whoop_client, "get_sleep_by_id", lambda t, sid: SLEEP_RECORD)
    monkeypatch.setattr(
        whoop_client, "get_recovery_for_cycle", lambda t, cid: RECOVERY_RECORD
    )
    monkeypatch.setattr(whoop_client, "get_cycle_by_id", lambda t, cid: CYCLE_RECORD)
    monkeypatch.setattr(supabase_db, "upsert_whoop_sleep", lambda pid, row: seen.setdefault("sleep", row))
    monkeypatch.setattr(supabase_db, "upsert_whoop_recovery", lambda pid, row: seen.setdefault("recovery", row))
    monkeypatch.setattr(supabase_db, "upsert_whoop_cycle", lambda pid, row: seen.setdefault("cycle", row))

    whoop_sync.handle_webhook_event("p1", "recovery.updated", SLEEP_RECORD["id"])
    assert seen["recovery"]["cycle_id"] == 93845
    assert seen["cycle"]["cycle_id"] == 93845
    assert seen["sleep"]["sleep_id"] == SLEEP_RECORD["id"]


def test_handle_recovery_deleted(monkeypatch):
    deletes = {}
    monkeypatch.setattr(
        supabase_db,
        "delete_whoop_recovery_by_sleep_id",
        lambda pid, sid: deletes.update({"pid": pid, "sid": sid}),
    )
    whoop_sync.handle_webhook_event("p1", "recovery.deleted", "sleep-uuid")
    assert deletes == {"pid": "p1", "sid": "sleep-uuid"}


def test_handle_workout_event_ignored(monkeypatch):
    # Out of scope for v1 — must be a no-op that doesn't call the API.
    def _boom(*a, **k):  # pragma: no cover - should never run
        raise AssertionError("workout events must be ignored")

    monkeypatch.setattr(whoop_oauth, "get_valid_access_token", _boom)
    whoop_sync.handle_webhook_event("p1", "workout.updated", "wid")


# Crypto round-trip (needs pynacl) ---------------------------------------------

def test_crypto_round_trip(monkeypatch):
    pytest.importorskip("nacl")
    from app.services import whoop_crypto

    # 32-byte key, base64-encoded.
    monkeypatch.setenv("WHOOP_TOKEN_ENC_KEY", base64.b64encode(b"k" * 32).decode())
    whoop_crypto._secret_box.cache_clear()
    ciphertext = whoop_crypto.encrypt_token("super-secret-token")
    assert ciphertext != "super-secret-token"
    assert whoop_crypto.decrypt_token(ciphertext) == "super-secret-token"
