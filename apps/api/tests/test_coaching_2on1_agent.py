"""Tests for the 2:1 Sendblue conversational agent."""

from __future__ import annotations

import unittest
from unittest.mock import AsyncMock, patch

from app.services.coaching_2on1_agent import (
    _fallback_reply,
    agent_enabled,
    generate_agent_reply,
)


class TestAgentFallback(unittest.TestCase):
    def test_opt_in_fallback_welcome(self) -> None:
        reply = _fallback_reply(
            phone="+15555550100",
            name="Joe",
            content="FITFO",
            launch={"link": "https://fitfo.app/launch?u=TLSlp1DkH7x4ayEo"},
        )
        self.assertIn("joe", reply.lower())
        self.assertIn("stoked you're in", reply.lower())
        self.assertIn("8PM EST tomorrow (Friday)", reply)
        self.assertIn("launch?u=TLSlp1DkH7x4ayEo", reply)
        self.assertIn("support@fitfo.app", reply)

    def test_opt_in_fallback_includes_link(self) -> None:
        reply = _fallback_reply(
            phone="+15555550100",
            name="Rohan Kulkarni",
            content="FITFO",
            launch={"link": "https://www.fitfo.app/launch?u=abc123"},
        )
        self.assertIn("rohan", reply.lower())
        self.assertIn("launch?u=abc123", reply)
        self.assertIn("stoked you're in", reply.lower())

    def test_paid_fallback_includes_code(self) -> None:
        reply = _fallback_reply(
            phone="+15555550100",
            name="Rohan",
            content="where's my code",
            launch={
                "link": "https://www.fitfo.app/launch?u=abc123",
                "paid": True,
                "access_code": "JN-ABC123",
            },
        )
        self.assertIn("JN-ABC123", reply)
        self.assertIn("coaching", reply.lower())

    def test_billing_fallback_routes_to_email(self) -> None:
        reply = _fallback_reply(
            phone="+15555550100",
            name="Joe",
            content="I was double charged need a refund",
            launch={"link": "https://fitfo.app/launch?u=abc123"},
        )
        self.assertIn("support@fitfo.app", reply)

    def test_call_fallback_mentions_launch_time(self) -> None:
        reply = _fallback_reply(
            phone="+15555550100",
            name="Joe",
            content="when is the call?",
            launch={"link": "https://fitfo.app/launch?u=abc123"},
        )
        self.assertIn("8PM EST tomorrow (Friday)", reply)


class TestGenerateAgentReply(unittest.IsolatedAsyncioTestCase):
    async def test_fitfo_opt_in_uses_welcome_without_llm(self) -> None:
        with patch(
            "app.services.coaching_2on1_agent.llm_json.chat_json",
            new_callable=AsyncMock,
        ) as mock_llm:
            with patch(
                "app.services.coaching_2on1_agent.get_or_create_link_by_phone",
                return_value={"link": "https://fitfo.app/launch?u=tok"},
            ):
                with patch(
                    "app.services.coaching_2on1_agent.list_recent_messages",
                    return_value=[],
                ):
                    result = await generate_agent_reply(
                        phone="+15555550100",
                        content="FITFO",
                        name="Joe",
                        pipeline_status="",
                    )
        mock_llm.assert_not_called()
        self.assertTrue(result["send_reply"])
        self.assertIn("stoked you're in", result["reply"].lower())
        self.assertEqual(result["intent"], "opt_in")

    async def test_uses_llm_reply_when_available(self) -> None:
        with patch(
            "app.services.coaching_2on1_agent.llm_json.chat_json",
            new_callable=AsyncMock,
        ) as mock_llm:
            mock_llm.return_value = {
                "reply": "yo rohan its jacob. open your link and pay $100/mo",
                "send_reply": True,
                "intent": "question",
                "mark_link_sent": True,
                "pipeline_status": "sent_link",
            }
            with patch(
                "app.services.coaching_2on1_agent.get_or_create_link_by_phone",
                return_value={"link": "https://www.fitfo.app/launch?u=tok"},
            ):
                with patch(
                    "app.services.coaching_2on1_agent.list_recent_messages",
                    return_value=[],
                ):
                    result = await generate_agent_reply(
                        phone="+15555550100",
                        content="how does this work?",
                        name="Rohan",
                        pipeline_status="texted_in",
                    )
        self.assertTrue(result["send_reply"])
        self.assertIn("jacob", result["reply"].lower())
        self.assertEqual(result["intent"], "question")

    async def test_falls_back_when_llm_empty(self) -> None:
        with patch(
            "app.services.coaching_2on1_agent.llm_json.chat_json",
            new_callable=AsyncMock,
            return_value={},
        ):
            with patch(
                "app.services.coaching_2on1_agent.get_or_create_link_by_phone",
                return_value={"link": "https://www.fitfo.app/launch?u=tok"},
            ):
                with patch(
                    "app.services.coaching_2on1_agent.list_recent_messages",
                    return_value=[],
                ):
                    result = await generate_agent_reply(
                        phone="+15555550100",
                        content="how does this work?",
                        name="Rohan",
                        pipeline_status="",
                    )
        self.assertTrue(result["send_reply"])
        self.assertIn("launch?u=tok", result["reply"])


class TestAgentEnabled(unittest.TestCase):
    def test_disabled_by_default(self) -> None:
        with patch.dict("os.environ", {"SENDBLUE_AGENT_ENABLED": ""}, clear=False):
            self.assertFalse(agent_enabled())

    def test_enabled_when_one(self) -> None:
        with patch.dict("os.environ", {"SENDBLUE_AGENT_ENABLED": "1"}, clear=False):
            self.assertTrue(agent_enabled())

    def test_disabled_when_zero(self) -> None:
        with patch.dict("os.environ", {"SENDBLUE_AGENT_ENABLED": "0"}, clear=False):
            self.assertFalse(agent_enabled())


class TestLaunchFaq(unittest.TestCase):
    def test_faq_includes_call_time(self) -> None:
        from app.services.coaching_2on1_faq import LAUNCH_CALL_SUMMARY, faq_block_for_agent

        self.assertIn("Friday", LAUNCH_CALL_SUMMARY)
        block = faq_block_for_agent()
        self.assertIn("Official Q&A", block)
        self.assertIn("$100/month", block)
        self.assertIn("JN-XXXXXX", block)

    def test_agent_prompt_includes_faq(self) -> None:
        from app.services.coaching_2on1_agent import _agent_system_prompt

        prompt = _agent_system_prompt(coach="Jacob")
        self.assertIn("Official Q&A", prompt)
        self.assertIn("8PM EST tomorrow (Friday)", prompt)
        self.assertIn("Navigation playbook", prompt)
        self.assertIn("support@fitfo.app", prompt)


if __name__ == "__main__":
    unittest.main()
