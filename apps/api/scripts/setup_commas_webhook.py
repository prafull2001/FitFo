"""Set up / verify the Commas (Fanbasis) webhook subscription.

One-time bootstrap once COMMAS_API_KEY lands in ``apps/api/.env``, plus ongoing
status checks. The ``register`` step is the only way to obtain the webhook
signing secret (``whsk_...``) — Commas returns it ONCE, on creation.

Usage (from ``apps/api/``):

    # 1) Verify the API key works and show existing webhook subscriptions
    python -m scripts.setup_commas_webhook status

    # 2) Register the production webhook endpoint (prints the whsk_ secret —
    #    paste it into .env as COMMAS_WEBHOOK_SECRET immediately)
    python -m scripts.setup_commas_webhook register

    # Custom URL / event set:
    python -m scripts.setup_commas_webhook register \
        --url https://api.fitfo.app/coaching/webhooks/commas \
        --events payment.succeeded,payment.failed,refund.created

    # 3) After COMMAS_WEBHOOK_SECRET is set and the API is deployed, have
    #    Commas deliver a simulated event end-to-end:
    python -m scripts.setup_commas_webhook test --id 184

    # Remove a stale subscription:
    python -m scripts.setup_commas_webhook delete --id 184

Requires in ``apps/api/.env``:

    COMMAS_API_KEY=...            # from the Commas dashboard "API Keys" section

Optional:

    COMMAS_API_BASE=https://qa.dev-fan-basis.com/public-api   # sandbox

Go-live order (so no event is ever dropped):
  1. register -> save COMMAS_WEBHOOK_SECRET in the droplet env
  2. restart the API, confirm GET /coaching/billing/diagnostics shows
     commas.configured=true and webhook_secret_configured=true
  3. test -> expect response_status=200
  4. set PAYMENT_PROVIDER=commas and restart to flip new checkouts over
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

DEFAULT_WEBHOOK_URL = "https://api.fitfo.app/coaching/webhooks/commas"

# payment.succeeded drives fulfillment; the rest are subscribed for visibility
# and future handling — the webhook route verifies, records, and 200s them.
DEFAULT_EVENTS = [
    "payment.succeeded",
    "payment.failed",
    "subscription.created",
    "subscription.canceled",
    "subscription.past_due",
    "subscription.recovered",
    "refund.created",
    "dispute.created",
    "dispute.updated",
]


def _mask(value: str | None) -> str:
    if not value:
        return "(unset)"
    return f"…{value[-4:]}"


def cmd_status() -> int:
    from app.services import commas_billing, payment_provider

    print(f"active payment provider : {payment_provider.active_provider()}")
    print(f"COMMAS_API_KEY          : {_mask(commas_billing.api_key())}")
    print(f"COMMAS_API_BASE         : {commas_billing.api_base()}")
    print(f"COMMAS_WEBHOOK_SECRET   : {_mask(commas_billing.webhook_secret())}")
    if not commas_billing.is_configured():
        print("\nCOMMAS_API_KEY is not set — add it to apps/api/.env and rerun.")
        return 1

    subs = commas_billing.list_webhook_subscriptions()
    print(f"\nwebhook subscriptions   : {len(subs)}")
    for sub in subs:
        print(
            f"  id={sub.get('id')} active={sub.get('is_active')} "
            f"url={sub.get('webhook_url')}\n"
            f"    events={','.join(sub.get('event_types') or [])} "
            f"last_used_at={sub.get('last_used_at')}"
        )
    return 0


def cmd_register(url: str, events: list[str]) -> int:
    from app.services import commas_billing

    existing = commas_billing.list_webhook_subscriptions()
    dupes = [s for s in existing if (s.get("webhook_url") or "").strip() == url]
    if dupes:
        print(f"A subscription for {url} already exists (id={dupes[0].get('id')}).")
        print("Its secret was shown only at creation. If you no longer have it,")
        print("delete the subscription and register again:")
        print(f"  python -m scripts.setup_commas_webhook delete --id {dupes[0].get('id')}")
        return 1

    sub = commas_billing.create_webhook_subscription(url, events)
    secret = sub.get("secret_key") or ""
    print(f"created webhook subscription id={sub.get('id')} url={url}")
    print(f"events: {','.join(events)}")
    print("\n" + "=" * 72)
    print("SIGNING SECRET (shown ONCE — save it now):")
    print(f"\n  COMMAS_WEBHOOK_SECRET={secret}\n")
    print("Add that line to apps/api/.env (and the production droplet env),")
    print("then restart the API before flipping PAYMENT_PROVIDER=commas.")
    print("=" * 72)
    return 0


def cmd_test(sub_id: str, event_type: str) -> int:
    from app.services import commas_billing

    result = commas_billing.test_webhook_subscription(sub_id, event_type)
    print(json.dumps(result, indent=2))
    ok = bool(result.get("event_sent")) and int(result.get("response_status") or 0) == 200
    print("\nPASS — endpoint reachable and returned 200" if ok else "\nFAIL — check the API logs")
    return 0 if ok else 1


def cmd_delete(sub_id: str) -> int:
    from app.services import commas_billing

    commas_billing.delete_webhook_subscription(sub_id)
    print(f"deleted webhook subscription id={sub_id}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command")

    sub.add_parser("status", help="verify API key + list webhook subscriptions")

    reg = sub.add_parser("register", help="create the webhook subscription (prints secret)")
    reg.add_argument("--url", default=DEFAULT_WEBHOOK_URL)
    reg.add_argument("--events", default=",".join(DEFAULT_EVENTS))

    tst = sub.add_parser("test", help="send a simulated event through Commas")
    tst.add_argument("--id", required=True, help="webhook subscription id")
    tst.add_argument("--event", default="payment.succeeded")

    dele = sub.add_parser("delete", help="remove a webhook subscription")
    dele.add_argument("--id", required=True, help="webhook subscription id")

    args = parser.parse_args()
    command = args.command or "status"

    if command == "status":
        return cmd_status()
    if command == "register":
        events = [e.strip() for e in args.events.split(",") if e.strip()]
        return cmd_register(args.url.strip(), events)
    if command == "test":
        return cmd_test(args.id.strip(), args.event.strip())
    if command == "delete":
        return cmd_delete(args.id.strip())
    parser.print_help()
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
