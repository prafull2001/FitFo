from __future__ import annotations

import json
import os
import unittest
from unittest.mock import patch

from app.services import translations


class _FakeResponse:
    def __init__(self, payload: dict, status_code: int = 200) -> None:
        self._payload = payload
        self.status_code = status_code
        self.text = json.dumps(payload)
        self.headers = {}

    def json(self) -> dict:
        return self._payload


class _FakeAsyncClient:
    def __init__(self, response: _FakeResponse, capture: dict | None = None, **kwargs) -> None:
        self.response = response
        self.capture = capture if capture is not None else {}

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def post(self, url: str, headers: dict, json: dict):
        self.capture["url"] = url
        self.capture["headers"] = headers
        self.capture["json"] = json
        return self.response


class TranslationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.original_env = os.environ.copy()
        os.environ["OPENAI_API_KEY"] = "openai-key"

    def tearDown(self) -> None:
        os.environ.clear()
        os.environ.update(self.original_env)

    async def test_english_returns_identity_without_openai(self) -> None:
        with patch("app.services.translations.httpx.AsyncClient") as client_mock:
            result = await translations.translate_strings(
                ["Get started", "Continue"],
                target_language="en",
                target_language_name="English",
            )

        self.assertEqual(result["Get started"], "Get started")
        self.assertEqual(result["Continue"], "Continue")
        client_mock.assert_not_called()

    async def test_translate_strings_uses_openai_json_object(self) -> None:
        capture: dict = {}
        response = _FakeResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "Get started": "Comenzar",
                                    "Continue": "Continuar",
                                }
                            )
                        }
                    }
                ]
            }
        )

        with patch(
            "app.services.translations.httpx.AsyncClient",
            return_value=_FakeAsyncClient(response, capture),
        ):
            result = await translations.translate_strings(
                ["Get started", "Continue"],
                target_language="es",
                target_language_name="Spanish",
            )

        self.assertEqual(capture["url"], translations.OPENAI_CHAT_URL)
        self.assertEqual(capture["headers"]["Authorization"], "Bearer openai-key")
        self.assertEqual(capture["json"]["response_format"], {"type": "json_object"})
        self.assertEqual(result["Get started"], "Comenzar")
        self.assertEqual(result["Continue"], "Continuar")

    async def test_missing_translation_falls_back_to_source(self) -> None:
        response = _FakeResponse(
            {"choices": [{"message": {"content": json.dumps({"Continue": "Continuer"})}}]}
        )

        with patch(
            "app.services.translations.httpx.AsyncClient",
            return_value=_FakeAsyncClient(response),
        ):
            result = await translations.translate_strings(
                ["Get started", "Continue"],
                target_language="fr",
                target_language_name="French",
            )

        self.assertEqual(result["Get started"], "Get started")
        self.assertEqual(result["Continue"], "Continuer")
