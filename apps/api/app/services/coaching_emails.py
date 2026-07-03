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

# FitFo wordmark (navy + orange icon) — same asset as apps/mobile/assets/Fitfo-VectorTrace-1024.png,
# served from the marketing site. Canonical www URL so email clients don't follow redirects.
_LOGO_URL = "https://www.fitfo.app/assets/Fitfo-VectorTrace-1024.png"
_LOGO_IMG = (
    f'<img src="{_LOGO_URL}" width="96" alt=" FitFo"'
    ' style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;'
    'height:auto;width:96px;" />'
)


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
        <tr><td style="padding:24px 32px 0 32px;">
          <p style="margin:0 0 8px 0;font-size:13px;color:#6b7280;">Your access code</p>
          <div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:28px;
                      font-weight:700;letter-spacing:4px;color:#111827;background:#f3f4f6;
                      border-radius:12px;padding:16px;text-align:center;">{code}</div>
          <p style="margin:10px 0 0 0;font-size:13px;color:#6b7280;">
            Enter this code in the FitFo app to unlock your coaching.
          </p>
        </td></tr>"""

    cta_block = ""
    if claim_url:
        url = _html.escape(claim_url, quote=True)
        cta_block = f"""
        <tr><td style="padding:24px 32px 0 32px;">
          <a href="{url}" style="display:inline-block;background:#ff5a14;color:#000;
             text-decoration:none;font-weight:700;font-size:14px;padding:13px 22px;
             border-radius:999px;">Open my coaching</a>
        </td></tr>"""

    return f"""<!doctype html>
<html><body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td align="center" style="padding:28px 32px 0 32px;">
          {_LOGO_IMG}
        </td></tr>
        <tr><td style="padding:14px 32px 0 32px;">
          <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:1.5px;
                    text-transform:uppercase;color:#ff5a14;">Payment confirmed</p>
          <h1 style="margin:8px 0 0 0;font-size:22px;line-height:1.3;color:#111827;">
            You're in with {coach}
          </h1>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            Your payment went through. Here's your receipt and how to get started.
          </p>
        </td></tr>

        <tr><td style="padding:24px 32px 0 32px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                 style="border:1px solid #e5e7eb;border-radius:12px;">
            <tr><td style="padding:14px 16px;font-size:14px;color:#6b7280;">Coach</td>
                <td style="padding:14px 16px;font-size:14px;color:#111827;text-align:right;font-weight:600;">{coach}</td></tr>
            <tr><td style="padding:14px 16px;font-size:14px;color:#6b7280;border-top:1px solid #f3f4f6;">Plan</td>
                <td style="padding:14px 16px;font-size:14px;color:#111827;text-align:right;font-weight:600;border-top:1px solid #f3f4f6;">{offer}</td></tr>
            <tr><td style="padding:14px 16px;font-size:14px;color:#6b7280;border-top:1px solid #f3f4f6;">Amount</td>
                <td style="padding:14px 16px;font-size:14px;color:#111827;text-align:right;font-weight:600;border-top:1px solid #f3f4f6;">{amount} <span style="color:#9ca3af;font-weight:400;">({cadence})</span></td></tr>
          </table>
        </td></tr>
        {code_block}
        {cta_block}

        <tr><td style="padding:28px 32px 12px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280;">
            <strong style="color:#374151;">Need to cancel?</strong> Email
            <a href="mailto:support@fitfo.app" style="color:#ff5a14;text-decoration:none;font-weight:600;">support@fitfo.app</a>
            and we'll take care of it for you.
          </p>
        </td></tr>
        <tr><td style="padding:0 32px 32px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
            Questions about your coaching? Just reply to this email and it'll reach {coach}.
            This receipt was sent by FitFo on behalf of your coach.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""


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

    html = f"""<!doctype html>
<html><body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td align="center" style="padding:28px 32px 0 32px;">
          {_LOGO_IMG}
        </td></tr>
        <tr><td style="padding:14px 32px 0 32px;">
          <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:1.5px;
                    text-transform:uppercase;color:#ff5a14;">Spot reserved</p>
          <h1 style="margin:8px 0 0 0;font-size:22px;line-height:1.3;color:#111827;">
            You're on the list.
          </h1>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            Your spot in {coach_esc}'s coaching group is reserved. Next steps coming
            soon — your FitFo account and onboarding instructions will be sent before
            launch.
          </p>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            You won't be charged today. We'll bill <strong>{amount}</strong>
            {charge_line}, and your coaching unlocks the moment that payment goes
            through. No action needed.
          </p>
          <p style="margin:12px 0 0 0;font-size:14px;line-height:1.6;color:#6b7280;">
            Need to cancel? You can cancel anytime before launch by emailing
            <a href="mailto:support@fitfo.app" style="color:#ff5a14;text-decoration:none;">support@fitfo.app</a>.
          </p>
        </td></tr>
        <tr><td style="padding:28px 32px 12px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280;">
            <strong style="color:#374151;">Need to cancel before launch?</strong> Email
            <a href="mailto:support@fitfo.app" style="color:#ff5a14;text-decoration:none;font-weight:600;">support@fitfo.app</a>
            and we'll cancel your reservation — no charge.
          </p>
        </td></tr>
        <tr><td style="padding:0 32px 32px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
            Questions? Just reply to this email and it'll reach {coach_esc}.
            Sent by FitFo on behalf of your coach.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""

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
        <tr><td style="padding:24px 32px 0 32px;">
          <p style="margin:0 0 8px 0;font-size:13px;color:#6b7280;">Your access code</p>
          <div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:28px;
                      font-weight:700;letter-spacing:4px;color:#111827;background:#f3f4f6;
                      border-radius:12px;padding:16px;text-align:center;">{code}</div>
        </td></tr>"""

    html = f"""<!doctype html>
<html><body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td align="center" style="padding:28px 32px 0 32px;">
          {_LOGO_IMG}
        </td></tr>
        <tr><td style="padding:14px 32px 0 32px;">
          <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:1.5px;
                    text-transform:uppercase;color:#ff5a14;">Payment confirmed</p>
          <h1 style="margin:8px 0 0 0;font-size:22px;line-height:1.3;color:#111827;">
            You're in with Jacob &amp; Nuno
          </h1>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            {greeting} your spot is locked in. Here's your access code and how to
            get started.
          </p>
        </td></tr>
        {code_block}
        <tr><td style="padding:24px 32px 0 32px;">
          <p style="margin:0 0 10px 0;font-size:13px;font-weight:700;letter-spacing:0.5px;
                    text-transform:uppercase;color:#6b7280;">Next steps</p>
          <ol style="margin:0;padding-left:20px;font-size:15px;line-height:1.7;color:#374151;">
            <li>Download the <strong>FitFo</strong> app from the App Store.</li>
            <li>Make an account.</li>
            <li>Enter your access code to join the Jacob &amp; Nuno community.</li>
          </ol>
        </td></tr>
        <tr><td style="padding:24px 32px 0 32px;">
          <a href="https://www.fitfo.app/app" style="display:inline-block;background:#ff5a14;color:#000;
             text-decoration:none;font-weight:700;font-size:14px;padding:13px 22px;
             border-radius:999px;">Get the FitFo app</a>
        </td></tr>
        <tr><td style="padding:28px 32px 12px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280;">
            <strong style="color:#374151;">Something off with your payment?</strong>
            If we made a mistake — like you put a card down and got charged by
            error — email
            <a href="mailto:support@fitfo.app" style="color:#ff5a14;text-decoration:none;font-weight:600;">support@fitfo.app</a>
            and we'll fix it. We respond within the hour.
          </p>
        </td></tr>
        <tr><td style="padding:0 32px 32px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
            Sent by FitFo · 2:1 Coaching with Jacob &amp; Nuno
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""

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

    html = f"""<!doctype html>
