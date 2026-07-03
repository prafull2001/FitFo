"""Conversational Sendblue agent for the Jacob & Nuno 2:1 launch line.

When someone texts +1 (845) 866-5930, this module generates a short iMessage
reply that walks them through onboarding and answers common questions. Runs in
a background task so the webhook always returns fast.
"""

from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
from typing import Any, Mapping, Optional

from dotenv import load_dotenv

from app.services import llm_json, sendblue
from app.services.coaching_2on1_faq import (
    LAUNCH_CALL_SUMMARY,
    LAUNCH_LINE_DISPLAY,
    SUPPORT_EMAIL,
    faq_block_for_agent,
)
from app.services.coaching_2on1_inbound import (
    STATUS_NEEDS_HELP,
    STATUS_READY,
    STATUS_SENT_LINK,
    advance_pipeline,
    is_opt_in,
    mark_link_sent_many,
    patch_lead_pipeline,
)
from app.services.coaching_2on1_launch import (
    LAUNCH_OFFER_NAME,
    LAUNCH_PRICE_CENTS,
    get_or_create_link_by_phone,
    public_web_url,
)
from app.services.coaching_2on1_messages import (
    list_recent_messages,
    log_message,
    stamp_lead_intent,
    stamp_message_intent,
)

_LOG = logging.getLogger(__name__)

_COACHES = ("Jacob", "Nuno")
_VALID_INTENTS = frozenset({"opt_in", "ready", "needs_help", "question", "thanks", "other"})
_INTENT_TO_PIPELINE = {
    "opt_in": STATUS_SENT_LINK,
    "ready": STATUS_READY,
    "needs_help": STATUS_NEEDS_HELP,
    "question": STATUS_NEEDS_HELP,
}


def _env(name: str, default: str) -> str:
    value = (os.environ.get(name) or "").strip()
    if value:
        return value
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)
    return (os.environ.get(name) or "").strip() or default


def agent_enabled() -> bool:
    return _env("SENDBLUE_AGENT_ENABLED", "0") not in {"0", "false", "False"}


def _coach_for_phone(phone: str) -> str:
    h = 0
    for ch in phone or "":
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return _COACHES[h % len(_COACHES)]


def _first_name(name: Optional[str]) -> str:
    return ((name or "").strip().split(" ") or [""])[0].strip()


def _price_label() -> str:
    dollars = LAUNCH_PRICE_CENTS // 100
    return f"${dollars}/mo"


def _welcome_reply(
    *,
    phone: str,
    name: Optional[str],
    launch: Optional[Mapping[str, Any]],
) -> str:
    """First-touch welcome — matches the launch SMS tone (FITFO opt-in)."""
    first = _first_name(name).lower()
    coach = _coach_for_phone(phone).lower()
    link = (launch or {}).get("link") or f"{public_web_url()}/coaching/jacob-and-nuno"
    opener = f"yo {first} its {coach}" if first else f"yo its {coach}"
    return (
        f"{opener}. stoked you're in. the call is {LAUNCH_CALL_SUMMARY}. "
        f"get your access code here: {link} "
        f"questions about pricing, the app, or the call? text back here anytime. "
        f"billing or anything bigger: {SUPPORT_EMAIL}"
    )


