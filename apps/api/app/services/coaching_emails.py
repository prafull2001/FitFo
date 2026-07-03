"""Client-facing transactional coaching emails.

Currently: the payment-confirmation receipt sent to a client right after they
complete checkout for a coach. Best-effort — the Stripe webhook that triggers it
must never fail on a mail error, so :func:`send_payment_confirmation` swallows
all exceptions and logs.
"""

from __future__ import annotations

import html as _html
import logging
from typing import Any, Mapping, Optional

from app.services import email_send, stripe_billing
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

# FitFo brand tokens — dark theme (matches fitfo.app + mobile app).
_BRAND_BG = "#0a0a0a"
_BRAND_CARD = "#151517"
_BRAND_CARD_BORDER = "#2d2824"
_BRAND_ORANGE = "#ff5a14"
_BRAND_ORANGE_BRIGHT = "#ff6a2c"
_BRAND_TEXT = "#fff8f5"
_BRAND_TEXT_SECONDARY = "#c4b8b2"
_BRAND_TEXT_MUTED = "#8a8078"
_BRAND_CTA_TEXT = "#1a0a02"
_BRAND_SITE = "https://www.fitfo.app"
_BRAND_APP_URL = "https://www.fitfo.app/app"

# FitFo wordmark (navy + orange icon) — same asset as apps/mobile/assets/Fitfo-VectorTrace-1024.png,
# served from the marketing site. Canonical www URL so email clients don't follow redirects.
_LOGO_URL = "https://www.fitfo.app/assets/Fitfo-VectorTrace-1024.png"
_LOGO_IMG = (
    f'<img src="{_LOGO_URL}" width="88" alt="FitFo"'
    ' style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;'
    'height:auto;width:88px;" />'
)


def _fitfo_cta(href: str, label: str) -> str:
    url = _html.escape(href, quote=True)
    text = _html.escape(label)
    return f"""
        <tr><td style="padding:24px 32px 0 32px;">
          <a href="{url}" style="display:inline-block;background:{_BRAND_ORANGE};color:{_BRAND_CTA_TEXT};
             text-decoration:none;font-weight:800;font-size:15px;padding:14px 28px;
             border-radius:999px;letter-spacing:-0.2px;">{text}</a>
        </td></tr>"""


def _fitfo_body_paragraph(text: str) -> str:
    return (
        f'<p style="margin:14px 0 0 0;font-size:15px;line-height:1.65;color:{_BRAND_TEXT_SECONDARY};">'
        f"{text}</p>"
    )


def _fitfo_body_html(html_fragment: str) -> str:
    return (
        f'<div style="margin:14px 0 0 0;font-size:15px;line-height:1.65;color:{_BRAND_TEXT_SECONDARY};">'
        f"{html_fragment}</div>"
    )


def _fitfo_footer(footer_text: str) -> str:
    safe = _html.escape(footer_text)
    return f"""
        <tr><td style="padding:28px 32px 28px 32px;border-top:1px solid {_BRAND_CARD_BORDER};">
          <p style="margin:0 0 6px 0;font-size:12px;font-weight:800;letter-spacing:0.2em;color:{_BRAND_ORANGE_BRIGHT};">
            FITFO
          </p>
          <p style="margin:0;font-size:12px;line-height:1.6;color:{_BRAND_TEXT_MUTED};">{safe}</p>
        </td></tr>"""


def _fitfo_email_shell(
    *,
    eyebrow: str,
    title: str,
    body_html: str = "",
    cta_href: Optional[str] = None,
    cta_label: Optional[str] = None,
    footer: str = "Train smarter. Built for athletes.",
) -> str:
    eyebrow_esc = _html.escape(eyebrow)
    title_esc = _html.escape(title)
    cta_block = _fitfo_cta(cta_href, cta_label) if cta_href and cta_label else ""

    return f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <meta name="color-scheme" content="dark"/>
  <meta name="supported-color-schemes" content="dark"/>
