"""Design system for the 31-day lead-nurture drip emails.

Every drip email is assembled from the components in this module so all 31 read
as one campaign from one brand. The visual language matches the coaching
storefronts (fitfo.app/coaching/jacob-and-nuno and the per-coach pages):
near-black canvas, a single orange accent, uppercase letter-spaced eyebrows, and
a tight-tracking display headline.

This is deliberately separate from ``coaching_emails.py``. That module is the
*transactional* shell (receipts, access codes, launch notices) and must stay
free of marketing furniture; this one is the *marketing* shell and carries the
things transactional mail must never have — an offer chip, a discount code
block, and a real one-click unsubscribe footer.

Everything is table-based with inline styles: Gmail strips <style> blocks,
Outlook ignores flexbox, and Yahoo drops most modern CSS. Do not "simplify"
these into divs.

Usage from a day module::

    from app.services import coaching_drip_shell as ds

    def build(ctx):
        body = "".join([
            ds.lead("The plan you never wrote is still not written."),
            ds.paragraph("..."),
            ds.bullets(["...", "..."]),
            ds.offer_card(ctx),
        ])
        return ds.render(ctx, eyebrow="DAY ONE", headline="You asked. We're here.", body_html=body)
"""

from __future__ import annotations

import html as _html
from typing import TYPE_CHECKING, Iterable, Optional, Sequence

if TYPE_CHECKING:  # pragma: no cover - typing only
    from app.services.coaching_drip_emails import DripContext

# ---------------------------------------------------------------------------
# Brand tokens — kept in sync with coaching_emails.py so transactional and
# marketing mail from FitFo never look like two different companies.
# ---------------------------------------------------------------------------
BG = "#0a0a0a"
CARD = "#151517"
CARD_SOFT = "#1c1c1f"
BORDER = "#2d2824"
ORANGE = "#ff5a14"
ORANGE_BRIGHT = "#ff6a2c"
TEXT = "#fff8f5"
TEXT_SECONDARY = "#c4b8b2"
TEXT_MUTED = "#8a8078"
CTA_TEXT = "#1a0a02"
SITE = "https://www.fitfo.app"
LOGO_URL = f"{SITE}/assets/Fitfo-VectorTrace-1024.png"
FOOTER_LOGO_URL = f"{SITE}/fitfo-email-footer.png"

_PAD = "0 32px"
_FONT = (
    "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
)


def esc(text: Optional[str]) -> str:
    return _html.escape(text or "")


def _attr(text: Optional[str]) -> str:
    return _html.escape(text or "", quote=True)


# ---------------------------------------------------------------------------
# Text blocks
# ---------------------------------------------------------------------------

def lead(text: str) -> str:
    """Opening line. One size up from body copy, near-white."""
    return (
        f'<p style="margin:0 0 18px 0;font-size:18px;line-height:1.55;'
        f'font-weight:600;color:{TEXT};letter-spacing:-0.01em;">{esc(text)}</p>'
    )


def paragraph(text: str) -> str:
    return (
        f'<p style="margin:0 0 16px 0;font-size:15px;line-height:1.7;'
        f'color:{TEXT_SECONDARY};">{esc(text)}</p>'
    )


def paragraph_html(fragment: str) -> str:
    """Body paragraph that may contain pre-escaped inline markup (``<strong>``)."""
    return (
        f'<p style="margin:0 0 16px 0;font-size:15px;line-height:1.7;'
        f'color:{TEXT_SECONDARY};">{fragment}</p>'
    )


def strong(text: str) -> str:
    return f'<strong style="color:{TEXT};font-weight:700;">{esc(text)}</strong>'


def accent(text: str) -> str:
    return f'<strong style="color:{ORANGE_BRIGHT};font-weight:700;">{esc(text)}</strong>'


def eyebrow_rule() -> str:
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;margin:26px 0;"><tr>'
        f'<td style="height:1px;background:{BORDER};font-size:0;line-height:0;">&nbsp;</td>'
        f"</tr></table>"
    )