<html><body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td align="center" style="padding:28px 32px 0 32px;">
          {_LOGO_IMG}
        </td></tr>
        <tr><td style="padding:14px 32px 0 32px;">
          <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:1.5px;
                    text-transform:uppercase;color:#ff5a14;">Application received</p>
          <h1 style="margin:8px 0 0 0;font-size:22px;line-height:1.3;color:#111827;">
            You're on the list.
          </h1>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            {greeting} your application for 2:1 Coaching with Jacob &amp; Nuno is in.
            We saved your card on file — <strong>you won't be charged today</strong>.
          </p>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            We'll email you when a spot opens. If you're approved,
            your card will be charged <strong>$100/mo starting July 1</strong> —
            nothing is charged before then.
          </p>
          <p style="margin:12px 0 0 0;font-size:14px;line-height:1.6;color:#6b7280;">
            Questions or need to cancel? Email
            <a href="mailto:support@fitfo.app" style="color:#ff5a14;text-decoration:none;">support@fitfo.app</a>.
          </p>
        </td></tr>
        <tr><td style="padding:28px 32px 32px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
            Sent by FitFo · 2:1 Coaching with Jacob &amp; Nuno
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""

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

    html = f"""<!doctype html>
<html><body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td align="center" style="padding:28px 32px 0 32px;">
          {_LOGO_IMG}
        </td></tr>
        <tr><td style="padding:14px 32px 0 32px;">
          <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:1.5px;
                    text-transform:uppercase;color:#ff5a14;">2:1 Coaching</p>
          <h1 style="margin:8px 0 0 0;font-size:22px;line-height:1.3;color:#111827;">
            It&apos;s started — join now
          </h1>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            {greeting}
          </p>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            {safe_body}
          </p>
        </td></tr>
        <tr><td style="padding:28px 32px 32px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
            Sent by FitFo · 2:1 Coaching with Jacob &amp; Nuno
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""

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

    html = f"""<!doctype html>
<html><body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td align="center" style="padding:28px 32px 0 32px;">
          {_LOGO_IMG}
        </td></tr>
        <tr><td style="padding:14px 32px 0 32px;">
          <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:1.5px;
                    text-transform:uppercase;color:#ff5a14;">FitFo Coaching</p>
          <h1 style="margin:8px 0 0 0;font-size:22px;line-height:1.3;color:#111827;">
            It&apos;s started — join now
          </h1>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            {greeting}
          </p>
          <p style="margin:12px 0 0 0;font-size:15px;line-height:1.6;color:#4b5563;">
            {safe_body}
          </p>
        </td></tr>
        <tr><td style="padding:28px 32px 32px 32px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
            Sent by FitFo · {coach}
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""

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
