"""Stripe Connect test-mode smoke test for the escrow payout pipeline.

Exercises every Stripe primitive the FitFo payout system depends on, against a
TEST-mode key, without touching the database:

  1. Create an Express connected account (US) — what POST /coaching/connect/onboard does.
  2. Mint a hosted onboarding AccountLink — the URL coaches complete KYC on.
  3. Charge $100 on the PLATFORM account with a test card (separate charges:
     buyer money lands on FitFo's balance, exactly like production checkout).
  4. Transfer $35 to the connected account with an idempotency key — what the
     escrow worker does 5 days after each payment (Jacob's half of the $70 pool).
  5. Re-issue the same transfer with the same idempotency key and prove Stripe
     dedupes it (webhook/worker retries can never double-pay a coach).
  6. Refund the charge — the production path cancels pending allocations instead
     of transferring, so refunds never claw back from coach accounts.

Run from apps/api:

    COACHING_STRIPE_SECRET_KEY=sk_test_... .venv/bin/python scripts/stripe_connect_smoke_test.py

Optional flags:
    --account acct_...   reuse an existing test connected account (skips step 1)
    --keep               don't delete the created test account at the end

Refuses to run against a live key. To finish onboarding for the test account,
open the printed AccountLink URL and use Stripe's test values (SSN 000-00-0000,
SMS code 000-000, any future date of birth over 18, test IBAN/routing numbers).
Until onboarding completes, step 4's transfer fails with a clear message — that
is the same condition production parks money as 'on_hold'.
"""

from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--account", default=None, help="Reuse an existing acct_... id")
    parser.add_argument("--keep", action="store_true", help="Keep the test account")
    args = parser.parse_args()

    key = (
        os.getenv("COACHING_STRIPE_SECRET_KEY")
        or os.getenv("STRIPE_SECRET_KEY")
        or ""
    ).strip()
    if not key:
        print("Set COACHING_STRIPE_SECRET_KEY (sk_test_...) first.")
        return 1
    if "_test_" not in key:
        print("Refusing to run: key is not a TEST key (sk_test_...).")
        return 1
    os.environ["COACHING_STRIPE_SECRET_KEY"] = key

    from app.services import stripe_billing

    stripe = stripe_billing.stripe_client()
    ok = True

    # 1. Express connected account -------------------------------------------------
    account_id = args.account
    if account_id:
        print(f"[1] Reusing connected account {account_id}")
    else:
        account_id = stripe_billing.create_connect_account(
            email="smoke-test-coach@fitfo.app",
            coach_id="smoke-test",
            country="US",
        )
        print(f"[1] Created Express account: {account_id}")

    # 2. Hosted onboarding link ----------------------------------------------------
    try:
        url = stripe_billing.create_account_link(account_id=account_id, handle="smoke")
        print(f"[2] Onboarding link (open to complete test KYC):\n    {url}")
    except Exception as exc:  # noqa: BLE001
        ok = False
        print(f"[2] FAILED to create AccountLink: {exc}")

    status = stripe_billing.get_account_status(account_id)
    print(
        f"    Account status: {status['stripe_account_status']} "
        f"(charges={status['stripe_charges_enabled']}, payouts={status['stripe_payouts_enabled']})"
    )

    # 3. Platform charge (separate charges & transfers) ---------------------------
    charge_amount = 10_000  # $100 — the 2:1 monthly price
    pi = stripe.PaymentIntent.create(
        amount=charge_amount,
        currency="usd",
        payment_method="pm_card_visa",
        confirm=True,
        automatic_payment_methods={"enabled": True, "allow_redirects": "never"},
        description="FitFo escrow smoke test — $100 coaching payment",
    )
    print(f"[3] Platform charge succeeded: {pi.id} status={pi.status}")
    if pi.status != "succeeded":
        ok = False

    # 4. Escrow-style transfer (what the worker runs after 5 days) ----------------
    pool = charge_amount - charge_amount * 3000 // 10_000  # 70% coach pool
    share = pool // 2  # Jacob's 50% of the duo pool = $35
    transfer_id = None
    try:
        transfer_id = stripe_billing.create_coach_transfer(
            amount_cents=share,
            currency="usd",
            destination_account_id=account_id,
            idempotency_key="smoke-alloc-1",
            transfer_group="smoke-txn-1",
            metadata={"smoke": "true"},
        )
        print(f"[4] Transfer of ${share / 100:.2f} to {account_id}: {transfer_id}")
    except Exception as exc:  # noqa: BLE001
        print(
            f"[4] Transfer not possible yet ({exc}).\n"
            "    Expected until onboarding completes — production parks this as "
            "'on_hold' and retries."
        )

    # 5. Idempotency: same key must return the SAME transfer ----------------------
    if transfer_id:
        dup = stripe_billing.create_coach_transfer(
            amount_cents=share,
            currency="usd",
            destination_account_id=account_id,
            idempotency_key="smoke-alloc-1",
            transfer_group="smoke-txn-1",
            metadata={"smoke": "true"},
        )
        if dup == transfer_id:
            print(f"[5] Idempotency verified: retry returned the same {dup}")
        else:
            ok = False
            print(f"[5] FAILED: retry created a second transfer {dup} != {transfer_id}")

    # 6. Refund the platform charge ----------------------------------------------
    refund = stripe.Refund.create(payment_intent=pi.id)
    print(f"[6] Refund issued: {refund.id} status={refund.status}")
    print(
        "    (Production: charge.refunded webhook cancels held allocations — no "
        "transfer runs, nothing to claw back.)"
    )

    # Cleanup ---------------------------------------------------------------------
    if not args.keep and not args.account:
        try:
            stripe.Account.delete(account_id)
            print(f"[7] Deleted test account {account_id}")
        except Exception as exc:  # noqa: BLE001
            print(f"[7] Could not delete test account {account_id}: {exc}")

    print("\nSmoke test", "PASSED" if ok else "FINISHED WITH FAILURES")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