def bullets(items: Sequence[str], *, marker: str = "•") -> str:
    """Body bullets. A table, not a <ul>: Outlook mangles list indentation.

    The marker is a bullet, not a dash: public FitFo copy strips em/en dashes
    (see ``withoutMdash`` in the web app) and a dash marker would smuggle one
    back into every rendered email.
    """
    rows = "".join(
        f'<tr>'
        f'<td valign="top" style="padding:0 12px 10px 0;font-size:15px;line-height:1.7;'
        f'color:{ORANGE};font-weight:700;">{esc(marker)}</td>'
        f'<td valign="top" style="padding:0 0 10px 0;font-size:15px;line-height:1.7;'
        f'color:{TEXT_SECONDARY};">{esc(item)}</td>'
        f"</tr>"
        for item in items
    )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;margin:4px 0 20px 0;">{rows}</table>'
    )


def checklist(items: Sequence[str]) -> str:
    """Bullets with a check marker — for "what you get" style lists."""
    return bullets(items, marker="✓")


def numbered(items: Sequence[str]) -> str:
    rows = "".join(
        f'<tr>'
        f'<td valign="top" width="30" style="padding:0 12px 12px 0;">'
        f'<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>'
        f'<td width="24" height="24" align="center" valign="middle" '
        f'style="width:24px;height:24px;border-radius:12px;background:rgba(255,90,20,0.14);'
        f'font-size:12px;font-weight:800;color:{ORANGE_BRIGHT};line-height:24px;">{i}</td>'
        f"</tr></table></td>"
        f'<td valign="top" style="padding:0 0 12px 0;font-size:15px;line-height:1.7;'
        f'color:{TEXT_SECONDARY};">{esc(item)}</td>'
        f"</tr>"
        for i, item in enumerate(items, start=1)
    )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;margin:4px 0 20px 0;">{rows}</table>'
    )


# ---------------------------------------------------------------------------
# Feature blocks
# ---------------------------------------------------------------------------

def callout(text: str, *, label: Optional[str] = None) -> str:
    """Tinted panel for the one idea an email wants to land."""
    label_html = (
        f'<p style="margin:0 0 8px 0;font-size:11px;font-weight:800;letter-spacing:0.14em;'
        f'text-transform:uppercase;color:{ORANGE_BRIGHT};">{esc(label)}</p>'
        if label
        else ""
    )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;margin:6px 0 22px 0;"><tr>'
        f'<td style="padding:18px 20px;border-radius:14px;background:rgba(255,90,20,0.09);'
        f'border:1px solid rgba(255,90,20,0.26);">{label_html}'
        f'<p style="margin:0;font-size:15px;line-height:1.65;color:{TEXT};">{esc(text)}</p>'
        f"</td></tr></table>"
    )


def quote(text: str, *, attribution: Optional[str] = None) -> str:
    """Client quote. Attribution is rendered as given — keep it first-name-only."""
    attrib_html = (
        f'<p style="margin:12px 0 0 0;font-size:12px;font-weight:700;letter-spacing:0.08em;'
        f'text-transform:uppercase;color:{TEXT_MUTED};">{esc(attribution)}</p>'
        if attribution
        else ""
    )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;margin:6px 0 22px 0;"><tr>'
        f'<td style="padding:20px 22px;border-radius:14px;background:{CARD_SOFT};'
        f'border-left:3px solid {ORANGE};">'
        f'<p style="margin:0;font-size:16px;line-height:1.6;color:{TEXT};font-style:italic;">'
        f"&ldquo;{esc(text)}&rdquo;</p>{attrib_html}"
        f"</td></tr></table>"
    )


def stat_row(stats: Sequence[tuple]) -> str:
    """Up to three (value, label) pairs side by side."""
    cells = "".join(
        f'<td align="center" valign="top" style="padding:0 6px;">'
        f'<p style="margin:0;font-size:26px;line-height:1.1;font-weight:800;'
        f'letter-spacing:-0.03em;color:{ORANGE_BRIGHT};">{esc(str(value))}</p>'
        f'<p style="margin:6px 0 0 0;font-size:11px;font-weight:700;letter-spacing:0.1em;'
        f'text-transform:uppercase;color:{TEXT_MUTED};line-height:1.4;">{esc(label)}</p>'
        f"</td>"
        for value, label in stats[:3]
    )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;margin:6px 0 24px 0;">'
        f'<tr><td style="padding:20px 12px;border-radius:14px;background:{CARD_SOFT};'
        f'border:1px solid {BORDER};">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;"><tr>{cells}</tr></table>'
        f"</td></tr></table>"
    )