</head>
<body style="margin:0;padding:0;background:{_BRAND_BG};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{_BRAND_BG};padding:40px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:520px;background:{_BRAND_CARD};border-radius:20px;overflow:hidden;border:1px solid {_BRAND_CARD_BORDER};">
        <tr><td style="height:4px;background:linear-gradient(90deg,{_BRAND_ORANGE},{_BRAND_ORANGE_BRIGHT});font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td align="center" style="padding:32px 32px 0 32px;">
          {_LOGO_IMG}
        </td></tr>
        <tr><td style="padding:20px 32px 0 32px;">
          <p style="margin:0;font-size:11px;font-weight:700;letter-spacing:0.18em;
                    text-transform:uppercase;color:{_BRAND_ORANGE_BRIGHT};">{eyebrow_esc}</p>
          <h1 style="margin:10px 0 0 0;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.03em;color:{_BRAND_TEXT};">
            {title_esc}
          </h1>
          {body_html}
        </td></tr>
        {cta_block}
        {_fitfo_footer(footer)}
      </table>
    </td></tr>
  </table>
</body></html>"""


def _extract_first_url(text: str) -> Optional[str]:
    import re

    match = re.search(r"https?://[^\s<]+", text or "")
    return match.group(0).rstrip(".,)") if match else None


def _money(cents: int, currency: str) -> str:
    amount = (cents or 0) / 100
    cur = (currency or "usd").upper()
    return f"${amount:,.2f}" if cur == "USD" else f"{amount:,.2f} {cur}"


def _coach_row(coach_id: str) -> Mapping[str, Any]:
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, name, brand_name, handle, from_email")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
        )
        return rows[0] if rows else {}
    except Exception:  # noqa: BLE001 - enrichment is best-effort
        return {}


def _offer_name(offer_id: Optional[str]) -> Optional[str]:
    if not offer_id:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_offers")
            .select("name")
            .eq("id", offer_id)
            .limit(1)
            .execute()
            .data
        )
        return (rows[0].get("name") if rows else None) or None
    except Exception:  # noqa: BLE001
        return None


def _build_html(
    *,
    coach_label: str,
    offer_label: str,
    amount_label: str,
    is_subscription: bool,
    claim_code: Optional[str],
    claim_url: Optional[str],
) -> str:
    coach = _html.escape(coach_label)
    offer = _html.escape(offer_label)
    amount = _html.escape(amount_label)
    cadence = "per month" if is_subscription else "one-time"

    code_block = ""
    if claim_code:
        code = _html.escape(claim_code)
        code_block = f"""
        <div style="margin-top:20px;">
          <p style="margin:0 0 8px 0;font-size:13px;color:{_BRAND_TEXT_MUTED};">Your access code</p>
          <div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:28px;
                      font-weight:700;letter-spacing:4px;color:{_BRAND_TEXT};background:{_BRAND_BG};
                      border:1px solid {_BRAND_CARD_BORDER};border-radius:12px;padding:16px;text-align:center;">{code}</div>
          <p style="margin:10px 0 0 0;font-size:13px;color:{_BRAND_TEXT_MUTED};">
            Enter this code in the FitFo app to unlock your coaching.
          </p>
        </div>"""

    receipt_block = f"""
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
               style="margin-top:20px;border:1px solid {_BRAND_CARD_BORDER};border-radius:12px;overflow:hidden;">
          <tr><td style="padding:14px 16px;font-size:14px;color:{_BRAND_TEXT_MUTED};">Coach</td>
              <td style="padding:14px 16px;font-size:14px;color:{_BRAND_TEXT};text-align:right;font-weight:600;">{coach}</td></tr>
          <tr><td style="padding:14px 16px;font-size:14px;color:{_BRAND_TEXT_MUTED};border-top:1px solid {_BRAND_CARD_BORDER};">Plan</td>
              <td style="padding:14px 16px;font-size:14px;color:{_BRAND_TEXT};text-align:right;font-weight:600;border-top:1px solid {_BRAND_CARD_BORDER};">{offer}</td></tr>
          <tr><td style="padding:14px 16px;font-size:14px;color:{_BRAND_TEXT_MUTED};border-top:1px solid {_BRAND_CARD_BORDER};">Amount</td>
              <td style="padding:14px 16px;font-size:14px;color:{_BRAND_TEXT};text-align:right;font-weight:600;border-top:1px solid {_BRAND_CARD_BORDER};">{amount} <span style="color:{_BRAND_TEXT_MUTED};font-weight:400;">({cadence})</span></td></tr>
        </table>"""

    body_html = (
        _fitfo_body_paragraph("Your payment went through. Here's your receipt and how to get started.")
        + receipt_block
        + code_block
        + _fitfo_body_html(
            f'<strong style="color:{_BRAND_TEXT};">Need to cancel?</strong> Email '
            f'<a href="mailto:support@fitfo.app" style="color:{_BRAND_ORANGE_BRIGHT};text-decoration:none;font-weight:600;">support@fitfo.app</a> '
            "and we'll take care of it for you."
        )
        + _fitfo_body_paragraph(
            f"Questions about your coaching? Just reply to this email and it'll reach {coach}. "
            "This receipt was sent by FitFo on behalf of your coach."
        )
    )

    return _fitfo_email_shell(
        eyebrow="Payment confirmed",
        title=f"You're in with {coach_label}",
        body_html=body_html,
        cta_href=claim_url,
        cta_label="Open my coaching" if claim_url else None,
        footer=f"FitFo · Coaching with {coach_label}",
    )


def send_payment_confirmation(
    *,
    buyer_email: Optional[str],
    coach_id: str,
    offer_id: Optional[str],
    amount_cents: int,
    currency: str,
    claim_code: Optional[str],
    is_subscription: bool,
    session_id: Optional[str] = None,
) -> bool:
    """Email a client their payment receipt + access code. Never raises.

    Returns True only when the email was actually handed off to Resend, so the
    caller can record it as sent and avoid both re-sending and silent drops.
    """
    if not buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("payment confirmation skipped: RESEND_API_KEY not configured")
        return False

    coach = _coach_row(coach_id)
    coach_label = coach.get("brand_name") or coach.get("name") or "your coach"
    offer_label = _offer_name(offer_id) or "Coaching"
    handle = coach.get("handle")

    claim_url: Optional[str] = None
    try:
        base = stripe_billing.public_web_url()
        if handle and session_id:
            claim_url = f"{base}/{handle}/success?session_id={session_id}"
        elif handle:
            claim_url = f"{base}/{handle}"
    except Exception:  # noqa: BLE001
        claim_url = None

    html = _build_html(
        coach_label=coach_label,
        offer_label=offer_label,
        amount_label=_money(amount_cents, currency),
        is_subscription=is_subscription,
        claim_code=claim_code,
        claim_url=claim_url,
    )

    try:
        email_send.send_email(
            to=buyer_email,
            subject=f"Payment confirmed — {coach_label}",
            html=html,
            from_email=(coach.get("from_email") or None),
        )
        _LOG.info("payment confirmation sent to %s (coach=%s)", buyer_email, coach_id)
        return True
    except Exception as exc:  # noqa: BLE001 - never fail the webhook on mail
        _LOG.warning("payment confirmation email failed (%s): %s", buyer_email, exc)
        return False


def _format_launch_date(launch_at: Optional[str]) -> Optional[str]:
    """'2026-07-01T00:00:00+00:00' -> 'July 1, 2026'. None if unparseable."""
    if not launch_at:
        return None
    from datetime import datetime

    try:
        dt = datetime.fromisoformat(str(launch_at).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt.strftime("%B %-d, %Y")


def send_reservation_confirmation(
    *,
    buyer_email: Optional[str],
    coach_id: str,
    amount_cents: int,
    currency: str,
    launch_at: Optional[str],
) -> None:
    """Email a presale reservation confirmation: card saved, charged at launch.

    No access code yet — that goes out with the receipt once the launch-day charge
    clears. Best-effort; never raises (the webhook must not fail on a mail error).
    """
    if not buyer_email:
        return
    if not email_send.email_configured():
        _LOG.info("reservation confirmation skipped: RESEND_API_KEY not configured")
        return

    coach = _coach_row(coach_id)
    coach_label = coach.get("brand_name") or coach.get("name") or "your coach"
    amount = _html.escape(_money(amount_cents, currency))
    coach_esc = _html.escape(coach_label)
    when = _format_launch_date(launch_at)
    charge_line = (
        f"on <strong>{_html.escape(when)}</strong>" if when else "when coaching opens"
    )

    html = _fitfo_email_shell(
        eyebrow="Spot reserved",
        title="You're on the list.",
        body_html=(
            _fitfo_body_paragraph(
                f"Your spot in {coach_esc}'s coaching group is reserved. Next steps coming "
                "soon — your FitFo account and onboarding instructions will be sent before launch."
            )
            + _fitfo_body_html(
                f"You won't be charged today. We'll bill <strong style=\"color:{_BRAND_TEXT};\">{amount}</strong> "
                f"{charge_line}, and your coaching unlocks the moment that payment goes through. No action needed."
            )
            + _fitfo_body_html(
                "Need to cancel? You can cancel anytime before launch by emailing "
                f'<a href="mailto:support@fitfo.app" style="color:{_BRAND_ORANGE_BRIGHT};text-decoration:none;">support@fitfo.app</a>.'
            )
        ),
        footer=f"FitFo · Coaching with {coach_label}",
    )

    try:
        email_send.send_email(
            to=buyer_email,
            subject=f"You're on the list — your spot with {coach_label} is reserved",
            html=html,
            from_email=(coach.get("from_email") or None),
        )
        _LOG.info("reservation confirmation sent to %s (coach=%s)", buyer_email, coach_id)
    except Exception as exc:  # noqa: BLE001 - never fail the webhook on mail
        _LOG.warning("reservation confirmation email failed (%s): %s", buyer_email, exc)


def send_2on1_launch_welcome(
    *,
    buyer_email: Optional[str],
    access_code: Optional[str],
    name: Optional[str] = None,
) -> bool:
    """Payment-confirmation email for the 2:1 launch — receipt + access code.

    Sent right after the $100/mo launch charge clears. Tells the buyer to get the
    FitFo app, make an account, and enter their access code to join the Jacob &
    Nuno community. Returns True only when Resend accepted it. Never raises.
    """
    if not buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("2on1 launch welcome skipped: RESEND_API_KEY not configured")
        return False

    first = (name or "").strip().split(" ")[0] if name else ""
    greeting = f"Hey {_html.escape(first)}," if first else "Hey,"
    code = _html.escape((access_code or "").strip())

    code_block = ""
    if code:
        code_block = f"""
        <div style="margin-top:20px;">
          <p style="margin:0 0 8px 0;font-size:13px;color:{_BRAND_TEXT_MUTED};">Your access code</p>
          <div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:28px;
                      font-weight:700;letter-spacing:4px;color:{_BRAND_TEXT};background:{_BRAND_BG};
                      border:1px solid {_BRAND_CARD_BORDER};border-radius:12px;padding:16px;text-align:center;">{code}</div>
        </div>"""

    steps_block = f"""
        <div style="margin-top:20px;">
          <p style="margin:0 0 10px 0;font-size:12px;font-weight:700;letter-spacing:0.12em;
                    text-transform:uppercase;color:{_BRAND_ORANGE_BRIGHT};">Next steps</p>
          <ol style="margin:0;padding-left:20px;font-size:15px;line-height:1.7;color:{_BRAND_TEXT_SECONDARY};">
            <li>Download the <strong style="color:{_BRAND_TEXT};">FitFo</strong> app from the App Store.</li>
            <li>Make an account.</li>
            <li>Enter your access code to join the Jacob &amp; Nuno community.</li>
          </ol>
        </div>"""

    html = _fitfo_email_shell(
        eyebrow="Payment confirmed",
        title="You're in with Jacob & Nuno",
        body_html=(
            _fitfo_body_paragraph(
                f"{greeting} your spot is locked in. Here's your access code and how to get started."
            )
            + code_block
            + steps_block
            + _fitfo_body_html(
                f'<strong style="color:{_BRAND_TEXT};">Something off with your payment?</strong> '
                "If we made a mistake — like you put a card down and got charged by error — email "
                f'<a href="mailto:support@fitfo.app" style="color:{_BRAND_ORANGE_BRIGHT};text-decoration:none;font-weight:600;">support@fitfo.app</a> '
                "and we'll fix it. We respond within the hour."
            )
        ),
        cta_href=_BRAND_APP_URL,
        cta_label="Get the FitFo app",
        footer="FitFo · 2:1 Coaching with Jacob & Nuno",
    )

    try:
        email_send.send_email(
            to=buyer_email,
            subject="Payment confirmed — your Jacob & Nuno access code",
            html=html,
        )
        _LOG.info("2on1 launch welcome sent to %s", buyer_email)
        return True
    except Exception as exc:  # noqa: BLE001 - never fail the webhook on mail
        _LOG.warning("2on1 launch welcome email failed (%s): %s", buyer_email, exc)
        return False


def send_2on1_presale_confirmation(
    *,
    buyer_email: Optional[str],
    name: Optional[str] = None,
) -> bool:
    """Email confirmation for 2:1 presale signup — card saved, $0 charged today.

    Returns True only when Resend accepted the message. Best-effort; never raises.
    """
    if not buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("2on1 confirmation skipped: RESEND_API_KEY not configured")
        return False

    first = (name or "").strip().split(" ")[0] if name else ""
    greeting = f"Hey {_html.escape(first)}," if first else "Hey,"

    html = _fitfo_email_shell(
        eyebrow="Application received",
        title="You're on the list.",
        body_html=(
            _fitfo_body_paragraph(
                f"{greeting} your application for 2:1 Coaching with Jacob &amp; Nuno is in. "
                "We saved your card on file — "
                f'<strong style="color:{_BRAND_TEXT};">you won\'t be charged today</strong>.'
            )
            + _fitfo_body_paragraph(
                "We'll email you when a spot opens. If you're approved, "
                f'your card will be charged <strong style="color:{_BRAND_TEXT};">$100/mo starting July 1</strong> — '
                "nothing is charged before then."
            )
            + _fitfo_body_html(
                "Questions or need to cancel? Email "
                f'<a href="mailto:support@fitfo.app" style="color:{_BRAND_ORANGE_BRIGHT};text-decoration:none;">support@fitfo.app</a>.'
            )
        ),
        footer="FitFo · 2:1 Coaching with Jacob & Nuno",
    )

    try:
        email_send.send_email(
            to=buyer_email,
            subject="You're on the list — 2:1 Coaching with Jacob & Nuno",
            html=html,
        )
        _LOG.info("2on1 presale confirmation sent to %s", buyer_email)
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("2on1 presale confirmation email failed (%s): %s", buyer_email, exc)
        return False


def send_2on1_presale_launch_blast(
    *,
    buyer_email: str,
    body_text: str,
    name: Optional[str] = None,
) -> bool:
    """Admin launch announcement email — mirrors the SMS blast copy via Resend."""
    if not buyer_email or "@" not in buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("2on1 email blast skipped: RESEND_API_KEY not configured")
        return False

    first = (name or "").strip().split(" ")[0] if name else ""
    greeting = f"Hey {_html.escape(first)}," if first else "Hey,"
    safe_body = _html.escape(body_text.strip()).replace("\n", "<br/>")
    cta_url = _extract_first_url(body_text) or _BRAND_APP_URL

    html = _fitfo_email_shell(
        eyebrow="2:1 Coaching",
        title="It's started — join now",
        body_html=(
            _fitfo_body_paragraph(greeting)
            + _fitfo_body_html(safe_body)
        ),
        cta_href=cta_url,
        cta_label="Join now",
        footer="FitFo · 2:1 Coaching with Jacob & Nuno",
    )

    try:
        email_send.send_email(
            to=buyer_email.strip().lower(),
            subject="It's started — join now on FitFo",
            html=html,
            text=body_text.strip(),
        )
        _LOG.info("2on1 presale launch email sent to %s", buyer_email)
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("2on1 presale launch email failed (%s): %s", buyer_email, exc)
        return False


def send_coach_presale_launch_blast(
    *,
    buyer_email: str,
    body_text: str,
    coach_label: str,
    name: Optional[str] = None,
) -> bool:
    """Admin launch announcement email for a per-coach presale waitlist."""
    if not buyer_email or "@" not in buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("coach presale email blast skipped: RESEND_API_KEY not configured")
        return False

    coach = _html.escape((coach_label or "Your coach").strip() or "Your coach")
    first = (name or "").strip().split(" ")[0] if name else ""
    greeting = f"Hey {_html.escape(first)}," if first else "Hey,"
    safe_body = _html.escape(body_text.strip()).replace("\n", "<br/>")
    cta_url = _extract_first_url(body_text) or _BRAND_SITE

    html = _fitfo_email_shell(
        eyebrow="FitFo Coaching",
        title="It's started — join now",
        body_html=(
            _fitfo_body_paragraph(greeting)
            + _fitfo_body_html(safe_body)
        ),
        cta_href=cta_url,
        cta_label="Join now",
        footer=f"FitFo · Coaching with {coach}",
    )

    try:
        email_send.send_email(
            to=buyer_email.strip().lower(),
            subject=f"{coach} coaching is live on FitFo",
            html=html,
            text=body_text.strip(),
        )
        _LOG.info("coach presale launch email sent to %s", buyer_email)
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("coach presale launch email failed (%s): %s", buyer_email, exc)
        return False