def _fallback_reply(
    *,
    phone: str,
    name: Optional[str],
    content: str,
    launch: Optional[Mapping[str, Any]],
) -> str:
    """Deterministic reply when the LLM is unavailable."""
    first = _first_name(name).lower()
    coach = _coach_for_phone(phone).lower()
    opener = f"yo {first} its {coach}" if first else f"yo its {coach}"
    link = (launch or {}).get("link") or f"{public_web_url()}/coaching/jacob-and-nuno"
    lower = (content or "").lower()

    if is_opt_in(content):
        return _welcome_reply(phone=phone, name=name, launch=launch)

    if (launch or {}).get("paid") and (launch or {}).get("access_code"):
        code = launch["access_code"]
        return (
            f"{opener}. you're paid — your code is {code}. "
            f"download fitfo (fitfo.app/app), make an account, open Coaching, and enter that code"
        )

    if (launch or {}).get("paid"):
        return (
            f"{opener}. payment went through — check your email for the access code, "
            f"then download fitfo and enter it under Coaching to join jacob & nuno"
        )

    if any(w in lower for w in ("thursday", "friday", "tomorrow", "tmr", "call", "zoom", "meeting", "8pm", "8 pm")):
        return (
            f"{opener}. group intro call is {LAUNCH_CALL_SUMMARY}. "
            f"join details come once you're in. need the setup link? {link}"
        )

    if any(w in lower for w in ("price", "pricing", "cost", "how much", "$", "100")):
        return (
            f"{opener}. founding price is {_price_label()} for jacob & nuno coaching + fitfo pro. "
            f"cancel anytime. your link: {link}"
        )

    if any(
        w in lower
        for w in ("refund", "charged", "billing", "cancel sub", "double charge", "payment failed")
    ):
        return (
            f"{opener}. for billing or payment stuff email {SUPPORT_EMAIL} — "
            f"they'll get you sorted within an hour. i can help with setup and access codes here"
        )

    if any(w in lower for w in ("code", "access", "join", "unlock", "community")):
        if (launch or {}).get("access_code"):
            return _fallback_reply(
                phone=phone,
                name=name,
                content="where's my code",
                launch=launch,
            )
        return (
            f"{opener}. open {link} — pay {_price_label()} and you'll get your JN- access code "
            f"on the page + email. then download fitfo and enter it under Coaching"
        )

    if any(w in lower for w in ("app", "download", "ios", "android", "iphone")):
        return (
            f"{opener}. iOS: fitfo.app/app or App Store. Android: link on your launch page after pay. "
            f"then Coaching tab → enter your JN- code"
        )

    if any(w in lower for w in ("stuck", "help", "confus", "how do i", "what do i", "next step")):
        return (
            f"{opener}. next steps: 1) open {link} 2) pay {_price_label()} 3) copy your JN- code "
            f"4) download fitfo 5) Coaching tab → enter code. lmk which step you're on"
        )

    return (
        f"{opener}. your link is {link} — pay {_price_label()} to get your access code. "
        f"text me pricing, the app, or the {LAUNCH_CALL_SUMMARY} call. "
        f"billing: {SUPPORT_EMAIL}"
    )


def _agent_system_prompt(*, coach: str) -> str:
    return f"""You are {coach}, one of two coaches (Jacob & Nuno) on the FitFo team. You text leads over iMessage from the FitFo launch line ({LAUNCH_LINE_DISPLAY}).

Your job: walk each person through onboarding step by step, answer questions using the official Q&A below, and keep them moving forward. Sound like a real coach texting — casual, warm, concise. Lowercase is fine. No corporate speak. No markdown.

## The offer
- {LAUNCH_OFFER_NAME}: two coaches (Jacob AND Nuno) coaching you together in one in-app community
- Founding price: {_price_label()} subscription, cancel anytime
- Includes full FitFo Pro app access

## Onboarding flow — guide them based on where they are
1. They text FITFO (or any message) to {LAUNCH_LINE_DISPLAY} — they're talking to you now
2. Send their personal launch link (in context as launch_link) — ONLY use the link in context, never invent URLs. The link is where they pay and receive their access code — not the code itself.
3. On the launch page: confirm their name
4. Pay {_price_label()} — if has_card_on_file is true, presale card is on file but they are NOT charged until they confirm on the page
5. After payment: access code on the page + email (format JN-XXXXXX)
6. Download FitFo (iOS: fitfo.app/app or App Store; Android: link on launch page after pay)
7. Create a FitFo account → open Coaching tab → enter JN- code
8. They're in — both coaches are in the community with them
9. Group intro call: {LAUNCH_CALL_SUMMARY} (details after they're in)

## Navigation playbook (pick the right path)
- **Hasn't paid yet** → send launch_link, explain pay → get code → download app → enter code under Coaching
- **Paid, asks for code** → give access_code from context; if missing, say check email or text back
- **Paid, has code, can't get in** → app download link + Coaching tab + where to enter JN- code; ask which step fails
- **Call / time / tomorrow / Friday** → {LAUNCH_CALL_SUMMARY}, group intro, details after signup
- **Pricing / what's included** → {_price_label()}, 2 coaches one community, FitFo Pro included
- **App questions** → what FitFo does, how to download, Coaching tab for access code

## Text vs email — never mix these up
**Handle on this text line:** pricing, app help, onboarding steps, access codes, launch link, launch call time, what's included
**Send to {SUPPORT_EMAIL}:** billing disputes, refunds, double charges, payment failures, subscription cancel, account/email changes, anything legal or sensitive
**If you don't know or can't verify from context:** say you're not sure, tell them to email {SUPPORT_EMAIL} (responds within ~1 hour). Do NOT guess. Set escalate true for billing/angry/complex cases.

## Facts you must not contradict
- Price is always {_price_label()} for this launch
- Intro / launch group call: {LAUNCH_CALL_SUMMARY}
- Access codes look like JN-XXXXXX (6 chars after JN-)
- This is NOT 1-on-1 with only one coach — it's 2 coaches, one shared community
- Presale page: {public_web_url()}/coaching/jacob-and-nuno

{faq_block_for_agent()}

## Reply rules
- Keep each reply under 480 characters. One message, not an essay.
- Use their first name when you know it.
- FITFO opt-in or brand-new lead: welcome them ("stoked you're in"), mention {LAUNCH_CALL_SUMMARY}, include launch_link.
- Include launch_link when they need to pay or haven't opened it yet (unless already paid).
- Include access_code when paid and they ask how to get in / lost code.
- If they say thanks with no question, reply briefly or set send_reply false.
- Angry, billing wrong, refund, or you can't help → escalate true + mention {SUPPORT_EMAIL}.
- Never claim you completed an action you didn't (don't say "just sent" unless link/code is in this reply).
- Do not make up access codes, links, or prices not in context.

Return JSON only:
{{
  "reply": "text to send, or empty string",
  "send_reply": true,
  "intent": "opt_in|ready|needs_help|question|thanks|other",
  "mark_link_sent": false,
  "pipeline_status": "sent_link|ready|needs_help or empty to keep current",
  "escalate": false
}}"""