def image_card(src: str, *, alt: str, width: int = 496, height: Optional[int] = None) -> str:
    """Full-bleed rounded image. Always give a real alt — images are off by default."""
    dims = (
        f'width:{width}px;height:{height}px;object-fit:cover;'
        if height
        else f"width:{width}px;height:auto;"
    )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;margin:6px 0 22px 0;"><tr>'
        f'<td style="border-radius:16px;overflow:hidden;line-height:0;font-size:0;'
        f'background:{BORDER};">'
        f'<img src="{_attr(src)}" width="{width}" alt="{_attr(alt)}" '
        f'style="display:block;max-width:100%;border:0;outline:none;'
        f'text-decoration:none;{dims}" />'
        f"</td></tr></table>"
    )


def avatar(src: str, *, alt: str, size: int = 52) -> str:
    radius = size // 2
    return (
        f'<table role="presentation" cellpadding="0" cellspacing="0" '
        f'style="display:inline-block;border-collapse:collapse;"><tr>'
        f'<td width="{size}" height="{size}" style="width:{size}px;height:{size}px;'
        f'border-radius:{radius}px;overflow:hidden;background:{BORDER};padding:0;'
        f'line-height:0;font-size:0;border:2px solid {CARD};">'
        f'<img src="{_attr(src)}" width="{size}" height="{size}" alt="{_attr(alt)}" '
        f'style="display:block;width:{size}px;height:{size}px;border:0;outline:none;'
        f'text-decoration:none;object-fit:cover;object-position:center 20%;" />'
        f"</td></tr></table>"
    )


def signature(ctx: "DripContext", *, sign_off: str = "Let's get to work,") -> str:
    """Coach sign-off with avatar. Falls back to a text-only signature with no photo."""
    photo = ctx.coach_photo_url
    avatar_cell = (
        f'<td width="64" valign="middle" style="padding:0 14px 0 0;">'
        f"{avatar(photo, alt=ctx.coach_name)}</td>"
        if photo
        else ""
    )
    return (
        f"{eyebrow_rule()}"
        f'<table role="presentation" cellpadding="0" cellspacing="0" '
        f'style="border-collapse:collapse;margin:0 0 4px 0;"><tr>{avatar_cell}'
        f'<td valign="middle">'
        f'<p style="margin:0;font-size:14px;line-height:1.5;color:{TEXT_MUTED};">{esc(sign_off)}</p>'
        f'<p style="margin:2px 0 0 0;font-size:17px;line-height:1.35;font-weight:800;'
        f'letter-spacing:-0.02em;color:{TEXT};">{esc(ctx.coach_name)}</p>'
        f'<p style="margin:1px 0 0 0;font-size:12px;line-height:1.4;color:{TEXT_MUTED};">'
        f"{esc(ctx.brand_name)}</p>"
        f"</td></tr></table>"
    )


# ---------------------------------------------------------------------------
# The offer block — the only place a discount may be stated
# ---------------------------------------------------------------------------

def _money(cents: int) -> str:
    dollars = cents / 100.0
    return f"${dollars:,.0f}" if abs(dollars - round(dollars)) < 0.005 else f"${dollars:,.2f}"


