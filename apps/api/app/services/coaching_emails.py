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
from urllib.parse import quote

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
_JACOB_NUNO_LAUNCH_URL = "https://www.fitfo.app/coaching/jacob-and-nuno"
_JACOB_NUNO_LAUNCH_SUBJECT = "Jacob and Nuno's 2:1 Coaching is live"

# FitFo wordmark (navy + orange icon) — same asset as apps/mobile/assets/Fitfo-VectorTrace-1024.png,
# served from the marketing site. Canonical www URL so email clients don't follow redirects.
_LOGO_URL = "https://www.fitfo.app/assets/Fitfo-VectorTrace-1024.png"
_LOGO_IMG = (
    f'<img src="{_LOGO_URL}" width="72" alt="FitFo"'
    ' style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;'
    'height:auto;width:72px;" />'
)
_JACOB_PHOTO_URL = f"{_BRAND_SITE}/assets/team/jacob1.jpeg"
_NUNO_PHOTO_URL = f"{_BRAND_SITE}/assets/team/nuno1.jpeg"
_EMAIL_PAD_X = 40
_EMAIL_SECTION = 28
_EMAIL_BLOCK = 18


def _email_spacer(px: int) -> str:
    return (
        f'<tr><td style="height:{px}px;line-height:{px}px;font-size:0;'
        f'padding:0;margin:0;">&nbsp;</td></tr>'
    )


def _email_img(
    src: str,
    *,
    alt: str,
    width: int,
    href: Optional[str] = None,
    radius: int = 0,
) -> str:
    safe_src = _html.escape(src, quote=True)
    safe_alt = _html.escape(alt)
    img = (
        f'<img src="{safe_src}" width="{width}" alt="{safe_alt}"'
        f' style="display:block;border:0;outline:none;text-decoration:none;'
        f'height:auto;width:{width}px;max-width:100%;border-radius:{radius}px;" />'
    )
    if href:
        safe_href = _html.escape(href, quote=True)
        return (
            f'<a href="{safe_href}" style="display:block;text-decoration:none;border:0;">'
            f"{img}</a>"
        )
    return img


def _email_cover_card(
    src: str,
    *,
    alt: str,
    width: int,
    height: int,
    object_position: str = "center center",
    radius: int = 18,
) -> str:
    """Fixed-size cover image card (equal dimensions for side-by-side coach photos)."""
    safe_src = _html.escape(src, quote=True)
    safe_alt = _html.escape(alt)
    safe_pos = _html.escape(object_position)
    return f"""
      <table role="presentation" width="{width}" cellpadding="0" cellspacing="0"
             style="width:{width}px;max-width:100%;border-collapse:collapse;">
        <tr>
          <td width="{width}" height="{height}"
              style="width:{width}px;height:{height}px;max-width:100%;
                     border-radius:{radius}px;overflow:hidden;padding:0;
                     line-height:0;font-size:0;background:{_BRAND_CARD_BORDER};">
            <img src="{safe_src}" width="{width}" height="{height}" alt="{safe_alt}"
                 style="display:block;width:{width}px;height:{height}px;min-width:{width}px;
                        min-height:{height}px;border:0;outline:none;text-decoration:none;
                        object-fit:cover;object-position:{safe_pos};" />
          </td>
        </tr>
      </table>"""


def _email_avatar(
    src: str,
    *,
    alt: str,
    size: int = 48,
    object_position: str = "center center",
) -> str:
    """Fixed-size circular avatar for email clients (avoids oval/distorted crops)."""
    safe_src = _html.escape(src, quote=True)
    safe_alt = _html.escape(alt)
    safe_pos = _html.escape(object_position)
    radius = size // 2
    return f"""
      <table role="presentation" cellpadding="0" cellspacing="0"
             style="display:inline-block;border-collapse:collapse;">
        <tr>
          <td width="{size}" height="{size}"
              style="width:{size}px;height:{size}px;border-radius:{radius}px;overflow:hidden;
                     background:{_BRAND_CARD_BORDER};padding:0;line-height:0;font-size:0;
                     border:2px solid {_BRAND_CARD};">
            <img src="{safe_src}" width="{size}" height="{size}" alt="{safe_alt}"
                 style="display:block;width:{size}px;height:{size}px;min-width:{size}px;
                        min-height:{size}px;border:0;outline:none;text-decoration:none;
                        object-fit:cover;object-position:{safe_pos};" />
          </td>
        </tr>
      </table>"""


