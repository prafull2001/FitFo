"""Renderer for the 31-day lead-nurture drip.

One module per day lives in ``app/services/drip_days/day_01.py`` … ``day_31.py``.
Each exports a single ``build(ctx: DripContext) -> RenderedEmail`` and composes
its email from the components in :mod:`coaching_drip_shell`, so the whole
sequence stays visually consistent while every day says something new.

Nothing here decides *what* a day offers — that is :mod:`coaching_drip_offers`.
Day modules read ``ctx.offer`` and call ``shell.offer_card(ctx)``; they must
never hardcode a discount, because the ladder and the promo code that actually
redeems it have to agree.
"""

from __future__ import annotations

import importlib
import logging
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from app.services.coaching_drip_offers import DRIP_TOTAL_DAYS, DripOffer, drip_offer_for

_LOG = logging.getLogger(__name__)


@dataclass
class DripContext:
    """Everything a day module is allowed to know about the recipient."""

    day: int
    #: Lowercased first name, or None when we never captured one. Day modules
    #: must degrade gracefully: "Hey," reads fine, "Hey None," does not.
    first_name: Optional[str]
    #: "Jacob Oestreicher", or "Jacob & Nuno" for the JN 2:1 funnel.
    coach_name: str
    #: "Jacob" — for mid-sentence use.
    coach_first_name: str
    #: Storefront / community name, e.g. "JN Coaching".
    brand_name: str
    #: Storefront path: "nunoliftz" or "coaching/jacob-and-nuno".
    handle: str
    coach_photo_url: Optional[str]
    #: The coach's own one-liner, e.g. "I'm going to get you jacked."
    pitch: Optional[str]
    proof_line: Optional[str]
    price_cents: int
    currency: str
    offer: DripOffer
    promo_code: Optional[str]
    cta_url: str
    unsubscribe_url: str
    #: True for the platform-level Jacob & Nuno 2:1 funnel — copy should say
    #: "we"/"both of us" rather than a single coach's "I".
    is_jn_duo: bool = False
    #: Whether the shell renders the coach hero photo. Off for most days so the
    #: sequence does not feel like the same email 31 times.
    show_hero: bool = False
    extra: Dict[str, Any] = field(default_factory=dict)

    @property
    def greeting_name(self) -> str:
        """"Hey Sam," / "Hey," — never "Hey None,"."""
        return (self.first_name or "").strip().split(" ")[0].strip()

    @property
    def voice_i(self) -> str:
        """"I" for a solo coach, "we" for the duo."""
        return "we" if self.is_jn_duo else "I"

    @property
    def voice_my(self) -> str:
        return "our" if self.is_jn_duo else "my"

    @property
    def voice_me(self) -> str:
        return "us" if self.is_jn_duo else "me"


@dataclass(frozen=True)
class RenderedEmail:
    day: int
    subject: str
    preheader: str
    html: str
    text: str


def _day_module(day: int):
    return importlib.import_module(f"app.services.drip_days.day_{day:02d}")


def build_drip_email(ctx: DripContext) -> RenderedEmail:
    """Render the email for ``ctx.day``.

    Raises ``ModuleNotFoundError`` if a day module is missing — that is a build
    error, not a runtime condition, and should fail loudly in tests rather than
    silently sending a blank email.
    """
    day = max(1, min(int(ctx.day), DRIP_TOTAL_DAYS))
    module = _day_module(day)
    email = module.build(ctx)
    if not isinstance(email, RenderedEmail):  # pragma: no cover - defensive
        raise TypeError(f"drip_days.day_{day:02d}.build did not return a RenderedEmail")
    return email


def render_all(ctx_factory) -> List[RenderedEmail]:
    """Render all 31 days. ``ctx_factory(day) -> DripContext``. Used by previews,
    the approval send, and the "every day renders" test."""
    out: List[RenderedEmail] = []
    for day in range(1, DRIP_TOTAL_DAYS + 1):
        out.append(build_drip_email(ctx_factory(day)))
    return out


def sample_context(
    day: int,
    *,
    coach_name: str = "Jacob & Nuno",
    coach_first_name: str = "Jacob",
    brand_name: str = "JN Coaching",
    handle: str = "coaching/jacob-and-nuno",
    first_name: Optional[str] = None,
    coach_photo_url: Optional[str] = None,
    pitch: Optional[str] = "We're going to get you jacked.",
    price_cents: int = 12499,
    is_jn_duo: bool = True,
    cta_url: str = "https://www.fitfo.app/coaching/jacob-and-nuno",
    promo_code: Optional[str] = None,
    unsubscribe_url: str = "https://www.fitfo.app/unsubscribe?t=preview",
) -> DripContext:
    """A synthetic context for previews and tests. No DB, no network."""
    return DripContext(
        day=day,
        first_name=first_name,
        coach_name=coach_name,
        coach_first_name=coach_first_name,
        brand_name=brand_name,
        handle=handle,
        coach_photo_url=coach_photo_url,
        pitch=pitch,
        proof_line=None,
        price_cents=price_cents,
        currency="usd",
        # Route through drip_offer_for, not offer_for_day: previews must show
        # exactly what the funnel can actually redeem, so a JN preview shows no
        # discount while the JN checkout still cannot honour one.
        offer=drip_offer_for(day, is_jn_duo=is_jn_duo),
        promo_code=promo_code,
        cta_url=cta_url,
        unsubscribe_url=unsubscribe_url,
        is_jn_duo=is_jn_duo,
        show_hero=day == 1,
    )