def offer_card(ctx: "DripContext") -> str:
    """Price + offer chip + code. Renders nothing on a no-offer day.

    Deliberately the single source of the discount in an email body: day modules
    state the offer by calling this, never by hardcoding a percentage in prose.
    """
    offer = ctx.offer
    if not offer.has_offer:
        return ""

    full = _money(ctx.price_cents)
    badge = (
        f'<p style="margin:0 0 12px 0;font-size:11px;font-weight:800;letter-spacing:0.14em;'
        f'text-transform:uppercase;color:{CTA_TEXT};background:{ORANGE};display:inline-block;'
        f'padding:6px 12px;border-radius:999px;">{esc(offer.badge or "")}</p>'
        if offer.badge
        else ""
    )

    if offer.discount_pct > 0:
        discounted = _money(round(ctx.price_cents * (100 - offer.discount_pct) / 100))
        price_line = (
            f'<p style="margin:0;font-size:15px;line-height:1.5;color:{TEXT_SECONDARY};">'
            f'<span style="text-decoration:line-through;color:{TEXT_MUTED};">{full}</span>'
            f'&nbsp;&nbsp;<span style="font-size:28px;font-weight:800;letter-spacing:-0.03em;'
            f'color:{TEXT};">{discounted}</span>'
            f'<span style="color:{TEXT_MUTED};font-size:14px;"> first month</span></p>'
        )
    else:
        price_line = (
            f'<p style="margin:0;font-size:28px;line-height:1.2;font-weight:800;'
            f'letter-spacing:-0.03em;color:{TEXT};">{full}'
            f'<span style="color:{TEXT_MUTED};font-size:14px;font-weight:600;">/mo</span></p>'
        )

    trial_line = (
        f'<p style="margin:10px 0 0 0;font-size:14px;line-height:1.6;color:{ORANGE_BRIGHT};'
        f'font-weight:700;">Start with {offer.trial_days} days free.</p>'
        if offer.trial_days
        else ""
    )

    code_line = (
        f'<p style="margin:14px 0 0 0;font-size:12px;line-height:1.6;color:{TEXT_MUTED};">'
        f"Code&nbsp;"
        f'<span style="font-family:SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;'
        f'font-weight:800;letter-spacing:0.08em;color:{TEXT};">{esc(ctx.promo_code)}</span>'
        f"&nbsp;applies automatically when you use the button below.</p>"
        if ctx.promo_code
        else ""
    )

    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;margin:8px 0 22px 0;"><tr>'
        f'<td style="padding:22px;border-radius:16px;background:{CARD_SOFT};'
        f'border:1px solid rgba(255,90,20,0.3);">'
        f"{badge}{price_line}{trial_line}{code_line}</td></tr></table>"
    )


def cta(ctx: "DripContext", label: str) -> str:
    """Bulletproof full-width button. bgcolor + block <a> so Outlook keeps the width."""
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="width:100%;border-collapse:collapse;"><tr>'
        f'<td align="center" bgcolor="{ORANGE}" '
        f'style="background:{ORANGE};border-radius:14px;padding:0;">'
        f'<a href="{_attr(ctx.cta_url)}" style="display:block;width:100%;box-sizing:border-box;'
        f'text-align:center;background:{ORANGE};color:{CTA_TEXT};text-decoration:none;'
        f'font-weight:800;font-size:17px;line-height:1.25;padding:18px 28px;'
        f'border-radius:14px;letter-spacing:-0.2px;">{esc(label)}</a>'
        f"</td></tr></table>"
    )


def _terms(ctx: "DripContext") -> str:
    terms = ctx.offer.terms
    if not terms:
        return ""
    return (
        f'<p style="margin:12px 0 0 0;font-size:12px;line-height:1.6;color:{TEXT_MUTED};'
        f'text-align:center;">{esc(terms)}</p>'
    )


# ---------------------------------------------------------------------------
# Footer — unsubscribe is mandatory on every marketing send
# ---------------------------------------------------------------------------

def _footer(ctx: "DripContext") -> str:
    unsub = _attr(ctx.unsubscribe_url)
    return f"""
        <tr>
          <td align="center" style="padding:30px 32px 34px 32px;border-top:1px solid {BORDER};">
            <table role="presentation" cellpadding="0" cellspacing="0" align="center"
                   style="margin:0 auto 14px auto;border-collapse:collapse;">
              <tr><td align="center" style="padding:0;">
                <img src="{_attr(FOOTER_LOGO_URL)}" width="96" alt="FitFo"
                     style="display:block;border:0;outline:none;text-decoration:none;
                            height:auto;width:96px;" />
              </td></tr>
            </table>
            <p style="margin:0 0 10px 0;font-size:12px;line-height:1.6;color:{TEXT_MUTED};text-align:center;">
              You're getting this because you asked us about coaching at
              <a href="{_attr(SITE)}" style="color:{TEXT_MUTED};text-decoration:underline;">fitfo.app</a>.
            </p>
            <p style="margin:0;font-size:12px;line-height:1.6;color:{TEXT_MUTED};text-align:center;">
              <a href="{unsub}" style="color:{TEXT_MUTED};text-decoration:underline;font-weight:700;">Unsubscribe</a>
              &nbsp;·&nbsp; One click, and we stop. No hard feelings.
            </p>
          </td>
        </tr>"""


