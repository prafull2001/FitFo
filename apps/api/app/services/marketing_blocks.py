"""Block document -> email-safe HTML. The renderer behind the visual editor.

A step's content is a JSON array of typed blocks (``marketing_campaign_steps.
blocks``). The editor manipulates that array; this module turns it into the
HTML that actually ships. There is exactly one renderer, and the dashboard's
live preview calls it over HTTP rather than reimplementing it in TypeScript —
a second renderer is a second thing to drift, and "the preview lied" is the one
bug a non-technical editor cannot diagnose.

Output targets 2003-era email HTML on purpose: nested tables, inline styles,
no flexbox, no external CSS, ``bgcolor`` attributes alongside ``style``. Gmail
strips ``<style>`` blocks in some clients and Outlook's Word renderer ignores
most of CSS layout, so anything cleverer looks broken somewhere.

Untrusted input is treated as untrusted: every text field is HTML-escaped, and
rich-text spans go through a whitelist sanitizer (:func:`sanitize_inline`)
rather than being passed through. A campaign editor is a person we trust, but
contact attributes interpolated into merge tags are not.
"""

from __future__ import annotations

import html
import re
from typing import Any, Dict, Iterable, List, Optional, Tuple

# ---------------------------------------------------------------------------
# Theme
# ---------------------------------------------------------------------------

DEFAULT_THEME: Dict[str, Any] = {
    "background": "#f4f4f5",
    "content_background": "#ffffff",
    "text_color": "#18181b",
    "muted_color": "#71717a",
    "accent": "#ff5a14",
    "button_text_color": "#ffffff",
    "font_family": (
        "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"
    ),
    "content_width": 600,
    "radius": 14,
    "padding": 32,
}

BLOCK_TYPES = (
    "heading",
    "text",
    "image",
    "button",
    "divider",
    "spacer",
    "list",
    "quote",
    "callout",
    "promo",
    "columns",
    "social",
    "video",
    "html",
)

# Inline tags a rich-text field may keep. Everything else is escaped away.
_ALLOWED_INLINE = {"b", "strong", "i", "em", "u", "s", "br", "a", "span", "code"}
_ALLOWED_ATTRS = {"a": {"href", "target", "rel"}, "span": {"style"}}
# Only colour/weight/size on spans — no positioning, no urls, no expressions.
_SAFE_STYLE_RE = re.compile(
    r"^\s*(color|background-color|font-weight|font-style|font-size|text-decoration)\s*:"
    r"\s*[#a-zA-Z0-9 ,.()%-]+\s*$"
)
_TAG_RE = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^<>]*?)?)/?>")
_ATTR_RE = re.compile(r"([a-zA-Z-]+)\s*=\s*\"([^\"]*)\"|([a-zA-Z-]+)\s*=\s*'([^']*)'")
_URL_SAFE_RE = re.compile(r"^(https?://|mailto:|tel:|\{\{)", re.IGNORECASE)


def _esc(value: Any) -> str:
    return html.escape(str(value if value is not None else ""), quote=True)


def _safe_url(raw: Any) -> str:
    """Allow only http(s)/mailto/tel, or an unresolved merge tag.

    A ``javascript:`` href in an email is harmless in most clients but not all,
    and the same block document is rendered into the dashboard preview iframe
    where it very much is not harmless.
    """
    value = str(raw or "").strip()
    if not value or not _URL_SAFE_RE.match(value):
        return ""
    return _esc(value)


