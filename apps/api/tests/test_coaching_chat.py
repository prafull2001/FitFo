from __future__ import annotations

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.coaching_auth import require_coach


def test_private_room_uses_the_member_accessible_direct_message() -> None:
    from app.services import coaching_chat

    expected = {"id": "room-1", "room_type": "private", "client_id": "client-1"}
    with patch(
        "app.services.coaching_client_chat.get_or_create_direct_room", return_value=expected
    ) as create_direct:
        room = coaching_chat.create_room(
            "coach-1", name="Chat with Rohan", room_type="private", client_id="client-1"
        )

    assert room == expected
    create_direct.assert_called_once_with("coach-1", "client-1", name="Chat with Rohan")


def test_private_room_requires_a_client() -> None:
    client = TestClient(app)
    app.dependency_overrides[require_coach] = lambda: {"id": "coach-1"}
    try:
        with patch("app.routers.coaching_chat.whop_chat.is_configured", return_value=True):
            response = client.post(
                "/coaching/me/chat/rooms",
                json={"name": "Private chat", "room_type": "private"},
            )
    finally:
        app.dependency_overrides.pop(require_coach, None)

    assert response.status_code == 422
    assert response.json()["detail"] == "client_required"


def test_coach_chat_display_name_prefers_brand_name() -> None:
    from app.services.coaching_chat import _coach_chat_display_name

    assert (
        _coach_chat_display_name(
            {"brand_name": "TNF", "name": "Arjun Kulkarni", "handle": "tnf", "email": "a@b.com"}
        )
        == "TNF"
    )