def _build_agent_payload(
    *,
    phone: str,
    content: str,
    name: Optional[str],
    pipeline_status: str,
    launch: Optional[Mapping[str, Any]],
    history: list[dict[str, Any]],
) -> dict[str, Any]:
    thread = [
        {
            "from": "lead" if row.get("direction") == "inbound" else "coach",
            "text": (row.get("content") or "")[:500],
        }
        for row in history
        if (row.get("content") or "").strip()
    ]
    return {
        "coach_persona": _coach_for_phone(phone),
        "lead_first_name": _first_name(name) or None,
        "pipeline_status": pipeline_status or "unknown",
        "inbound_message": content[:1000],
        "launch_link": (launch or {}).get("link"),
        "has_opened_launch": bool((launch or {}).get("opened")),
        "is_paid": bool((launch or {}).get("paid")),
        "has_card_on_file": bool((launch or {}).get("has_card")),
        "access_code": (launch or {}).get("access_code"),
        "recent_thread": thread[-10:],
        "is_fitfo_opt_in": is_opt_in(content),
    }


async def generate_agent_reply(
    *,
    phone: str,
    content: str,
    name: Optional[str],
    pipeline_status: str,
) -> dict[str, Any]:
    launch = get_or_create_link_by_phone(phone)
    history = list_recent_messages(phone=phone, limit=12)

    # FITFO opt-in: fast, consistent welcome (launch-day blast).
    if is_opt_in(content):
        welcome = _welcome_reply(phone=phone, name=name, launch=launch)
        return {
            "reply": welcome[:480],
            "send_reply": True,
            "intent": "opt_in",
            "mark_link_sent": True,
            "pipeline_status": STATUS_SENT_LINK,
            "escalate": False,
        }

    coach = _coach_for_phone(phone)
    payload = _build_agent_payload(
        phone=phone,
        content=content,
        name=name,
        pipeline_status=pipeline_status,
        launch=launch,
        history=history,
    )

    raw = await llm_json.chat_json(
        _agent_system_prompt(coach=coach),
        payload,
        label="2on1-agent",
        temperature=0.35,
        max_tokens=512,
    )

    if not raw or not isinstance(raw, dict):
        return {
            "reply": _fallback_reply(
                phone=phone, name=name, content=content, launch=launch
            ),
            "send_reply": True,
            "intent": "opt_in" if is_opt_in(content) else "question",
            "mark_link_sent": bool(is_opt_in(content) or not pipeline_status),
            "pipeline_status": STATUS_SENT_LINK if is_opt_in(content) else "",
            "escalate": False,
        }

    reply = str(raw.get("reply") or "").strip()
    send_reply = raw.get("send_reply")
    if send_reply is None:
        send_reply = bool(reply)
    intent = str(raw.get("intent") or "").strip().lower()
    if intent not in _VALID_INTENTS:
        intent = "question" if "?" in content else "other"

    if not reply and send_reply:
        reply = _fallback_reply(
            phone=phone, name=name, content=content, launch=launch
        )

    return {
        "reply": reply[:480],
        "send_reply": bool(send_reply) and bool(reply),
        "intent": intent,
        "mark_link_sent": bool(raw.get("mark_link_sent")),
        "pipeline_status": str(raw.get("pipeline_status") or "").strip(),
        "escalate": bool(raw.get("escalate")),
    }