def sanitize_inline(raw: Any) -> str:
    """Keep a small set of inline tags, escape everything else.

    The editor's rich-text fields produce ``<b>``/``<em>``/``<a>``; anything
    else in the string (a pasted ``<script>``, a stray ``<div>``) becomes
    visible text instead of markup.
    """
    text = str(raw or "")
    out: List[str] = []
    cursor = 0
    for match in _TAG_RE.finditer(text):
        out.append(_esc(text[cursor : match.start()]))
        cursor = match.end()
        closing, tag, attrs_raw = match.group(1), match.group(2).lower(), match.group(3) or ""
        if tag not in _ALLOWED_INLINE:
            # Drop the tag entirely rather than escaping it — a pasted
            # <div> should not print as literal "<div>" in the email.
            continue
        if closing:
            out.append(f"</{tag}>")
            continue
        if tag == "br":
            out.append("<br />")
            continue
        kept: List[str] = []
        allowed = _ALLOWED_ATTRS.get(tag, set())
        for m in _ATTR_RE.finditer(attrs_raw):
            name = (m.group(1) or m.group(3) or "").lower()
            value = m.group(2) if m.group(2) is not None else (m.group(4) or "")
            if name not in allowed:
                continue
            if name == "href":
                safe = _safe_url(value)
                if not safe:
                    continue
                kept.append(f'href="{safe}"')
            elif name == "style":
                if _SAFE_STYLE_RE.match(value):
                    kept.append(f'style="{_esc(value)}"')
            else:
                kept.append(f'{name}="{_esc(value)}"')
        if tag == "a":
            if not any(a.startswith("href=") for a in kept):
                continue
            kept.append('target="_blank"')
            kept.append('rel="noopener noreferrer"')
        out.append(f"<{tag}{(' ' + ' '.join(kept)) if kept else ''}>")
    out.append(_esc(text[cursor:]))
    return "".join(out)


def _theme(overrides: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    theme = dict(DEFAULT_THEME)
    for key, value in (overrides or {}).items():
        if key in DEFAULT_THEME and value not in (None, ""):
            theme[key] = value
    return theme


def _align(value: Any, default: str = "left") -> str:
    value = str(value or "").lower()
    return value if value in ("left", "center", "right") else default


def _px(value: Any, default: int) -> int:
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return default


# ---------------------------------------------------------------------------
# Merge tags
# ---------------------------------------------------------------------------

_MERGE_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}")

# Tags the editor advertises in its insert menu. ``fallback`` is what shows
# when a contact has no value — never an empty hole in a sentence.
MERGE_TAGS: Tuple[Dict[str, str], ...] = (
    {"tag": "first_name", "label": "First name", "fallback": "there"},
    {"tag": "full_name", "label": "Full name", "fallback": "there"},
    {"tag": "email", "label": "Email address", "fallback": ""},
    {"tag": "coach_name", "label": "Coach name", "fallback": "your coach"},
    {"tag": "brand_name", "label": "Brand name", "fallback": "FitFo"},
    {"tag": "coach_photo", "label": "Coach photo URL", "fallback": ""},
    {"tag": "promo_code", "label": "Promo code", "fallback": ""},
    {"tag": "discount", "label": "Discount (e.g. 25%)", "fallback": ""},
    {"tag": "trial_days", "label": "Trial length in days", "fallback": ""},
    {"tag": "price", "label": "List price (e.g. $124.99)", "fallback": ""},
    {"tag": "discounted_price", "label": "Price after this step's discount", "fallback": ""},
    {"tag": "cta_url", "label": "Call-to-action link", "fallback": ""},
    {"tag": "unsubscribe_url", "label": "Unsubscribe link", "fallback": ""},
    {"tag": "preferences_url", "label": "Email preferences link", "fallback": ""},
    {"tag": "step_number", "label": "Step number", "fallback": ""},
    {"tag": "campaign_name", "label": "Campaign name", "fallback": ""},
)

_FALLBACKS = {t["tag"]: t["fallback"] for t in MERGE_TAGS}


def apply_merge_tags(text: Any, context: Dict[str, Any]) -> str:
    """Replace ``{{tag}}`` with its value, or the tag's documented fallback.

    ``contact.<key>`` reads the contact's free-form attributes, so a campaign
    can personalise on anything an import happened to carry.
    """
    raw = str(text if text is not None else "")
    if "{{" not in raw:
        return raw

    attributes = context.get("attributes") or {}

    def _replace(match: "re.Match[str]") -> str:
        key = match.group(1)
        if key.startswith("contact."):
            value = attributes.get(key.split(".", 1)[1])
        else:
            value = context.get(key)
        if value in (None, ""):
            return str(_FALLBACKS.get(key, ""))
        return str(value)

    return _MERGE_RE.sub(_replace, raw)


