"""The 31-day lead-nurture arc, as editable content rather than code.

This is the same sequence that used to live in ``app/services/drip_days/``, one
hand-written Python module per email. That version could only be changed by a
deploy, which is the reason this package exists: here each day is plain data,
and the seeder turns it into ``marketing_campaign_steps`` rows that the visual
editor at /admin/campaigns can open, rewrite and reorder.

Nothing in here renders HTML. An entry is converted to a block document by
:func:`app.services.marketing_templates.build_email_blocks`, and the engine's
own renderer (``marketing_blocks.render_html``) turns blocks into email. Keeping
one renderer for every campaign is the point: a "drip" is no longer a special
kind of email, just a campaign that happens to have 31 steps.

Entry schema (all copy may contain merge tags)::

    {
        "day": 1,                      # 1..31, unique, matches step_index
        "subject": "...",              # <= 52 chars, lowercase-ish, no emoji
        "preheader": "...",            # <= 90 chars, adds info, never repeats the subject
        "headline": "...",             # the <h2> that opens the email
        "body": ["...", ...],          # paragraphs before any list/callout
        "bullets": ["...", ...],       # optional, rendered as a check list
        "callout": {"title": "...", "text": "..."},   # optional
        "quote": {"text": "...", "author": "..."},    # optional
        "closing": ["...", ...],       # optional paragraphs after the feature block
        "cta": "See the plan",         # button label, <= 26 chars
    }

Available merge tags: ``{{first_name}} {{full_name}} {{email}} {{coach_name}}
{{brand_name}} {{promo_code}} {{discount}} {{trial_days}} {{cta_url}}
{{price}} {{discounted_price}} {{coach_photo}} {{unsubscribe_url}}
{{preferences_url}} {{step_number}} {{campaign_name}}``.

Two rules the day files must follow, because blocks are static data and cannot
branch the way the old Python modules did:

* **Never write "I" or "we" in the coach's voice.** One campaign can belong to a
  solo coach or to the Jacob & Nuno duo, and a fixed pronoun would be wrong for
  one of them. Write around it with ``{{coach_name}}``, ``{{brand_name}}``, or
  second person ("your coach", "you get").
* **Never name a price or a percentage in prose.** The offer varies per day and
  per funnel. Use ``{{discount}}`` / ``{{price}}`` / ``{{discounted_price}}``, or
  let the promo block state it. A day whose ladder rung has no discount simply
  gets no promo block, so any sentence that assumes one would read as a lie.
"""

from __future__ import annotations

from typing import Any, Dict, Tuple

from app.services.drip_arc.days_01_08 import ENTRIES as _D01
from app.services.drip_arc.days_09_16 import ENTRIES as _D09
from app.services.drip_arc.days_17_24 import ENTRIES as _D17
from app.services.drip_arc.days_25_31 import ENTRIES as _D25

DRIP_ARC: Tuple[Dict[str, Any], ...] = tuple(_D01 + _D09 + _D17 + _D25)

DRIP_ARC_DAYS = 31


def _validate() -> None:
    """Fail at import if the arc is malformed.

    A missing day or a duplicated ``step_index`` would surface as a campaign
    that silently skips an email, which is exactly the class of bug the old
    hardcoded version made impossible. Cheap to check, so check it.
    """
    days = [int(entry["day"]) for entry in DRIP_ARC]
    if days != list(range(1, DRIP_ARC_DAYS + 1)):
        raise ValueError(
            f"drip_arc must cover days 1..{DRIP_ARC_DAYS} exactly once, got {days}"
        )
    for entry in DRIP_ARC:
        for field in ("subject", "preheader", "headline", "cta"):
            if not str(entry.get(field) or "").strip():
                raise ValueError(f"drip_arc day {entry['day']} is missing '{field}'")
        if not entry.get("body"):
            raise ValueError(f"drip_arc day {entry['day']} has no body copy")


_validate()


def entry_for_day(day: int) -> Dict[str, Any]:
    return DRIP_ARC[max(1, min(int(day), DRIP_ARC_DAYS)) - 1]