def _email_avatar_group(
    left_src: str,
    left_alt: str,
    right_src: str,
    right_alt: str,
    *,
    size: int = 48,
    left_object_position: str = "center 12%",
    right_object_position: str = "center 20%",
) -> str:
    """Overlapping coach avatars for signature rows."""
    safe_left = _html.escape(left_src, quote=True)
    safe_right = _html.escape(right_src, quote=True)
    safe_left_alt = _html.escape(left_alt)
    safe_right_alt = _html.escape(right_alt)
    safe_left_pos = _html.escape(left_object_position)
    safe_right_pos = _html.escape(right_object_position)
    radius = size // 2
    overlap = max(14, size // 3)
    ring = f"2px solid {_BRAND_CARD}"
    img_style = (
        f"display:inline-block;width:{size}px;height:{size}px;min-width:{size}px;"
        f"min-height:{size}px;border-radius:{radius}px;border:{ring};"
        f"object-fit:cover;vertical-align:middle;"
    )
    group_width = size * 2 - overlap
    return f"""
      <table role="presentation" cellpadding="0" cellspacing="0"
             width="{group_width}" style="width:{group_width}px;border-collapse:collapse;">
        <tr>
          <td width="{group_width}" valign="middle"
              style="width:{group_width}px;padding:0;line-height:0;font-size:0;white-space:nowrap;">
            <img src="{safe_left}" width="{size}" height="{size}" alt="{safe_left_alt}"
                 style="{img_style}object-position:{safe_left_pos};" />
            <img src="{safe_right}" width="{size}" height="{size}" alt="{safe_right_alt}"
                 style="{img_style}object-position:{safe_right_pos};margin-left:-{overlap}px;" />
          </td>
        </tr>
      </table>"""


def _fitfo_cta(href: str, label: str) -> str:
    """Full-width CTA button (table-safe; nest only inside a cell, never as a sibling <tr>)."""
    url = _html.escape(href, quote=True)
    text = _html.escape(label)
    # Bulletproof button: bgcolor + full-width <a> so Gmail/Outlook don't shrink to content.
    return f"""
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
               style="width:100%;border-collapse:collapse;">
          <tr>
            <td align="center" bgcolor="{_BRAND_ORANGE}"
                style="background:{_BRAND_ORANGE};border-radius:14px;padding:0;">
              <a href="{url}"
                 style="display:block;width:100%;box-sizing:border-box;text-align:center;
                        background:{_BRAND_ORANGE};color:{_BRAND_CTA_TEXT};text-decoration:none;
                        font-weight:800;font-size:17px;line-height:1.25;padding:18px 28px;
                        border-radius:14px;letter-spacing:-0.2px;">{text}</a>
            </td>
          </tr>
        </table>"""


def _fitfo_body_paragraph(text: str) -> str:
    return (
        f'<p style="margin:16px 0 0 0;font-size:15px;line-height:1.65;color:{_BRAND_TEXT_SECONDARY};">'
        f"{text}</p>"
    )


def _fitfo_body_html(html_fragment: str) -> str:
    return (
        f'<p style="margin:16px 0 0 0;font-size:15px;line-height:1.65;color:{_BRAND_TEXT_SECONDARY};">'
        f"{html_fragment}</p>"
    )


def _fitfo_code_card(code: str, *, label: str = "Your access code") -> str:
    safe_code = _html.escape(code)
    safe_label = _html.escape(label)
    return f"""
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
               style="margin:24px 0 0 0;border-collapse:collapse;">
          <tr>
            <td style="padding:18px 20px;border-radius:14px;background:rgba(255,90,20,0.10);
                       border:1px solid rgba(255,90,20,0.28);">
              <p style="margin:0 0 8px 0;font-size:11px;font-weight:800;letter-spacing:0.14em;
                        text-transform:uppercase;color:{_BRAND_ORANGE_BRIGHT};">{safe_label}</p>
              <p style="margin:0;font-family:SFMono-Regular,Menlo,Consolas,monospace;font-size:26px;
                        line-height:1.2;font-weight:800;letter-spacing:0.14em;color:{_BRAND_TEXT};">
                {safe_code}
              </p>
            </td>
          </tr>
        </table>"""


def _fitfo_footer(footer_text: str) -> str:
    safe = _html.escape(footer_text)
    footer_logo_url = f"{_BRAND_SITE}/fitfo-email-footer.png"
    logo = _email_img(footer_logo_url, alt="FitFo", width=96)
    return f"""
        <tr>
          <td align="center" style="padding:28px 32px 32px 32px;border-top:1px solid {_BRAND_CARD_BORDER};">
            <table role="presentation" cellpadding="0" cellspacing="0" align="center"
                   style="margin:0 auto 14px auto;border-collapse:collapse;">
              <tr><td align="center" style="padding:0;">{logo}</td></tr>
            </table>
            <p style="margin:0;font-size:12px;line-height:1.6;color:{_BRAND_TEXT_MUTED};text-align:center;">{safe}</p>
          </td>
        </tr>"""


def _fitfo_email_shell(
    *,
    eyebrow: str,
    title: str,
    body_html: str = "",
    cta_href: Optional[str] = None,
    cta_label: Optional[str] = None,
    post_cta_html: str = "",
    footer: str = "Train smarter. Built for athletes.",
) -> str:
    eyebrow_esc = _html.escape(eyebrow)
    title_esc = _html.escape(title)
    cta_inner = _fitfo_cta(cta_href, cta_label) if cta_href and cta_label else ""
    cta_block = (
        f'<tr><td style="padding:28px 32px 0 32px;">{cta_inner}</td></tr>'
        if cta_inner
        else ""
    )
    post_cta_block = (
        f'<tr><td style="padding:18px 32px 0 32px;">{post_cta_html}</td></tr>'
        if post_cta_html
        else ""
    )

    return f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <meta name="color-scheme" content="dark"/>
  <meta name="supported-color-schemes" content="dark"/>
</head>
<body style="margin:0;padding:0;background:{_BRAND_BG};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{_BRAND_BG};padding:28px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="width:100%;max-width:560px;background:{_BRAND_CARD};border-radius:20px;overflow:hidden;border:1px solid {_BRAND_CARD_BORDER};">
        <tr><td style="height:4px;background:linear-gradient(90deg,{_BRAND_ORANGE},{_BRAND_ORANGE_BRIGHT});font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td align="center" style="padding:32px 32px 0 32px;">
          {_LOGO_IMG}
        </td></tr>
        <tr><td style="padding:22px 32px 4px 32px;">
          <p style="margin:0;font-size:11px;font-weight:700;letter-spacing:0.18em;
                    text-transform:uppercase;color:{_BRAND_ORANGE_BRIGHT};">{eyebrow_esc}</p>
          <h1 style="margin:10px 0 0 0;font-size:28px;line-height:1.2;font-weight:800;letter-spacing:-0.03em;color:{_BRAND_TEXT};">
            {title_esc}
          </h1>
          {body_html}
        </td></tr>
        {cta_block}
        {post_cta_block}
        {_fitfo_footer(footer)}
      </table>
    </td></tr>
  </table>
</body></html>"""


def _extract_first_url(text: str) -> Optional[str]:
    import re

    match = re.search(r"https?://[^\s<]+", text or "")
    return match.group(0).rstrip(".,)") if match else None


def _first_name(name: Optional[str]) -> str:
    return ((name or "").strip().split(" ") or [""])[0].strip()


def jacob_nuno_launch_blast_plain_text(name: Optional[str] = None) -> str:
    """Canonical Jacob & Nuno launch blast copy (plain text, no em dashes)."""
    first = _first_name(name).lower()
    greeting = f"Hey {first},\n\n" if first else "Hey,\n\n"
    return (
        f"{greeting}"
        "Jacob and Nuno's 2:1 Coaching is officially live.\n\n"
        "Presale is over, and we've already onboarded 100 people.\n\n"
        "Now it's your turn to get started.\n\n"
        "This is your chance to train directly with Jacob and Nuno. "
        "Two coaches building one personalized plan around you, your goals, "
        "your body, your schedule, and your progress.\n\n"
        "You'll get the structure, accountability, and coaching you need to "
        "actually stay consistent and keep improving week after week.\n\n"
        "Founding spots are limited, and once they're filled, we'll be "
        "opening this up wider.\n\n"
        f"Get started here:\n{_JACOB_NUNO_LAUNCH_URL}\n\n"
        "Let's get to work,\n"
        "Jacob & Nuno"
    )


def _build_jacob_nuno_launch_blast_html(name: Optional[str] = None) -> str:
    """Rich FitFo-branded launch email for Jacob & Nuno presale leads."""
    first = _html.escape(_first_name(name).lower())
    greeting = f"Hey {first}," if first else "Hey,"
    checkout = _html.escape(_JACOB_NUNO_LAUNCH_URL, quote=True)
    pad = _EMAIL_PAD_X
    coach_card_w = 240
    coach_card_h = 300  # 4:5, matches landing page coach cards
    jacob_card = _email_cover_card(
        _JACOB_PHOTO_URL,
        alt="Jacob, competitive physique coach",
        width=coach_card_w,
        height=coach_card_h,
        object_position="center 12%",
        radius=18,
    )
    nuno_card = _email_cover_card(
        _NUNO_PHOTO_URL,
        alt="Nuno, hypertrophy and physique coach",
        width=coach_card_w,
        height=coach_card_h,
        object_position="center 20%",
        radius=18,
    )
    signature_avatars = _email_avatar_group(
        _JACOB_PHOTO_URL,
        "Jacob",
        _NUNO_PHOTO_URL,
        "Nuno",
        size=48,
    )

    return f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <meta name="color-scheme" content="dark"/>
  <meta name="supported-color-schemes" content="dark"/>
</head>
<body style="margin:0;padding:0;background:{_BRAND_BG};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{_BRAND_BG};padding:48px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:560px;background:{_BRAND_CARD};border-radius:24px;overflow:hidden;border:1px solid {_BRAND_CARD_BORDER};">
        <tr><td style="height:5px;background:linear-gradient(90deg,{_BRAND_ORANGE} 0%,{_BRAND_ORANGE_BRIGHT} 55%,#ffb347 100%);font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td align="center" style="padding:32px {pad}px 0 {pad}px;">
          {_LOGO_IMG}
        </td></tr>
        {_email_spacer(22)}
        <tr><td style="padding:0 {pad}px;">
          <p style="margin:0;font-size:11px;font-weight:800;letter-spacing:0.22em;
                    text-transform:uppercase;color:{_BRAND_ORANGE_BRIGHT};">
            Jacob &amp; Nuno · 2:1 Coaching
          </p>
          <h1 style="margin:14px 0 0 0;font-size:32px;line-height:1.1;font-weight:800;letter-spacing:-0.04em;color:{_BRAND_TEXT};">
            It's officially live.
          </h1>
        </td></tr>
        {_email_spacer(_EMAIL_SECTION)}
        <tr><td style="padding:0 {pad - 8}px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td width="50%" align="center" valign="top" style="padding:0 8px;">
                <table role="presentation" width="{coach_card_w}" cellpadding="0" cellspacing="0"
                       style="width:{coach_card_w}px;max-width:100%;border-radius:18px;overflow:hidden;
                              border:1px solid rgba(255,255,255,0.12);
                              box-shadow:0 18px 40px -24px rgba(0,0,0,0.85);">
                  <tr><td style="line-height:0;font-size:0;padding:0;">{jacob_card}</td></tr>
                </table>
                <p style="margin:12px 0 0 0;font-size:14px;font-weight:800;letter-spacing:-0.02em;color:{_BRAND_TEXT};">
                  Jacob
                </p>
                <p style="margin:4px 0 0 0;font-size:11px;font-weight:600;color:{_BRAND_ORANGE_BRIGHT};">
                  @jacoboestreichercoaching
                </p>
              </td>
              <td width="50%" align="center" valign="top" style="padding:0 8px;">
                <table role="presentation" width="{coach_card_w}" cellpadding="0" cellspacing="0"
                       style="width:{coach_card_w}px;max-width:100%;border-radius:18px;overflow:hidden;
                              border:1px solid rgba(255,255,255,0.12);
                              box-shadow:0 18px 40px -24px rgba(0,0,0,0.85);">
                  <tr><td style="line-height:0;font-size:0;padding:0;">{nuno_card}</td></tr>
                </table>
                <p style="margin:12px 0 0 0;font-size:14px;font-weight:800;letter-spacing:-0.02em;color:{_BRAND_TEXT};">
                  Nuno
                </p>
                <p style="margin:4px 0 0 0;font-size:11px;font-weight:600;color:{_BRAND_ORANGE_BRIGHT};">
                  @nunoliftz
                </p>
              </td>
            </tr>
          </table>
        </td></tr>
        {_email_spacer(_EMAIL_SECTION)}
        <tr><td style="padding:0 {pad}px;">
          <p style="margin:0;font-size:17px;line-height:1.5;color:{_BRAND_TEXT};font-weight:700;">{greeting}</p>
          <p style="margin:{_EMAIL_BLOCK}px 0 0 0;font-size:16px;line-height:1.75;color:{_BRAND_TEXT_SECONDARY};">
            <strong style="color:{_BRAND_TEXT};">Jacob and Nuno's 2:1 Coaching is officially live.</strong>
          </p>
          <p style="margin:12px 0 0 0;font-size:16px;line-height:1.75;color:{_BRAND_TEXT_SECONDARY};">
            Presale is over, and we've already onboarded 100 people.
          </p>
          <p style="margin:12px 0 0 0;font-size:16px;line-height:1.75;color:{_BRAND_TEXT_SECONDARY};">
            Now it's your turn to get started.
          </p>
        </td></tr>
        {_email_spacer(_EMAIL_BLOCK)}
        <tr><td style="padding:0 {pad}px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                 style="border-radius:18px;background:rgba(255,90,20,0.08);
                        border:1px solid rgba(255,106,44,0.22);">
            <tr><td style="padding:22px 24px;">
              <p style="margin:0 0 14px 0;font-size:13px;font-weight:800;letter-spacing:0.14em;
                        text-transform:uppercase;color:{_BRAND_ORANGE_BRIGHT};">
                What you get
              </p>
              <p style="margin:0 0 12px 0;font-size:15px;line-height:1.7;color:{_BRAND_TEXT_SECONDARY};">
                <span style="color:{_BRAND_ORANGE_BRIGHT};font-weight:800;">✓</span>&nbsp;
                A custom training plan built by Jacob + Nuno
              </p>
              <p style="margin:0 0 12px 0;font-size:15px;line-height:1.7;color:{_BRAND_TEXT_SECONDARY};">
                <span style="color:{_BRAND_ORANGE_BRIGHT};font-weight:800;">✓</span>&nbsp;
                Form feedback and weekly adjustments
              </p>
              <p style="margin:0;font-size:15px;line-height:1.7;color:{_BRAND_TEXT_SECONDARY};">
                <span style="color:{_BRAND_ORANGE_BRIGHT};font-weight:800;">✓</span>&nbsp;
                Direct coaching support to keep you accountable
              </p>
            </td></tr>
          </table>
        </td></tr>
        {_email_spacer(_EMAIL_BLOCK)}
        <tr><td style="padding:0 {pad}px;">
          <p style="margin:0;font-size:16px;line-height:1.75;color:{_BRAND_TEXT_SECONDARY};">
            This is your chance to train directly with Jacob and Nuno. Two coaches building
            one personalized plan around you, your goals, your body, your schedule, and your progress.
          </p>
          <p style="margin:{_EMAIL_BLOCK}px 0 0 0;font-size:16px;line-height:1.75;color:{_BRAND_TEXT_SECONDARY};">
            You'll get the structure, accountability, and coaching you need to actually stay
            consistent and keep improving week after week.
          </p>
          <p style="margin:{_EMAIL_BLOCK}px 0 0 0;font-size:14px;line-height:1.65;color:{_BRAND_TEXT_MUTED};">
            Founding spots are limited, and once they're filled, we'll be opening this up wider.
          </p>
        </td></tr>
        {_email_spacer(_EMAIL_SECTION + 4)}
        <tr><td align="center" style="padding:0 {pad}px;">
          <a href="{checkout}" style="display:inline-block;min-width:240px;text-align:center;
             background:linear-gradient(180deg,{_BRAND_ORANGE_BRIGHT} 0%,{_BRAND_ORANGE} 100%);
             color:{_BRAND_CTA_TEXT};text-decoration:none;font-weight:800;font-size:16px;
             padding:17px 36px;border-radius:999px;letter-spacing:-0.2px;
             box-shadow:0 12px 32px rgba(255,90,20,0.32);">Get started</a>
          <p style="margin:14px 0 0 0;font-size:12px;line-height:1.5;color:{_BRAND_TEXT_MUTED};">
            Secure checkout on FitFo
          </p>
        </td></tr>
        {_email_spacer(_EMAIL_SECTION)}
        <tr><td style="padding:28px {pad}px 32px {pad}px;border-top:1px solid {_BRAND_CARD_BORDER};">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td width="84" valign="middle" style="width:84px;padding:0 16px 0 0;line-height:0;font-size:0;">
                {signature_avatars}
              </td>
              <td valign="middle" style="padding:0;">
                <p style="margin:0;font-size:15px;line-height:1.55;color:{_BRAND_TEXT_SECONDARY};">
                  Let's get to work,
                </p>
                <p style="margin:6px 0 0 0;font-size:17px;line-height:1.3;font-weight:800;color:{_BRAND_TEXT};">
                  Jacob &amp; Nuno
                </p>
                <p style="margin:10px 0 0 0;font-size:12px;line-height:1.5;color:{_BRAND_TEXT_MUTED};">
                  FitFo · 2:1 Coaching
                </p>
              </td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""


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
            Tap the button below to claim automatically in the FitFo app, or enter this code under Coaching.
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
        cta_label="Claim in the FitFo app" if claim_url else None,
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
        if claim_code:
            claim_url = f"{base}/app/redeem?code={quote(claim_code.strip())}"
        elif handle and session_id:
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
    deposit_cents: Optional[int] = None,
    access_code: Optional[str] = None,
) -> None:
    """Email a presale reservation confirmation: card saved, join the app now.

    Includes the community access code + redeem link so founding members can
    enter the presale lounge before launch. Best-effort; never raises.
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
    deposit = int(deposit_cents or 0)
    if deposit > 0:
        deposit_label = _html.escape(_money(deposit, currency))
        charge_html = _fitfo_body_html(
            f"We charged a <strong style=\"color:{_BRAND_TEXT};\">{deposit_label}</strong> "
            f"reservation deposit today. We'll bill <strong style=\"color:{_BRAND_TEXT};\">{amount}</strong> "
            f"{charge_line}, and your full coaching program unlocks the moment that payment goes through."
        )
    else:
        charge_html = _fitfo_body_html(
            f"You won't be charged today. We'll bill <strong style=\"color:{_BRAND_TEXT};\">{amount}</strong> "
            f"{charge_line}, and your full coaching program unlocks the moment that payment goes through."
        )

    cleaned_code = (access_code or "").strip()
    redeem_url = (
        f"{_BRAND_SITE}/app/redeem?code={quote(cleaned_code)}" if cleaned_code else None
    )
    code_block = ""
    if cleaned_code:
        code_block = (
            _fitfo_body_html(
                "<strong style=\"color:"
                + _BRAND_TEXT
                + ';">Get early access now.</strong> Enter your code in FitFo, '
                "get in, and start with other founding members today."
            )
            + _fitfo_code_card(cleaned_code)
        )

    html = _fitfo_email_shell(
        eyebrow="Early access",
        title="You're in. Get started.",
        body_html=(
            _fitfo_body_paragraph(
                f"Early access to {coach_esc}'s coaching group is unlocked."
                + (
                    f" Full coaching officially opens {when}."
                    if when
                    else " Full coaching opens soon."
                )
            )
            + charge_html
            + code_block
        ),
        cta_href=redeem_url or _BRAND_APP_URL,
        cta_label="Get started in FitFo",
        post_cta_html=(
            _fitfo_body_html(
                "Or open the FitFo app, go to <strong>Coaching</strong>, and enter your code."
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
            subject=f"Early access: get in now with {coach_label}",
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


def send_account_ready_email(
    *,
    buyer_email: Optional[str],
    access_code: Optional[str],
    name: Optional[str] = None,
    invoice_url: Optional[str] = None,
    amount_label: Optional[str] = None,
    to_override: Optional[str] = None,
    subject_prefix: str = "",
) -> bool:
    """\"Your account is ready\" email — access code + pay link + how to sign in.

    Sent when we provision a 2:1 launch account for a past-due subscriber: they
    get in immediately and can settle the open invoice via ``invoice_url`` when
    ready. ``to_override`` redirects the fully rendered email to an internal
    inbox for preview; ``subject_prefix`` keeps those previews out of a single
    Gmail thread by making each subject unique. Returns True only when Resend
    accepted it. Never raises.
    """
    if not buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("account ready email skipped: RESEND_API_KEY not configured")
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
                    text-transform:uppercase;color:{_BRAND_ORANGE_BRIGHT};">Get started</p>
          <ol style="margin:0;padding-left:20px;font-size:15px;line-height:1.7;color:{_BRAND_TEXT_SECONDARY};">
            <li>Download the <strong style="color:{_BRAND_TEXT};">FitFo</strong> app from the App Store.</li>
            <li>Create your account with <strong style="color:{_BRAND_TEXT};">any email or phone</strong>. Use whatever sign-in works best for you.</li>
            <li>Enter your access code to unlock the Jacob &amp; Nuno community.</li>
          </ol>
        </div>"""

    pay_block = ""
    revoke_block = ""
    if invoice_url:
        amount_phrase = (
            f"your {_html.escape(amount_label)} balance"
            if amount_label
            else "your outstanding balance"
        )
        pay_block = _fitfo_body_paragraph(
            f'<strong style="color:{_BRAND_TEXT};">Payment.</strong> '
            f"Pay {amount_phrase} using the button below when you're ready. "
            "You can update your card on Stripe's secure page if needed."
        )
        revoke_block = _fitfo_body_paragraph(
            f'<strong style="color:{_BRAND_TEXT};">Important.</strong> '
            "Your access is active while your payment is outstanding, but if the "
            "balance isn't paid, your account will be revoked and you'll lose access "
            "to the community until payment clears."
        )

    questions_html = (
        f'<div style="margin:0;font-size:15px;line-height:1.65;color:{_BRAND_TEXT_SECONDARY};">'
        f'<strong style="color:{_BRAND_TEXT};">Questions?</strong> Reply to this email or write '
        f'<a href="mailto:support@fitfo.app" style="color:{_BRAND_ORANGE_BRIGHT};text-decoration:none;font-weight:600;">support@fitfo.app</a> '
        "and we'll get you sorted within the hour."
        f"</div>"
    )

    html = _fitfo_email_shell(
        eyebrow="Account ready",
        title="Your 2:1 coaching account is set up",
        body_html=(
            _fitfo_body_paragraph(
                f"{greeting} your spot in 2:1 Coaching with Jacob &amp; Nuno is locked in "
                "and your account is ready. Here's your access code and how to get started."
            )
            + code_block
            + steps_block
            + pay_block
            + revoke_block
        ),
        cta_href=invoice_url or _BRAND_APP_URL,
        cta_label="Pay & update card" if invoice_url else "Get the FitFo app",
        post_cta_html=questions_html,
        footer="FitFo | 2:1 Coaching with Jacob & Nuno",
    )

    plain_lines = [
        f"{greeting.rstrip(',')} your spot in 2:1 Coaching with Jacob & Nuno is locked in and your account is ready.",
    ]
    if (access_code or "").strip():
        plain_lines.append(f"Your access code: {(access_code or '').strip()}")
    plain_lines.extend(
        [
            "Get started:",
            "1. Download the FitFo app from the App Store.",
            "2. Create your account with any email or phone. Use whatever sign-in works best for you.",
            "3. Enter your access code to unlock the Jacob & Nuno community.",
        ]
    )
    if invoice_url:
        if amount_label:
            plain_lines.append(f"Pay your {amount_label} balance here: {invoice_url}")
        else:
            plain_lines.append(f"Pay your outstanding balance here: {invoice_url}")
        plain_lines.append(
            "Important: if your balance isn't paid, your account will be revoked and you'll lose access until payment clears."
        )
    plain_lines.append("Questions? Reply to this email or write support@fitfo.app.")

    recipient = (to_override or "").strip() or buyer_email.strip().lower()
    subject = f"{subject_prefix}Your FitFo account is ready: access code inside"
    try:
        email_send.send_email(
            to=recipient,
            subject=subject,
            html=html,
            text="\n\n".join(plain_lines),
            reply_to="support@fitfo.app",
        )
        _LOG.info("account ready email sent to %s (for %s)", recipient, buyer_email)
        return True
    except Exception as exc:  # noqa: BLE001 — one bad address must not stop the blast
        _LOG.warning("account ready email failed (%s): %s", recipient, exc)
        return False


def send_migration_invite_email(
    *,
    to_email: str,
    client_name: Optional[str],
    coach_name: str,
    access_code: str,
) -> bool:
    """Invite an imported (spreadsheet-migrated) client to claim their profile.

    Sent from the coach roster migration wizard. The client downloads the app
    and enters the access code; redeeming adopts their pre-built roster profile
    (goals, notes, history the coach imported). Returns True only when Resend
    accepted the email. Never raises.
    """
    recipient = (to_email or "").strip().lower()
    code = (access_code or "").strip()
    if not recipient or not code:
        return False
    if not email_send.email_configured():
        _LOG.info("migration invite email skipped: RESEND_API_KEY not configured")
        return False

    coach = _html.escape((coach_name or "Your coach").strip() or "Your coach")
    first = (client_name or "").strip().split(" ")[0] if client_name else ""
    greeting = f"Hey {_html.escape(first)}," if first else "Hey,"

    code_block = f"""
        <div style="margin-top:20px;">
          <p style="margin:0 0 8px 0;font-size:13px;color:{_BRAND_TEXT_MUTED};">Your access code</p>
          <div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:28px;
                      font-weight:700;letter-spacing:4px;color:{_BRAND_TEXT};background:{_BRAND_BG};
                      border:1px solid {_BRAND_CARD_BORDER};border-radius:12px;padding:16px;text-align:center;">{_html.escape(code)}</div>
        </div>"""

    steps_block = f"""
        <div style="margin-top:20px;">
          <p style="margin:0 0 10px 0;font-size:12px;font-weight:700;letter-spacing:0.12em;
                    text-transform:uppercase;color:{_BRAND_ORANGE_BRIGHT};">Get started</p>
          <ol style="margin:0;padding-left:20px;font-size:15px;line-height:1.7;color:{_BRAND_TEXT_SECONDARY};">
            <li>Download the <strong style="color:{_BRAND_TEXT};">FitFo</strong> app from the App Store.</li>
            <li>Create your account with <strong style="color:{_BRAND_TEXT};">this email</strong> (or any sign-in you prefer).</li>
            <li>Enter your access code to unlock coaching with {coach}.</li>
          </ol>
        </div>"""

    html = _fitfo_email_shell(
        eyebrow="Coaching invite",
        title=f"{coach} has moved your coaching to FitFo",
        body_html=(
            _fitfo_body_paragraph(
                f"{greeting} {coach} now runs coaching through the FitFo app — workouts, "
                "check-ins, nutrition, and messages in one place. Your profile is already "
                "set up and waiting for you."
            )
            + code_block
            + steps_block
        ),
        cta_href=_BRAND_APP_URL,
        cta_label="Get the FitFo app",
        footer=f"FitFo | Coaching with {coach_name or 'your coach'}",
    )

    plain_lines = [
        f"{greeting.rstrip(',')} — {coach_name or 'your coach'} has moved coaching to the FitFo app.",
        f"Your access code: {code}",
        "Get started:",
        "1. Download the FitFo app from the App Store.",
        "2. Create your account with this email (or any sign-in you prefer).",
        f"3. Enter your access code to unlock coaching with {coach_name or 'your coach'}.",
        "Questions? Reply to this email or write support@fitfo.app.",
    ]

    try:
        email_send.send_email(
            to=recipient,
            subject=f"{coach_name or 'Your coach'} moved your coaching to FitFo — access code inside",
            html=html,
            text="\n\n".join(plain_lines),
            reply_to="support@fitfo.app",
        )
        _LOG.info("migration invite email sent to %s", recipient)
        return True
    except Exception as exc:  # noqa: BLE001 — one bad address must not stop the batch
        _LOG.warning("migration invite email failed (%s): %s", recipient, exc)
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
    """Admin launch announcement email for Jacob & Nuno presale leads."""
    if not buyer_email or "@" not in buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("2on1 email blast skipped: RESEND_API_KEY not configured")
        return False

    plain = jacob_nuno_launch_blast_plain_text(name)
    html = _build_jacob_nuno_launch_blast_html(name)

    try:
        email_send.send_email(
            to=buyer_email.strip().lower(),
            subject=_JACOB_NUNO_LAUNCH_SUBJECT,
            html=html,
            text=plain,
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
        title="It's officially live",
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


def send_coach_presale_reserve_retry(
    *,
    buyer_email: str,
    coach_label: str,
    reserve_url: str,
    name: Optional[str] = None,
) -> bool:
    """Email a waitlist lead whose card reserve never landed — ask them to save again."""
    if not buyer_email or "@" not in buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("presale reserve-retry email skipped: RESEND_API_KEY not configured")
        return False

    coach = (coach_label or "your coach").strip() or "your coach"
    coach_esc = _html.escape(coach)
    first = (name or "").strip().split(" ")[0] if name else ""
    greeting = f"Hey {_html.escape(first)}," if first else "Hey,"
    url = (reserve_url or "").strip() or _BRAND_SITE
    url_esc = _html.escape(url)

    html = _fitfo_email_shell(
        eyebrow="Quick fix needed",
        title="Your spot didn't save.",
        body_html=(
            _fitfo_body_paragraph(greeting)
            + _fitfo_body_paragraph(
                f"This is Jesse via FitFo — sorry about this. Your spot with {coach_esc} "
                "didn't fully save on our side, so you're not locked in for launch yet."
            )
            + _fitfo_body_paragraph(
                "Tap below to save your card now ($1 today). You'll be charged the "
                "founding rate when coaching opens — no extra steps."
            )
            + _fitfo_body_html(
                f'Link: <a href="{url_esc}" style="color:{_BRAND_ORANGE_BRIGHT};'
                f'text-decoration:none;">{url_esc}</a>'
            )
        ),
        cta_href=url,
        cta_label="Save my spot",
        footer=f"FitFo · Coaching with {coach}",
    )

    text = "\n".join(
        [
            greeting.replace(",", "").strip() + ",",
            "",
            f"This is Jesse via FitFo — sorry about this. Your spot with {coach} didn't fully save.",
            "",
            f"Save it now ($1 today): {url}",
            "",
            "You'll be charged the founding rate when coaching opens.",
            "",
            "— Jesse / FitFo",
        ]
    )

    try:
        email_send.send_email(
            to=buyer_email.strip().lower(),
            subject=f"Quick fix — your spot with {coach} didn't save",
            html=html,
            text=text,
            reply_to="support@fitfo.app",
        )
        _LOG.info("presale reserve-retry email sent to %s", buyer_email)
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("presale reserve-retry email failed (%s): %s", buyer_email, exc)
        return False


def send_payment_failed_email(
    *,
    buyer_email: str,
    coach_label: Optional[str] = None,
    amount_label: Optional[str] = None,
    invoice_url: Optional[str] = None,
) -> bool:
    """Dunning email for a coaching subscription whose renewal charge failed.

    ``invoice_url`` should be the Stripe hosted-invoice page for the open
    invoice (lets the client update their card and pay in one step). Without
    it the CTA falls back to emailing support. Never raises.
    """
    if not buyer_email or "@" not in buyer_email:
        return False
    if not email_send.email_configured():
        _LOG.info("payment failed email skipped: RESEND_API_KEY not configured")
        return False

    coach = (coach_label or "").strip() or "your coach"
    coach_esc = _html.escape(coach)
    amount_sentence = (
        f"Your {_html.escape(amount_label)} payment for coaching with {coach_esc} didn't go through."
        if amount_label
        else f"Your latest payment for coaching with {coach_esc} didn't go through."
    )

    body_html = (
        _fitfo_body_paragraph(
            f"{amount_sentence} This usually means the card on file was declined or expired."
        )
        + _fitfo_body_paragraph(
            "Your coaching access is paused until the payment goes through — "
            "it takes under a minute to fix."
        )
        + (
            _fitfo_body_html(
                f'<strong style="color:{_BRAND_TEXT};">Need a hand?</strong> Reply to this email or write '
                f'<a href="mailto:support@fitfo.app" style="color:{_BRAND_ORANGE_BRIGHT};text-decoration:none;font-weight:600;">support@fitfo.app</a> '
                "and we'll sort it out with you."
            )
        )
    )

    plain_lines = [
        (
            f"Your {amount_label} payment for coaching with {coach} didn't go through."
            if amount_label
            else f"Your latest payment for coaching with {coach} didn't go through."
        ),
        "This usually means the card on file was declined or expired.",
        "Your coaching access is paused until the payment goes through.",
    ]
    if invoice_url:
        plain_lines.append(f"Update your card and retry the payment here: {invoice_url}")
    plain_lines.append("Need a hand? Reply to this email or write support@fitfo.app.")

    html = _fitfo_email_shell(
        eyebrow="Payment issue",
        title="We couldn't process your payment",
        body_html=body_html,
        cta_href=invoice_url,
        cta_label="Update card & retry payment" if invoice_url else None,
        footer=f"FitFo · Coaching with {coach}",
    )

    try:
        email_send.send_email(
            to=buyer_email.strip().lower(),
            subject=f"Action needed — your payment for {coach} coaching failed",
            html=html,
            text="\n\n".join(plain_lines),
            reply_to="support@fitfo.app",
        )
        _LOG.info("payment failed email sent to %s", buyer_email)
        return True
    except Exception as exc:  # noqa: BLE001 — dunning mail must never crash the blast
        _LOG.warning("payment failed email failed (%s): %s", buyer_email, exc)
        return False