def _merge_blocks(blocks: Any, context: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Apply merge tags to every string in a block document."""

    def walk(node: Any) -> Any:
        if isinstance(node, str):
            return apply_merge_tags(node, context)
        if isinstance(node, list):
            return [walk(item) for item in node]
        if isinstance(node, dict):
            return {key: walk(value) for key, value in node.items()}
        return node

    merged = walk(blocks if isinstance(blocks, list) else [])
    return [b for b in merged if isinstance(b, dict)]


# ---------------------------------------------------------------------------
# Individual block renderers
# ---------------------------------------------------------------------------

def _cell(content: str, *, padding: str = "0 0 20px") -> str:
    return f'<tr><td style="padding:{padding}">{content}</td></tr>'


def _render_heading(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    level = min(max(_px(block.get("level"), 2), 1), 3)
    size = _px(block.get("size"), {1: 30, 2: 24, 3: 19}[level])
    color = _esc(block.get("color") or theme["text_color"])
    align = _align(block.get("align"))
    return _cell(
        f'<h{level} style="margin:0;font-family:{theme["font_family"]};font-size:{size}px;'
        f'line-height:1.25;font-weight:800;color:{color};text-align:{align}">'
        f"{sanitize_inline(block.get('text'))}</h{level}>",
        padding="0 0 14px",
    )


def _render_text(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    size = _px(block.get("size"), 16)
    color = _esc(block.get("color") or theme["text_color"])
    align = _align(block.get("align"))
    raw = block.get("html") if block.get("html") is not None else block.get("text")
    paragraphs = [p for p in str(raw or "").split("\n") if p.strip()] or [""]
    body = "".join(
        f'<p style="margin:0 0 12px;font-family:{theme["font_family"]};font-size:{size}px;'
        f'line-height:1.6;color:{color};text-align:{align}">{sanitize_inline(p)}</p>'
        for p in paragraphs
    )
    return _cell(body, padding="0 0 8px")


def _render_image(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    # ``url`` has already been through _merge_blocks by the time a block
    # reaches any renderer (see render_html), so a ``{{coach_photo}}`` url has
    # already become a real photo URL or the tag's documented empty fallback —
    # never the literal "{{coach_photo}}" text. That ordering is what lets a
    # coach with no photo on file drop this block entirely instead of leaving
    # a broken-image icon or an empty box: _safe_url("") is "", and an empty
    # src renders nothing at all.
    src = _safe_url(block.get("url"))
    if not src:
        return ""
    align = _align(block.get("align"), "center")
    width_pct = min(max(_px(block.get("width_pct"), 100), 10), 100)
    radius = _px(block.get("radius"), theme["radius"])
    img = (
        f'<img src="{src}" alt="{_esc(block.get("alt") or "")}" '
        f'width="{int(theme["content_width"] * width_pct / 100)}" '
        f'style="display:block;width:{width_pct}%;max-width:100%;height:auto;border:0;'
        f'border-radius:{radius}px;margin:{"0 auto" if align == "center" else "0"}" />'
    )
    link = _safe_url(block.get("link_url"))
    if link:
        img = f'<a href="{link}" target="_blank" rel="noopener noreferrer">{img}</a>'
    return _cell(f'<div style="text-align:{align}">{img}</div>')


def _render_button(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    href = _safe_url(block.get("url"))
    label = sanitize_inline(block.get("label") or "Open")
    if not href:
        return ""
    align = _align(block.get("align"), "center")
    bg = _esc(block.get("background") or theme["accent"])
    color = _esc(block.get("color") or theme["button_text_color"])
    radius = _px(block.get("radius"), 999)
    full = bool(block.get("full_width"))
    # bgcolor as an attribute as well as CSS: Outlook drops background-color on
    # <a> but honours it on the table cell.
    return _cell(
        f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" '
        f'style="{"width:100%;" if full else ""}margin:{"0 auto" if align == "center" else "0"}">'
        f'<tr><td bgcolor="{bg}" align="center" style="background:{bg};border-radius:{radius}px">'
        f'<a href="{href}" target="_blank" rel="noopener noreferrer" '
        f'style="display:block;padding:14px 30px;font-family:{theme["font_family"]};'
        f'font-size:16px;font-weight:700;color:{color};text-decoration:none">{label}</a>'
        f"</td></tr></table>",
        padding="6px 0 20px",
    )


def _render_divider(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    color = _esc(block.get("color") or "#e4e4e7")
    thickness = min(_px(block.get("thickness"), 1), 10)
    return _cell(
        f'<div style="border-top:{thickness}px solid {color};font-size:0;line-height:0">&nbsp;</div>',
        padding="8px 0 20px",
    )


def _render_spacer(block: Dict[str, Any], _theme_: Dict[str, Any]) -> str:
    height = min(_px(block.get("height"), 24), 200)
    return (
        f'<tr><td style="height:{height}px;line-height:{height}px;font-size:0">&nbsp;</td></tr>'
    )


_LIST_MARKERS = {"bullet": "&bull;", "check": "&#10003;", "cross": "&#10007;", "arrow": "&rarr;"}


def _render_list(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    items = [i for i in (block.get("items") or []) if str(i).strip()]
    if not items:
        return ""
    style = str(block.get("style") or "bullet").lower()
    color = _esc(block.get("color") or theme["text_color"])
    accent = _esc(block.get("marker_color") or theme["accent"])
    size = _px(block.get("size"), 16)
    rows: List[str] = []
    for index, item in enumerate(items, start=1):
        marker = (
            f"{index}." if style == "number" else _LIST_MARKERS.get(style, _LIST_MARKERS["bullet"])
        )
        rows.append(
            '<tr>'
            f'<td valign="top" style="width:24px;padding:0 8px 10px 0;font-family:{theme["font_family"]};'
            f'font-size:{size}px;line-height:1.6;color:{accent};font-weight:700">{marker}</td>'
            f'<td valign="top" style="padding:0 0 10px;font-family:{theme["font_family"]};'
            f'font-size:{size}px;line-height:1.6;color:{color}">{sanitize_inline(item)}</td>'
            "</tr>"
        )
    return _cell(
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" '
        f'style="width:100%">{"".join(rows)}</table>'
    )


def _render_quote(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    text = sanitize_inline(block.get("text"))
    if not text:
        return ""
    author = sanitize_inline(block.get("author"))
    accent = _esc(block.get("accent") or theme["accent"])
    author_html = (
        f'<p style="margin:10px 0 0;font-family:{theme["font_family"]};font-size:14px;'
        f'color:{_esc(theme["muted_color"])}">— {author}</p>'
        if author
        else ""
    )
    return _cell(
        f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%">'
        f'<tr><td style="border-left:3px solid {accent};padding:2px 0 2px 16px">'
        f'<p style="margin:0;font-family:{theme["font_family"]};font-size:17px;line-height:1.55;'
        f'font-style:italic;color:{_esc(theme["text_color"])}">{text}</p>{author_html}'
        "</td></tr></table>"
    )


def _render_callout(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    text = sanitize_inline(block.get("text"))
    if not text:
        return ""
    bg = _esc(block.get("background") or "#fff4ed")
    border = _esc(block.get("border") or theme["accent"])
    title = sanitize_inline(block.get("title"))
    title_html = (
        f'<p style="margin:0 0 6px;font-family:{theme["font_family"]};font-size:13px;'
        f'font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:{border}">{title}</p>'
        if title
        else ""
    )
    return _cell(
        f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%">'
        f'<tr><td bgcolor="{bg}" style="background:{bg};border-radius:{_px(theme["radius"], 14)}px;'
        f'padding:18px 20px">{title_html}'
        f'<p style="margin:0;font-family:{theme["font_family"]};font-size:15px;line-height:1.6;'
        f'color:{_esc(theme["text_color"])}">{text}</p></td></tr></table>'
    )


def _render_promo(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    """The offer card. Renders nothing when the step carries no offer.

    The code/discount come in through merge tags, so a step whose promo mode is
    'none' resolves them to empty and this block silently disappears rather
    than advertising a blank coupon.
    """
    code = str(block.get("code") or "").strip()
    headline = sanitize_inline(block.get("headline") or "")
    terms = sanitize_inline(block.get("terms") or "")
    if not code and not headline:
        return ""
    accent = _esc(block.get("accent") or theme["accent"])

    # Optional price line, the migrated old drip's "$124.99 -> $93.74 first
    # month" card. Off by default (``show_price`` unset) so every promo block
    # that predates this feature renders exactly as before. ``price`` and
    # ``discounted_price`` are ordinary block fields, filled in by the editor
    # with the {{price}}/{{discounted_price}} merge tags — like ``code`` above,
    # they arrive here already resolved to real dollar strings, because merge
    # tags are applied to the whole block document before any block renders
    # (see _merge_blocks). No discount (the two strings match) drops the
    # strike-through rather than showing the same price crossed out against
    # itself.
    price_html = ""
    if block.get("show_price"):
        full_price = str(block.get("price") or "").strip()
        discounted_price = str(block.get("discounted_price") or "").strip()
        if discounted_price and full_price and full_price != discounted_price:
            price_html = (
                f'<p style="margin:10px 0 12px;font-family:{theme["font_family"]};font-size:15px;'
                f'line-height:1.5;color:{_esc(theme["muted_color"])}">'
                f'<span style="text-decoration:line-through;color:{_esc(theme["muted_color"])}">'
                f"{_esc(full_price)}</span>&nbsp;&nbsp;"
                f'<span style="font-size:26px;font-weight:800;letter-spacing:-.02em;'
                f'color:{_esc(theme["text_color"])}">{_esc(discounted_price)}</span>'
                f'<span style="color:{_esc(theme["muted_color"])};font-size:13px;"> first month</span></p>'
            )
        elif discounted_price:
            price_html = (
                f'<p style="margin:10px 0 12px;font-family:{theme["font_family"]};font-size:26px;'
                f'font-weight:800;letter-spacing:-.02em;color:{_esc(theme["text_color"])}">'
                f"{_esc(discounted_price)}</p>"
            )

    code_html = (
        f'<div style="margin:12px 0 0;padding:14px 18px;border:2px dashed {accent};'
        f'border-radius:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;'
        f'font-size:22px;font-weight:800;letter-spacing:.12em;color:{accent}">{_esc(code)}</div>'
        if code
        else ""
    )
    terms_html = (
        f'<p style="margin:12px 0 0;font-family:{theme["font_family"]};font-size:12px;'
        f'line-height:1.5;color:{_esc(theme["muted_color"])}">{terms}</p>'
        if terms
        else ""
    )
    return _cell(
        f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%">'
        f'<tr><td align="center" bgcolor="#fafafa" style="background:#fafafa;'
        f'border-radius:{_px(theme["radius"], 14)}px;padding:22px">'
        f'<p style="margin:0;font-family:{theme["font_family"]};font-size:17px;font-weight:700;'
        f'color:{_esc(theme["text_color"])}">{headline}</p>{price_html}{code_html}{terms_html}'
        "</td></tr></table>"
    )


def _render_social(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    links = [l for l in (block.get("links") or []) if isinstance(l, dict)]
    cells: List[str] = []
    for link in links:
        href = _safe_url(link.get("url"))
        label = sanitize_inline(link.get("label") or link.get("platform") or "")
        if not href or not label:
            continue
        cells.append(
            f'<td style="padding:0 10px"><a href="{href}" target="_blank" rel="noopener noreferrer" '
            f'style="font-family:{theme["font_family"]};font-size:13px;font-weight:600;'
            f'color:{_esc(theme["muted_color"])};text-decoration:none">{label}</a></td>'
        )
    if not cells:
        return ""
    return _cell(
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" '
        f'style="margin:0 auto"><tr>{"".join(cells)}</tr></table>'
    )


def _render_video(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    """A thumbnail that links out. Email clients do not play embedded video."""
    thumb = _safe_url(block.get("thumbnail_url"))
    href = _safe_url(block.get("url"))
    if not thumb or not href:
        return ""
    return _render_image(
        {
            "url": block.get("thumbnail_url"),
            "link_url": block.get("url"),
            "alt": block.get("alt") or "Watch the video",
            "width_pct": block.get("width_pct", 100),
            "radius": block.get("radius"),
        },
        theme,
    )


def _render_columns(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    """Two side-by-side stacks that collapse on narrow screens.

    Uses aligned tables rather than floats: it is the only two-column pattern
    that survives Outlook, and the ``width:100%`` fallback in the media query
    is what makes it stack on a phone.
    """
    columns = [c for c in (block.get("columns") or []) if isinstance(c, list)][:2]
    if not columns:
        return ""
    if len(columns) == 1:
        columns.append([])
    gap = _px(block.get("gap"), 16)
    col_width = int((theme["content_width"] - 2 * theme["padding"] - gap) / 2)
    rendered = []
    for index, column in enumerate(columns):
        inner = "".join(_render_block(b, theme) for b in column if isinstance(b, dict))
        rendered.append(
            f'<td class="ff-col" valign="top" width="{col_width}" '
            f'style="width:{col_width}px;{"padding-right:" + str(gap) + "px" if index == 0 else ""}">'
            f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" '
            f'style="width:100%">{inner}</table></td>'
        )
    return _cell(
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" '
        f'style="width:100%"><tr>{"".join(rendered)}</tr></table>'
    )


def _render_html(block: Dict[str, Any], _theme_: Dict[str, Any]) -> str:
    """Raw HTML escape hatch.

    Deliberately unsanitised: this block only exists because somebody chose
    "advanced" in the editor, and half-sanitising hand-written email HTML makes
    it silently broken instead of obviously theirs. It is never populated from
    contact data.
    """
    raw = str(block.get("html") or "").strip()
    return _cell(raw) if raw else ""


_RENDERERS = {
    "heading": _render_heading,
    "text": _render_text,
    "image": _render_image,
    "button": _render_button,
    "divider": _render_divider,
    "spacer": _render_spacer,
    "list": _render_list,
    "quote": _render_quote,
    "callout": _render_callout,
    "promo": _render_promo,
    "columns": _render_columns,
    "social": _render_social,
    "video": _render_video,
    "html": _render_html,
}


def _render_block(block: Dict[str, Any], theme: Dict[str, Any]) -> str:
    if block.get("hidden"):
        return ""
    renderer = _RENDERERS.get(str(block.get("type") or "").lower())
    if renderer is None:
        return ""
    try:
        return renderer(block, theme)
    except Exception:  # pragma: no cover - a bad block must not kill a send
        return ""


# ---------------------------------------------------------------------------
# Document rendering
# ---------------------------------------------------------------------------

def render_html(
    blocks: Any,
    *,
    theme: Optional[Dict[str, Any]] = None,
    context: Optional[Dict[str, Any]] = None,
    preheader: Optional[str] = None,
    footer_html: Optional[str] = None,
) -> str:
    """Full email document for a block array."""
    ctx = dict(context or {})
    resolved = _theme(theme)
    document = _merge_blocks(blocks, ctx)
    body = "".join(_render_block(block, resolved) for block in document)

    preheader_text = apply_merge_tags(preheader or "", ctx).strip()
    # Hidden preview text, padded so the client does not pull body copy in
    # after it.
    preheader_html = (
        '<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;'
        'font-size:1px;line-height:1px;color:#ffffff;opacity:0">'
        f'{_esc(preheader_text)}{"&#8199;&#65279;&#847; " * 60}</div>'
        if preheader_text
        else ""
    )

    width = _px(resolved["content_width"], 600)
    padding = _px(resolved["padding"], 32)
    return (
        '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" '
        '"http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">'
        '<html xmlns="http://www.w3.org/1999/xhtml"><head>'
        '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />'
        '<meta name="viewport" content="width=device-width, initial-scale=1" />'
        '<meta name="x-apple-disable-message-reformatting" />'
        "<style>"
        "@media only screen and (max-width:620px){"
        ".ff-wrap{width:100%!important}"
        ".ff-col{display:block!important;width:100%!important;padding-right:0!important}"
        "}"
        "</style></head>"
        f'<body style="margin:0;padding:0;background:{_esc(resolved["background"])}">'
        f"{preheader_html}"
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" '
        f'width="100%" bgcolor="{_esc(resolved["background"])}" '
        f'style="background:{_esc(resolved["background"])}">'
        '<tr><td align="center" style="padding:24px 12px">'
        f'<table role="presentation" class="ff-wrap" cellpadding="0" cellspacing="0" border="0" '
        f'width="{width}" style="width:{width}px;max-width:100%">'
        f'<tr><td bgcolor="{_esc(resolved["content_background"])}" '
        f'style="background:{_esc(resolved["content_background"])};'
        f'border-radius:{_px(resolved["radius"], 14)}px;padding:{padding}px">'
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%">'
        f"{body}"
        "</table></td></tr>"
        f"{footer_html or ''}"
        "</table></td></tr></table></body></html>"
    )


def render_footer(
    *,
    theme: Optional[Dict[str, Any]] = None,
    unsubscribe_url: str,
    preferences_url: Optional[str] = None,
    sender_line: Optional[str] = None,
    reason_line: Optional[str] = None,
) -> str:
    """The compliance footer, appended by the sender rather than the editor.

    CAN-SPAM requires a working unsubscribe and a physical/sender identity on
    every marketing email, so this is not an editable block — a user cannot
    delete it by dragging it out of the canvas.
    """
    resolved = _theme(theme)
    prefs = (
        f' &nbsp;·&nbsp; <a href="{_safe_url(preferences_url)}" '
        f'style="color:{_esc(resolved["muted_color"])}">Email preferences</a>'
        if preferences_url
        else ""
    )
    reason = _esc(
        reason_line
        or "You are receiving this because you asked us about coaching."
    )
    sender = _esc(sender_line or "FitFo")
    return (
        f'<tr><td style="padding:20px 8px 0">'
        f'<p style="margin:0;font-family:{resolved["font_family"]};font-size:12px;'
        f'line-height:1.6;color:{_esc(resolved["muted_color"])};text-align:center">'
        f"{reason}<br />{sender}<br />"
        f'<a href="{_safe_url(unsubscribe_url)}" '
        f'style="color:{_esc(resolved["muted_color"])}">Unsubscribe</a>{prefs}'
        "</p></td></tr>"
    )


def render_text(blocks: Any, *, context: Optional[Dict[str, Any]] = None) -> str:
    """Plain-text alternative derived from the same document.

    Sent as the ``text/plain`` part. Its absence is a measurable spam signal,
    and deriving it means it can never fall out of sync with the HTML.
    """
    ctx = dict(context or {})
    lines: List[str] = []

    def emit(block: Dict[str, Any]) -> None:
        kind = str(block.get("type") or "").lower()
        if block.get("hidden"):
            return
        if kind == "heading":
            lines.extend([_plain(block.get("text")), ""])
        elif kind == "text":
            raw = block.get("html") if block.get("html") is not None else block.get("text")
            for part in str(raw or "").split("\n"):
                if part.strip():
                    lines.append(_plain(part))
            lines.append("")
        elif kind == "list":
            for index, item in enumerate(block.get("items") or [], start=1):
                marker = f"{index}." if str(block.get("style")) == "number" else "-"
                lines.append(f"{marker} {_plain(item)}")
            lines.append("")
        elif kind == "quote":
            lines.extend([f'"{_plain(block.get("text"))}"', ""])
        elif kind == "callout":
            title = _plain(block.get("title"))
            lines.extend([f"{title}: {_plain(block.get('text'))}" if title else _plain(block.get("text")), ""])
        elif kind == "button":
            label = _plain(block.get("label") or "Open")
            url = str(block.get("url") or "").strip()
            if url:
                lines.extend([f"{label}: {url}", ""])
        elif kind == "promo":
            code = str(block.get("code") or "").strip()
            headline = _plain(block.get("headline"))
            if headline:
                lines.append(headline)
            if code:
                lines.append(f"Code: {code}")
            terms = _plain(block.get("terms"))
            if terms:
                lines.append(terms)
            lines.append("")
        elif kind == "image":
            alt = _plain(block.get("alt"))
            if alt:
                lines.extend([f"[{alt}]", ""])
        elif kind == "video":
            url = str(block.get("url") or "").strip()
            if url:
                lines.extend([f"Watch: {url}", ""])
        elif kind == "divider":
            lines.extend(["---", ""])
        elif kind == "columns":
            for column in block.get("columns") or []:
                for inner in column if isinstance(column, list) else []:
                    if isinstance(inner, dict):
                        emit(inner)

    for block in _merge_blocks(blocks, ctx):
        emit(block)

    text = "\n".join(lines)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


_TAG_STRIP_RE = re.compile(r"<[^>]+>")


def _plain(value: Any) -> str:
    return html.unescape(_TAG_STRIP_RE.sub("", str(value or ""))).strip()


# ---------------------------------------------------------------------------
# Link extraction / rewriting
# ---------------------------------------------------------------------------

_HREF_RE = re.compile(r'href\s*=\s*"([^"]+)"', re.IGNORECASE)


def extract_links(html_doc: str) -> List[str]:
    """Every trackable destination in a rendered document, in order.

    Skips ``mailto:``/``tel:`` (nothing to measure) and anything already
    pointing at our own tracking endpoints (rewriting twice would produce a
    redirect loop).
    """
    seen: List[str] = []
    for match in _HREF_RE.finditer(html_doc or ""):
        url = html.unescape(match.group(1)).strip()
        low = url.lower()
        if not low.startswith(("http://", "https://")):
            continue
        if "/m/c/" in low or "/m/u/" in low or "/m/o/" in low:
            continue
        if url not in seen:
            seen.append(url)
    return seen


def rewrite_links(html_doc: str, mapping: Dict[str, str]) -> str:
    """Swap each original href for its tracked equivalent."""
    if not mapping:
        return html_doc

    def _sub(match: "re.Match[str]") -> str:
        original = html.unescape(match.group(1)).strip()
        replacement = mapping.get(original)
        return f'href="{html.escape(replacement, quote=True)}"' if replacement else match.group(0)

    return _HREF_RE.sub(_sub, html_doc or "")


def inject_open_pixel(html_doc: str, pixel_url: str) -> str:
    """Append the tracking pixel just before ``</body>``."""
    if not pixel_url:
        return html_doc
    pixel = (
        f'<img src="{html.escape(pixel_url, quote=True)}" width="1" height="1" alt="" '
        'style="display:block;width:1px;height:1px;border:0;opacity:0" />'
    )
    if "</body>" in html_doc:
        return html_doc.replace("</body>", f"{pixel}</body>", 1)
    return html_doc + pixel


# ---------------------------------------------------------------------------
# Validation + starter documents
# ---------------------------------------------------------------------------

def validate_blocks(blocks: Any) -> List[Dict[str, Any]]:
    """Coerce an editor payload into a storable document, or explain why not."""
    if blocks is None:
        return []
    if not isinstance(blocks, list):
        raise ValueError("Blocks must be a list.")
    if len(blocks) > 200:
        raise ValueError("A message can hold at most 200 blocks.")
    cleaned: List[Dict[str, Any]] = []
    for index, block in enumerate(blocks):
        if not isinstance(block, dict):
            raise ValueError(f"Block {index + 1} is not an object.")
        kind = str(block.get("type") or "").lower()
        if kind not in BLOCK_TYPES:
            raise ValueError(
                f"Block {index + 1} has unknown type {kind!r}. "
                f"Valid types: {', '.join(BLOCK_TYPES)}."
            )
        cleaned.append({**block, "type": kind})
    return cleaned


def starter_blocks(*, headline: str, body: str, cta_label: str = "See coaching") -> List[Dict[str, Any]]:
    """The document a brand-new step opens with, so the canvas is never blank."""
    return [
        {"type": "heading", "text": headline, "level": 2},
        {"type": "text", "text": body},
        {"type": "promo", "headline": "{{discount}} off your first month", "code": "{{promo_code}}"},
        {"type": "button", "label": cta_label, "url": "{{cta_url}}"},
    ]
