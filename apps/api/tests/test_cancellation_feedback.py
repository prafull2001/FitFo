from app.services.cancellation_feedback import (
    dedupe_cancellation_rows,
    merge_submission_payload,
    pick_richer_row,
)


def test_merge_submission_keeps_existing_answers_when_resubmit_is_empty() -> None:
    existing = {
        "name": "Emma Dawson",
        "phone": "4196030947",
        "email": "emmadawson711@gmail.com",
        "cancel_reason": "Price",
        "answers": {
            "intent": {"question": "Intent", "value": "A free trial"},
            "cancel_reason": {"question": "Why cancel?", "value": "Price"},
        },
    }
    incoming = {
        "name": "Emma Dawson",
        "phone": "4196030947",
        "email": "emmadawson711@gmail.com",
        "cancel_reason": None,
        "answers": {},
    }

    merged = merge_submission_payload(existing, incoming)

    assert merged["cancel_reason"] == "Price"
    assert merged["answers"]["intent"]["value"] == "A free trial"


def test_dedupe_cancellation_rows_groups_same_email() -> None:
    rows = [
        {
            "id": "b",
            "name": "Emma Dawson",
            "email": "emmadawson711@gmail.com",
            "phone": "4196030947",
            "cancel_reason": None,
            "answers": {},
            "created_at": "2026-07-01T18:56:41Z",
        },
        {
            "id": "a",
            "name": "Emma Dawson",
            "email": "emmadawson711@gmail.com",
            "phone": "4196030947",
            "cancel_reason": "Price",
            "answers": {
                "cancel_reason": {"question": "Why cancel?", "value": "Price"},
                "intent": {"question": "Intent", "value": "A free trial"},
            },
            "created_at": "2026-07-01T17:48:38Z",
        },
    ]

    deduped = dedupe_cancellation_rows(rows)

    assert len(deduped) == 1
    assert deduped[0]["id"] == "a"
    assert deduped[0]["cancel_reason"] == "Price"
    assert deduped[0]["answers"]["intent"]["value"] == "A free trial"


def test_pick_richer_row_prefers_more_answers() -> None:
    sparse = {"answers": {}, "cancel_reason": None, "created_at": "2026-07-02T00:00:00Z"}
    rich = {
        "answers": {"q1": {"value": "Yes"}},
        "cancel_reason": "Price",
        "created_at": "2026-07-01T00:00:00Z",
    }

    assert pick_richer_row(sparse, rich)["cancel_reason"] == "Price"
