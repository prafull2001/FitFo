"""Program Agent V2 Step 9 — model adapter tests (no live provider calls)."""

from __future__ import annotations

import logging
import unittest
from typing import Any
from unittest import mock

import httpx

from app.services.llm_json import OPENAI_CHAT_URL
from app.services.program_agent_v2_model_adapter import (
    ProgramAgentV2PreviewModelClient,
    get_preview_model_client,
    preview_model_configured,
    preview_timeout_seconds_from_settings,
    resolve_preview_model_id,
)
from app.services.program_agent_v2_planner import (
    InitialWeekPlannerModelClient,
    ProgramAgentV2ModelUnavailableError,
    ProgramAgentV2PlannerTransportError,
)


def _ok_response(content: str = '{"hello":"world"}') -> mock.Mock:
    resp = mock.Mock()
    resp.status_code = 200
    resp.text = ""
    resp.json.return_value = {"choices": [{"message": {"content": content}}]}
    return resp


class ModelAdapterTests(unittest.TestCase):
    def test_satisfies_protocol(self):
        client: InitialWeekPlannerModelClient = ProgramAgentV2PreviewModelClient(
            model="test-model"
        )
        self.assertTrue(callable(client.generate_structured))

    def test_missing_configuration_raises(self):
        with mock.patch.dict("os.environ", {}, clear=True):
            self.assertFalse(preview_model_configured())
            with self.assertRaises(ProgramAgentV2ModelUnavailableError):
                resolve_preview_model_id()
            with self.assertRaises(ProgramAgentV2ModelUnavailableError):
                get_preview_model_client()

    def test_missing_credentials_raise_unavailable(self):
        with mock.patch.dict(
            "os.environ",
            {"PROGRAM_AGENT_V2_PREVIEW_MODEL": "gpt-test"},
            clear=True,
        ):
            with self.assertRaises(ProgramAgentV2ModelUnavailableError):
                get_preview_model_client()

    def test_configured_model_identifier_used(self):
        with mock.patch.dict(
            "os.environ",
            {
                "OPENAI_API_KEY": "sk-test",
                "PROGRAM_AGENT_V2_PREVIEW_MODEL": "gpt-test-preview",
            },
            clear=False,
        ):
            self.assertEqual(resolve_preview_model_id(), "gpt-test-preview")
            client = get_preview_model_client()
            self.assertEqual(client._model, "gpt-test-preview")

    def test_timeout_from_settings(self):
        with mock.patch.dict(
            "os.environ",
            {"PROGRAM_AGENT_V2_PREVIEW_TIMEOUT_SECONDS": "12.5"},
            clear=False,
        ):
            self.assertEqual(preview_timeout_seconds_from_settings(), 12.5)

    def test_strict_output_schema_and_repair_forwarded(self):
        client = ProgramAgentV2PreviewModelClient(model="gpt-test-preview")
        captured: dict[str, Any] = {}

        def fake_post(**kwargs):
            captured.update(kwargs)
            return _ok_response('{"status":"planned"}')

        with mock.patch.dict(
            "os.environ",
            {"OPENAI_API_KEY": "sk-test", "PROGRAM_AGENT_V2_PREVIEW_MODEL": "gpt-test"},
        ), mock.patch(
            "app.services.program_agent_v2_model_adapter._post_with_retries_sync",
            side_effect=fake_post,
        ):
            out = client.generate_structured(
                system_prompt="sys",
                input_payload={"a": 1},
                output_schema={
                    "type": "object",
                    "properties": {"status": {"type": "string"}},
                    "required": ["status"],
                    "additionalProperties": False,
                },
                repair_issues=["fix me"],
            )
        self.assertEqual(out, {"status": "planned"})
        payload = captured["payload"]
        self.assertEqual(payload["model"], "gpt-test-preview")
        rf = payload["response_format"]
        self.assertEqual(rf["type"], "json_schema")
        self.assertTrue(rf["json_schema"]["strict"])
        self.assertIn("fix me", captured["payload"]["messages"][1]["content"])
        self.assertEqual(captured["url"], OPENAI_CHAT_URL)

    def test_provider_timeout_becomes_transport_error(self):
        client = ProgramAgentV2PreviewModelClient(model="gpt-test-preview")
        with mock.patch.dict(
            "os.environ",
            {"OPENAI_API_KEY": "sk-test", "PROGRAM_AGENT_V2_PREVIEW_MODEL": "gpt-test"},
        ), mock.patch(
            "app.services.program_agent_v2_model_adapter._post_with_retries_sync",
            side_effect=httpx.TimeoutException("timed out"),
        ):
            with self.assertRaises(ProgramAgentV2PlannerTransportError) as ctx:
                client.generate_structured(
                    system_prompt="sys",
                    input_payload={"a": 1},
                    output_schema={"type": "object"},
                )
        self.assertIn("planner_timeout", ctx.exception.issues)

    def test_non_json_response_becomes_typed_error(self):
        client = ProgramAgentV2PreviewModelClient(model="gpt-test-preview")
        with mock.patch.dict(
            "os.environ",
            {"OPENAI_API_KEY": "sk-test"},
        ), mock.patch(
            "app.services.program_agent_v2_model_adapter._post_with_retries_sync",
            return_value=_ok_response("not-json"),
        ):
            with self.assertRaises(ProgramAgentV2PlannerTransportError) as ctx:
                client.generate_structured(
                    system_prompt="sys",
                    input_payload={"a": 1},
                    output_schema={"type": "object"},
                )
        self.assertIn("non_json_model_content", ctx.exception.issues)

    def test_non_mapping_response_becomes_typed_error(self):
        client = ProgramAgentV2PreviewModelClient(model="gpt-test-preview")
        with mock.patch.dict(
            "os.environ",
            {"OPENAI_API_KEY": "sk-test"},
        ), mock.patch(
            "app.services.program_agent_v2_model_adapter._post_with_retries_sync",
            return_value=_ok_response("[1,2,3]"),
        ):
            with self.assertRaises(ProgramAgentV2PlannerTransportError) as ctx:
                client.generate_structured(
                    system_prompt="sys",
                    input_payload={"a": 1},
                    output_schema={"type": "object"},
                )
        self.assertIn("non_mapping_model_content", ctx.exception.issues)

    def test_provider_error_body_not_exposed_in_issues(self):
        client = ProgramAgentV2PreviewModelClient(model="gpt-test-preview")
        resp = mock.Mock()
        resp.status_code = 500
        resp.text = '{"error":{"message":"SECRET_PROVIDER_BODY sk-live-abc"}}'
        with mock.patch.dict(
            "os.environ",
            {"OPENAI_API_KEY": "sk-test"},
        ), mock.patch(
            "app.services.program_agent_v2_model_adapter._post_with_retries_sync",
            return_value=resp,
        ):
            with self.assertRaises(ProgramAgentV2PlannerTransportError) as ctx:
                client.generate_structured(
                    system_prompt="sys",
                    input_payload={"a": 1},
                    output_schema={"type": "object"},
                )
        joined = " ".join(ctx.exception.issues) + " " + str(ctx.exception)
        self.assertNotIn("SECRET_PROVIDER_BODY", joined)
        self.assertNotIn("sk-live-abc", joined)

    def test_no_full_payload_or_credentials_logged(self):
        client = ProgramAgentV2PreviewModelClient(model="gpt-test-preview")
        records: list[str] = []

        class Handler(logging.Handler):
            def emit(self, record: logging.LogRecord) -> None:
                records.append(self.format(record))

        logger = logging.getLogger("app.services.program_agent_v2_model_adapter")
        handler = Handler()
        logger.addHandler(handler)
        try:
            with mock.patch.dict(
                "os.environ",
                {"OPENAI_API_KEY": "sk-secret-value"},
            ), mock.patch(
                "app.services.program_agent_v2_model_adapter._post_with_retries_sync",
                return_value=_ok_response('{"ok":true}'),
            ):
                client.generate_structured(
                    system_prompt="sys",
                    input_payload={"snapshot": {"secret": "SHOULD_NOT_LOG"}},
                    output_schema={"type": "object"},
                )
        finally:
            logger.removeHandler(handler)
        blob = "\n".join(records)
        self.assertNotIn("SHOULD_NOT_LOG", blob)
        self.assertNotIn("sk-secret-value", blob)
        self.assertNotIn('"snapshot"', blob)

    def test_no_live_http_request_occurs(self):
        client = ProgramAgentV2PreviewModelClient(model="gpt-test-preview")
        with mock.patch.dict(
            "os.environ",
            {"OPENAI_API_KEY": "sk-test"},
        ), mock.patch("httpx.Client") as client_cls:
            client_cls.side_effect = AssertionError("live HTTP Client constructed")
            with mock.patch(
                "app.services.program_agent_v2_model_adapter._post_with_retries_sync",
                return_value=_ok_response('{"ok":true}'),
            ):
                out = client.generate_structured(
                    system_prompt="sys",
                    input_payload={"a": 1},
                    output_schema={"type": "object"},
                )
        self.assertEqual(out, {"ok": True})
        client_cls.assert_not_called()


if __name__ == "__main__":
    unittest.main()