# ---------------------------------------------------------------------------
# The page
# ---------------------------------------------------------------------------

def _preheader(text: str) -> str:
    """Inbox preview text, hidden in the body. The whitespace run stops Gmail
    from pulling the footer in after a short preheader."""
    return (
        f'<div style="display:none;font-size:1px;color:{BG};line-height:1px;'
        f'max-height:0;max-width:0;opacity:0;overflow:hidden;">{esc(text)}'
        f'{"&#847;&zwnj;&nbsp;" * 60}</div>'
    )


def render(
    ctx: "DripContext",
    *,
    eyebrow: str,
    headline: str,
    body_html: str,
    cta_label: str,
    preheader: str,
    post_cta_html: str = "",
) -> str:
    """Assemble one drip email.

    The offer terms and the unsubscribe footer are appended automatically — a day
    module cannot forget them.
    """
    hero = ""
    if ctx.coach_photo_url and ctx.show_hero:
        hero = (
            f'<tr><td style="padding:0;line-height:0;font-size:0;">'
            f'<img src="{_attr(ctx.coach_photo_url)}" width="560" alt="{_attr(ctx.coach_name)}" '
            f'style="display:block;width:100%;max-width:560px;height:220px;object-fit:cover;'
            f'object-position:center 25%;border:0;outline:none;text-decoration:none;" />'
            f"</td></tr>"
        )

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <meta name="color-scheme" content="dark"/>
  <meta name="supported-color-schemes" content="dark"/>
  <title>{esc(headline)}</title>
</head>
<body style="margin:0;padding:0;background:{BG};font-family:{_FONT};">
  {_preheader(preheader)}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{BG};padding:28px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="width:100%;max-width:560px;background:{CARD};border-radius:20px;overflow:hidden;border:1px solid {BORDER};">
        <tr><td style="height:4px;background:linear-gradient(90deg,{ORANGE},{ORANGE_BRIGHT});font-size:0;line-height:0;">&nbsp;</td></tr>
        {hero}
        <tr><td align="center" style="padding:30px 32px 0 32px;">
          <img src="{_attr(LOGO_URL)}" width="64" alt="FitFo"
               style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;height:auto;width:64px;" />
        </td></tr>
        <tr><td style="padding:22px 32px 0 32px;">
          <p style="margin:0;font-size:11px;font-weight:800;letter-spacing:0.18em;
                    text-transform:uppercase;color:{ORANGE_BRIGHT};">{esc(eyebrow)}</p>
          <h1 style="margin:10px 0 20px 0;font-size:30px;line-height:1.15;font-weight:800;
                     letter-spacing:-0.035em;color:{TEXT};">{esc(headline)}</h1>
        </td></tr>
        <tr><td style="padding:{_PAD};">{body_html}</td></tr>
        <tr><td style="padding:8px 32px 0 32px;">{cta(ctx, cta_label)}{_terms(ctx)}</td></tr>
        {f'<tr><td style="padding:20px 32px 0 32px;">{post_cta_html}</td></tr>' if post_cta_html else ""}
        <tr><td style="height:30px;font-size:0;line-height:0;">&nbsp;</td></tr>
        {_footer(ctx)}
      </table>
    </td></tr>
  </table>
</body></html>"""


def plain_text(
    ctx: "DripContext",
    *,
    headline: str,
    paragraphs: Iterable[str],
    cta_label: str,
    sign_off: str = "Let's get to work,",
) -> str:
    """Plain-text alternative. Required: text/plain-only clients and spam filters
    both penalise an HTML-only marketing send."""
    lines = [headline, ""]
    lines.extend(p for para in paragraphs for p in (para, ""))
    if ctx.offer.has_offer and ctx.offer.badge:
        lines += [ctx.offer.badge.title(), ""]
    lines += [f"{cta_label}: {ctx.cta_url}", ""]
    if ctx.offer.terms:
        lines += [ctx.offer.terms, ""]
    lines += [sign_off, ctx.coach_name, ctx.brand_name, "", "---",
              f"Unsubscribe: {ctx.unsubscribe_url}"]
    return "\n".join(lines)