async def handle_inbound_agent_async(
    *,
    message_id: Optional[str],
    lead_ids: tuple[str, ...],
    phone: str,
    content: str,
    name: Optional[str],
    pipeline_status: str,
) -> None:
    """Generate and send an agent reply. Never raises."""
    if not agent_enabled():
        return
    if not sendblue.configured():
        _LOG.info("2on1-agent: sendblue not configured, skipping phone=%s", phone)
        return
    if not (content or "").strip():
        return

    result = await generate_agent_reply(
        phone=phone,
        content=content,
        name=name,
        pipeline_status=pipeline_status,
    )

    if not result.get("send_reply"):
        _LOG.info("2on1-agent: no reply phone=%s intent=%s", phone, result.get("intent"))
        return

    reply = str(result.get("reply") or "").strip()
    if not reply:
        return

    sent = sendblue.send_message(to=phone, content=reply)
    if not sent:
        _LOG.warning("2on1-agent: send failed phone=%s", phone)
        return

    intent = str(result.get("intent") or "other")
    final_status = pipeline_status
    suggested = str(result.get("pipeline_status") or "").strip()
    if suggested:
        advanced = advance_pipeline(pipeline_status, suggested)
        if advanced:
            final_status = advanced
    elif intent in _INTENT_TO_PIPELINE:
        advanced = advance_pipeline(pipeline_status, _INTENT_TO_PIPELINE[intent])
        if advanced:
            final_status = advanced

    if result.get("mark_link_sent") and lead_ids:
        mark_link_sent_many(lead_ids)
        if advance_pipeline(final_status, STATUS_SENT_LINK):
            final_status = STATUS_SENT_LINK

    if result.get("escalate") and lead_ids:
        patch_lead_pipeline(lead_ids=lead_ids, pipeline_status=STATUS_NEEDS_HELP)
        final_status = STATUS_NEEDS_HELP

    primary_lead = lead_ids[0] if lead_ids else None
    log_message(
        phone=phone,
        direction="outbound",
        content=reply,
        lead_id=primary_lead,
        pipeline_status=final_status or None,
        intent=intent,
        intent_source="agent",
        sendblue_handle=(
            str(sent.get("message_handle") or sent.get("handle") or "")
            if isinstance(sent, dict)
            else None
        )
        or None,
    )

    if lead_ids and final_status and final_status != pipeline_status:
        patch_lead_pipeline(lead_ids=lead_ids, pipeline_status=final_status)
        stamp_lead_intent(lead_ids=lead_ids, intent=intent)
    if message_id:
        stamp_message_intent(
            message_id=message_id,
            intent=intent,
            intent_source="agent",
            pipeline_status=final_status or None,
        )

    sendblue.sync_lead_contact(
        phone=phone,
        pipeline=final_status,
        intent=intent,
        name=name,
    )

    _LOG.info(
        "2on1-agent: replied phone=%s intent=%s status=%s escalate=%s",
        phone,
        intent,
        final_status,
        result.get("escalate"),
    )


def run_inbound_agent_bg(
    *,
    message_id: Optional[str],
    lead_ids: tuple[str, ...],
    phone: str,
    content: str,
    name: Optional[str],
    pipeline_status: str,
) -> None:
    """BackgroundTasks entrypoint."""
    try:
        asyncio.run(
            handle_inbound_agent_async(
                message_id=message_id,
                lead_ids=lead_ids,
                phone=phone,
                content=content,
                name=name,
                pipeline_status=pipeline_status,
            )
        )
    except Exception:
        _LOG.warning("2on1-agent: background task failed phone=%s", phone, exc_info=True)
