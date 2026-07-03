"""Official Jacob & Nuno 2:1 launch FAQ for the Sendblue agent.

Keep answers short and factual — the agent weaves them into casual iMessage replies.
"""

from __future__ import annotations

from typing import TypedDict

LAUNCH_CALL_SUMMARY = "8PM EST tomorrow (Friday)"
SUPPORT_EMAIL = "support@fitfo.app"
LAUNCH_LINE_DISPLAY = "+1 (845) 866-5930"


class FaqItem(TypedDict):
    question: str
    answer: str


# Canonical Q&A the Sendblue line must be able to answer.
LAUNCH_FAQ: tuple[FaqItem, ...] = (
    {
        "question": "When is the intro / launch call?",
        "answer": f"The group intro call is {LAUNCH_CALL_SUMMARY}.",
    },
    {
        "question": "How much does 2:1 coaching cost?",
        "answer": "$100/month founding price. Cancel anytime.",
    },
    {
        "question": "What do I get with Jacob & Nuno coaching?",
        "answer": (
            "Two coaches (Jacob AND Nuno) in one shared in-app community: a custom training "
            "plan, form feedback, weekly adjustments, direct coaching support, and full FitFo Pro."
        ),
    },
    {
        "question": "Is this 1-on-1 with just one coach?",
        "answer": "No — it's 2 coaches coaching you together in one community, not solo 1-on-1.",
    },
    {
        "question": "How do I join after I pay?",
        "answer": (
            "Download the FitFo app, create an account, and enter your access code (format JN-XXXXXX). "
            "That unlocks the Jacob & Nuno community."
        ),
    },
    {
        "question": "Where is my access code?",
        "answer": (
            "On the launch checkout success page and in your confirmation email after payment. "
            "Format: JN- followed by 6 characters."
        ),
    },
    {
        "question": "I lost my access code — what do I do?",
        "answer": "Check your confirmation email or text us here — we can look it up if you've already paid.",
    },
    {
        "question": "How do I download the app?",
        "answer": "iOS: fitfo.app/app or the App Store. Android: link on the launch page after you pay.",
    },
    {
        "question": "Was I charged already / when am I charged?",
        "answer": (
            "Presale card-on-file is not a charge until you confirm on your personal launch link. "
            "You pay $100/mo only when you complete checkout on that page."
        ),
    },
    {
        "question": "What happens on the launch call?",
        "answer": (
            f"Group intro call at {LAUNCH_CALL_SUMMARY} — meet Jacob & Nuno, walk through how "
            "coaching works in the app, and ask questions live. Join details come after you're in."
        ),
    },
    {
        "question": "What do I do right now / what's my next step?",
        "answer": (
            "Open your personal launch link, confirm your name, pay $100/mo, then get your "
            "access code (JN-XXXXXX). Download FitFo, create an account, enter the code in "
            "Coaching to join Jacob & Nuno."
        ),
    },
    {
        "question": "Where do I enter my access code in the app?",
        "answer": (
            "Open FitFo → Coaching tab → enter your JN- code when prompted (or tap Join / "
            "Redeem access code). That unlocks the Jacob & Nuno community."
        ),
    },
    {
        "question": "The launch link — is that my access code?",
        "answer": (
            "The link is where you pay and get your code — not the code itself. After checkout "
            "you'll see JN-XXXXXX on the page and in your email."
        ),
    },
    {
        "question": "What should I text this number vs email support?",
        "answer": (
            f"Text {LAUNCH_LINE_DISPLAY} (or reply here) for pricing, the app, onboarding, "
            "access codes, and the launch call. Email support@fitfo.app for billing, "
            "refunds, payment errors, cancellations, or anything account-related."
        ),
    },
    {
        "question": "Billing issue, refund, or something wrong with payment?",
        "answer": f"Email {SUPPORT_EMAIL} — we respond within about an hour. Don't handle refunds over text.",
    },
    {
        "question": "I have a question you can't answer",
        "answer": (
            f"Be honest — tell them to email {SUPPORT_EMAIL} for billing/account issues, or "
            "that you'll get a human to follow up if it's something else."
        ),
    },
    {
        "question": "Who is this for?",
        "answer": (
            "Physique / hypertrophy: building muscle, cuts, bulks, recomps, weak-point work, "
            "stage or photoshoot prep."
        ),
    },
    {
        "question": "What is FitFo Pro?",
        "answer": (
            "Full app access: import workouts from TikTok/Instagram, log sets, AI coach on your "
            "session, calendar scheduling. Included with coaching."
        ),
    },
    {
        "question": "How do I reserve or sign up?",
        "answer": (
            "Use your personal launch link (we text it to you) or fitfo.app/coaching/jacob-and-nuno, "
            "then confirm your name and pay $100/mo."
        ),
    },
    {
        "question": "What if I texted the wrong number?",
        "answer": (
            "This is the FitFo Jacob & Nuno launch line. Text FITFO here anytime for setup help."
        ),
    },
)


def faq_block_for_agent() -> str:
    """Formatted FAQ block injected into the Sendblue agent system prompt."""
    parts = [
        "## Official Q&A (use these answers — do not contradict or invent)",
        f"Intro call: {LAUNCH_CALL_SUMMARY}.",
        f"Text this line ({LAUNCH_LINE_DISPLAY}) for: pricing, app help, onboarding, access codes, call time.",
        f"Email {SUPPORT_EMAIL} for: billing, refunds, payment errors, cancellations, account issues.",
        "",
    ]
    for item in LAUNCH_FAQ:
        parts.append(f"Q: {item['question']}")
        parts.append(f"A: {item['answer']}")
        parts.append("")
    return "\n".join(parts).strip()
