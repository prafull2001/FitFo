# Stripe Express payouts — escrow model runbook

How coach payouts work after the July 2026 rebuild, and how to test/operate it.

## Money model (separate charges & transfers — NOT destination charges)

| Step | What happens |
| --- | --- |
| 1 | Customer pays → 100% lands on FitFo's platform Stripe balance (Managed Payments Checkout, unchanged) |
| 2 | FitFo keeps its 30% platform fee (`coaching_coaches.platform_fee_bps = 3000`, frozen per payment) |
| 3 | The 70% coach pool is escrowed: `coaching_payment_allocations` rows, one per coach, split frozen at charge time |
| 4 | After 8 days with no refund, the hourly worker runs `stripe.Transfer.create` to each coach's Express `acct_…` |
| 5 | Coach dashboard (Payouts tab) shows Available vs Pending (releases in X days) vs On hold |

Refunds inside the 8-day window flip held allocations to `cancelled` — no
transfer ever runs, so there is never a clawback from coach accounts. Partial
refunds are netted out of the transfer proportionally at release time.

**Never reintroduce destination charges** (`transfer_data` on Checkout). They
pay the coach at charge time, which breaks the escrow and forces refund
clawbacks. A destination-charge variant was merged once and intentionally
removed.

## Splits (solo vs duo)

- Solo coach: 100% of the coach pool → their account.
- Registered duo (`coaching_partnerships`, Jacob & Nuno seeded 50/50): a sale
  under **either** partner fans out to both at the partnership's current
  shares. Each payment freezes its split; renegotiations (mutual-approval
  proposals in the coach dashboard, or admin override) apply to future
  payments only.
- 2:1 (Jacob & Nuno) subscriptions are ledgered under Jacob
  (`COACHING_2ON1_LEDGER_COACH_HANDLE`, default `jacoboestreichercoaching`)
  and split by the partnership — $100/mo → $30 FitFo, $35 Jacob, $35 Nuno.

## Pre-escrow ("on hold by FitFo")

Money that requires **admin approval** before it moves:

- Legacy `coaching_transactions` rows from before this system
  (`escrow_status='none'`, not yet marked paid).
- **Payments made before the coach connected banking** — these allocations are
  written as `on_hold` from day one (not just at release time), so nothing
  earned pre-connection ever auto-transfers.
- Escrow that came due while the coach had no payout-ready Express account.
- Anything admin froze (`payouts_frozen`) or manually pulled back.

Coaches see it in the Payouts tab and can hit **Request payout**, which
records a `coaching_payout_requests` row and emails support@fitfo.app. Admin
approves/denies from **Admin → Coaching → Payouts**, which also offers:
freeze/unfreeze per coach, force-release everything, convert legacy rows,
partnership management, and a manual worker kick.

## Bank verification ($0.05 test deposit)

The first time a coach's Express account becomes payout-ready — and again any
time they connect a **new** external bank account — the API sends a one-time
$0.05 Transfer (`ensure_bank_verification_deposit`, triggered by the
`account.updated` webhook and the dashboard live-sync) so the deposit path is
proven before real earnings move. State lives on
`coaching_coaches.bank_verification_*` (migration 192); the admin payouts
dashboard shows the status per coach and can resend the test with
`POST /admin/coaching/escrow/coaches/{id}/verify-bank`.

## One-time setup

1. Apply `apps/api/sql/172_coaching_stripe_connect_payouts.sql` and
   `apps/api/sql/192_coach_bank_verification.sql` (Supabase).
2. In the Stripe dashboard: enable **Connect** (Express) on the platform
   account (test and live).
3. Webhook endpoint `https://api.fitfo.app/coaching/webhooks/stripe` must be
   subscribed to: `checkout.session.completed`,
   `customer.subscription.updated/deleted`,
   `invoice.payment_succeeded/failed`, **`charge.refunded`**, and
   **`account.updated`** (tick "listen to events on connected accounts" so
   `account.updated` arrives for Express accounts).
4. Env (droplet): `COACHING_STRIPE_SECRET_KEY` etc. unchanged. Optional:
   `COACHING_ESCROW_DAYS` (default **8**), `COACHING_2ON1_LEDGER_COACH_HANDLE`
   (default jacoboestreichercoaching).
5. The escrow worker runs hourly inside the API scheduler (same
   single-replica rule as the other jobs: `DISABLE_NOTIFICATION_SCHEDULER=1`
   on extra replicas).

## Test integration (Stripe test mode)

Fast path — the smoke script exercises every Stripe primitive end to end
(Express account → onboarding link → platform charge → idempotent transfer →
refund), refuses live keys, and cleans up after itself:

```bash
cd apps/api
COACHING_STRIPE_SECRET_KEY=sk_test_... .venv/bin/python scripts/stripe_connect_smoke_test.py
```

To walk the real coach flow in test mode instead:

1. Point the API at test keys, sign in to the coach dashboard → **Payouts**
   tab → *Set up payouts*.
2. Complete hosted onboarding with Stripe test values: SMS code `000-000`,
   SSN `000-00-0000`, DOB any adult date, routing `110000000`, account
   `000123456789`.
3. Buy coaching on the storefront with card `4242 4242 4242 4242`.
4. Confirm a `coaching_transactions` row (`escrow_status='held'`) plus its
   `coaching_payment_allocations` rows exist.
5. Either wait out `COACHING_ESCROW_DAYS=0`, or use Admin → Payouts →
   *Release all now*, and confirm the Transfer appears on the connected
   account.
6. Refund the payment in the Stripe dashboard and confirm the allocations
   flip to `cancelled`.

Unit tests: `apps/api/tests/test_coaching_payouts.py` covers split math,
release windows, partial-refund netting, on-hold parking, and retry/parking
of failed transfers.

Reference: `apps/web/stripe-sample-code/` is Stripe's Marketplace quickstart
(React + Sinatra) kept for onboarding-flow reference only — it demos
destination charges, which we deliberately do not use.
