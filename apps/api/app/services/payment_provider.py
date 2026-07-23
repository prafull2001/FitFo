"""Active payment provider selector.

FitFo coaching payments can run on Stripe (default) or Commas (Fanbasis). This
module is the single source of truth for which provider is live so every
checkout-creation and webhook path can branch consistently.

Switching providers is a pure environment change — set

    PAYMENT_PROVIDER=commas   (or COACHING_PAYMENT_PROVIDER=commas)

and restart the API. Stripe stays the default when the flag is unset, empty, or
any unrecognized value, so a typo never silently takes checkout offline.

Stripe-specific flows that have no Commas equivalent yet (off-session launch
charging, card repair, presale card-hold subscriptions, Connect payouts) keep
using Stripe regardless of this flag; they operate on Stripe ids that only
exist for Stripe-created customers.
"""

from __future__ import annotations

import os
from typing import Optional

STRIPE = "stripe"
COMMAS = "commas"

_VALID = {STRIPE, COMMAS}


def _env(*names: str) -> Optional[str]:
    for name in names:
        val = os.getenv(name)
        if val:
            return val.strip()
    return None


def active_provider() -> str:
    """The payment provider currently handling new checkouts.

    Defaults to ``stripe``. Only an explicit, recognized ``commas`` flips it —
    anything else (unset/typo) falls back to Stripe so we fail safe.
    """
    raw = (_env("PAYMENT_PROVIDER", "COACHING_PAYMENT_PROVIDER") or STRIPE).lower()
    return raw if raw in _VALID else STRIPE


def is_commas() -> bool:
    return active_provider() == COMMAS


def is_stripe() -> bool:
    return active_provider() == STRIPE
