# FitFo SMS guide: mass texts, marketing campaigns, and OTP on 10DLC

Everything you need to run SMS at FitFo: what is already set up, how to send a blast, what it costs, how to stay legal, and how to raise our limits as the list grows. Written July 30, 2026. Prices and limits come from Telnyx and carrier docs as of this date; the sources at the bottom have the live figures.

---

## 1. What we have today

| Piece | Status |
|---|---|
| 10DLC brand (FitFo) | Registered with The Campaign Registry via Telnyx |
| Campaign (use case: Mixed) | **Active**, registered July 22, 2026, carriers approved |
| Phone number +1 (914) 340-7889 | Assigned to the campaign, provisioning **Pending** |
| AT&T | Qualified, message class F: 240 SMS per minute, 150 MMS per minute |
| T-Mobile | Qualified, brand tier LOW: 2,000 message segments per day |
| Verizon, US Cellular, others | Qualified, no per-minute cap listed |
| STOP / START / HELP keywords + auto-replies | Configured in the Telnyx campaign |
| Inbound webhook (`/webhooks/telnyx`) | Built. Logs inbound texts, records opt-outs, sends auto-replies, applies delivery receipts |
| Blast API (`/admin/sms/*`) | Built. Audiences, dry runs, canaries, idempotent batches |
| Login OTP | Live on Telnyx Verify (`OTP_PROVIDER=telnyx`), separate from the marketing number |

The Mixed campaign covers OTP, account notifications, feature announcements, and marketing, so one campaign carries everything we plan to send.

### Finish-line checklist (do these, then we are live)

1. **Wait for the number to go Active.** Campaign page → phone number row → Provisioning Status. Pending usually clears within a day or two. Ping Telnyx support if it sits longer than 3 business days.
2. **Set the API env** on the server: `TELNYX_API_KEY`, `TELNYX_FROM_NUMBER=+19143407889`, `TELNYX_MESSAGING_PROFILE_ID`, and `TELNYX_PUBLIC_KEY` (portal → Account → Public Key). The public key turns on webhook signature checks.
3. **Point the webhook** at `https://api.fitfo.app/webhooks/telnyx` on the FitFo messaging profile (Inbound tab), plus the same URL for outbound status webhooks.
4. **Keep the opt-in proof link live.** The carriers asked for a screenshot of our sign-up form showing the phone field and the full consent language. The Google Drive link in the campaign's Message Flow must stay publicly viewable. If we change the sign-up screen, update the screenshot.
5. **Smoke test:** send yourself a text via `/admin/sms/test-send`, then reply STOP, START, and HELP and confirm the auto-replies arrive and `sms_opt_outs` updates.

---

## 2. How to send a mass text (the runbook)

All calls need the `X-Admin-Token` header (the value of `ADMIN_API_TOKEN`). Base URL: `https://api.fitfo.app`.

**Step 1. Check audience sizes.** Opt-outs and non-US numbers are already excluded.

```bash
curl -s https://api.fitfo.app/admin/sms/audiences -H "X-Admin-Token: $ADMIN_API_TOKEN"
```

Audiences: `paid` (active or trialing subscription), `unpaid` (signed up, never paid or churned), `leads` (presale and waitlist phones with no account), `everyone` (union of all three).

**Step 2. Dry run.** Returns recipient count, segments per message, and estimated cost. Nothing sends.

```bash
curl -s -X POST https://api.fitfo.app/admin/sms/blast \
  -H "X-Admin-Token: $ADMIN_API_TOKEN" -H "Content-Type: application/json" \
  -d '{"audience": "everyone", "body": "FitFo: New coaching plans are live. See yours at https://fitfo.app/coaching. Reply STOP to opt out.", "dry_run": true}'
```

If `segments_per_message` comes back higher than 1, shorten the message before going further (see the cost section).

**Step 3. Canary.** Send to 10 real people first (ideally including your own phones).

```bash
-d '{"audience": "everyone", "body": "...", "limit": 10}'
```

Check the status URL from the response and confirm `delivered` counts.

**Step 4. Full send.**

```bash
-d '{"audience": "everyone", "body": "..."}'
```

The response returns a `batch_key`. Sends run in the background at `TELNYX_SEND_RATE_PER_SEC` (default 1 per second, so 1,000 texts take about 17 minutes).

**Step 5. Monitor.**

```bash
curl -s https://api.fitfo.app/admin/sms/blast/<batch_key> -H "X-Admin-Token: $ADMIN_API_TOKEN"
```

Delivery receipts arrive through the webhook and flip rows to `delivered` or `failed`. If the server restarts mid-blast, re-POST with the **same `batch_key`**: the send log is idempotent and only still-queued people get texted, so nobody is ever double-texted.

**When to send:** between **2pm and 8pm ET**. That window lands inside the legal 8am to 9pm quiet-hours rule for every US time zone, Hawaii included. Tuesday through Thursday afternoons perform best for marketing texts.

---

## 3. How the code is wired

### File map

| File | Role |
|---|---|
| `apps/api/app/services/telnyx_sms.py` | Thin client for the Telnyx v2 Messages API, plus webhook signature verification |
| `apps/api/app/services/sms_marketing.py` | Audiences, segment math, opt-out bookkeeping, the blast runner |
| `apps/api/app/routers/admin_sms.py` | The `/admin/sms/*` HTTP endpoints (auth via `X-Admin-Token` against `ADMIN_API_TOKEN`) |
| `apps/api/app/routers/telnyx_webhooks.py` | `POST /webhooks/telnyx`: inbound texts and delivery receipts |
| `apps/api/app/services/telnyx_verify.py` + `otp_provider.py` + `otp_rate_limit.py` | Login OTP through the Telnyx Verify API |

### The outbound call

Every marketing send is one HTTPS POST. To text someone from any backend service, import and call:

```python
from app.services import telnyx_sms

message = telnyx_sms.send_sms(to="+19175551234", body="FitFo: ...")
# under the hood:
# POST https://api.telnyx.com/v2/messages
# Authorization: Bearer $TELNYX_API_KEY
# {"from": $TELNYX_FROM_NUMBER, "to": ..., "text": ...,
#  "messaging_profile_id": $TELNYX_MESSAGING_PROFILE_ID}
```

It returns the Telnyx payload including the message `id`, which is the key that later matches the delivery receipt. It raises on failure so the caller decides retry or skip.

### Blast lifecycle (what actually happens on `POST /admin/sms/blast`)

1. The router validates the audience and `batch_key`, queues `run_sms_blast_bg` on FastAPI `BackgroundTasks`, and returns the `batch_key` immediately.
2. `resolve_audience()` pages through Supabase: `profiles` (only rows with `sms_opt_in_at` set), `revenuecat_users` (splits paid from unpaid), and the presale lead tables. Numbers are normalized to E.164, deduped by phone, then filtered against `sms_opt_outs` and `SMS_MARKETING_ALLOWED_PREFIXES` (default `+1`).
3. Recipients are upserted into `sms_send_log` as `queued` with `on_conflict (batch_key, phone), ignore_duplicates`. This upsert is the idempotency lock: a phone already in the batch stays untouched.
4. The runner loops over still-`queued` rows only: `telnyx_sms.send_sms()`, then the row flips to `sent` with its `telnyx_message_id` (failures flip to `failed` with the error), then `time.sleep(1 / TELNYX_SEND_RATE_PER_SEC)`.
5. Minutes later Telnyx posts a `message.finalized` event per message to `/webhooks/telnyx`; the handler matches on `telnyx_message_id` and stamps the row `delivered` or `failed`. `GET /admin/sms/blast/{batch_key}` is just a status rollup of these rows.

Because of step 3, re-POSTing a crashed batch with the same `batch_key` retexts only the people still marked `queued`. That is the whole crash-recovery story.

### The inbound and STOP path

Telnyx signs every webhook with Ed25519 over `f"{timestamp}|{raw_body}"`. `verify_webhook_signature()` checks it against `TELNYX_PUBLIC_KEY` with a 5-minute replay window and returns 401 on a bad signature, so spoofed posts can never poison the opt-out list. Heads up: with `TELNYX_PUBLIC_KEY` unset the endpoint accepts unsigned posts with a warning, so set it in production.

`classify_inbound_keyword()` treats a keyword as the whole message ("please don't stop texting me" is a message, "STOP" is an opt-out). `stop` upserts into `sms_opt_outs` and sends the confirmation, `start` deletes the row, `help` sends the support reply. Every inbound text also lands in `sms_inbound_messages` for the audit trail.

### The OTP path

Mobile hits `POST /auth/send-otp` → `otp_provider.get_otp_provider()` picks Telnyx (env `OTP_PROVIDER`, default `telnyx`) → `telnyx_verify.send_sms_otp()` calls:

```
POST /v2/verifications/sms
{"phone_number": ..., "verify_profile_id": $TELNYX_VERIFY_PROFILE_ID, "timeout_secs": 300}
```

Verification is `POST /v2/verifications/by_phone_number/{phone}/actions/verify` with the code, and login succeeds only on `response_code == "accepted"`. FitFo never generates or stores codes; Telnyx owns expiry and retry. Redis-backed rate limits sit in front (8 sends per 15 min and 20 per hour per phone, 60 per hour per IP, 20-second resend cooldown). Twilio remains a manual rollback via `OTP_PROVIDER=twilio`, never an automatic fallback.

### Data model (Supabase)

| Table | Holds |
|---|---|
| `profiles.sms_opt_in_at` | Marketing consent timestamp, the gate for every audience |
| `sms_opt_outs` | One row per opted-out phone (source, timestamp, last message) |
| `sms_send_log` | One row per recipient per batch: `queued → sent → delivered / failed` |
| `sms_inbound_messages` | Every inbound text with its classified keyword |

### Env vars in one place

| Var | Purpose |
|---|---|
| `TELNYX_API_KEY` | Auth for both Messages and Verify |
| `TELNYX_FROM_NUMBER` | Our 10DLC number, `+19143407889` |
| `TELNYX_MESSAGING_PROFILE_ID` | Pins sends to the FitFo profile |
| `TELNYX_PUBLIC_KEY` | Turns on webhook signature enforcement |
| `TELNYX_SEND_RATE_PER_SEC` | Blast throttle, default 1 |
| `TELNYX_AUTOREPLY_ENABLED` / `TELNYX_STOP_REPLY` / `TELNYX_START_REPLY` / `TELNYX_HELP_REPLY` | Keyword auto-replies (on by default, copy overridable) |
| `SMS_MARKETING_ALLOWED_PREFIXES` | Country allowlist, default `+1` |
| `OTP_PROVIDER` + `TELNYX_VERIFY_PROFILE_ID` | OTP provider selection and Verify profile |
| `ADMIN_API_TOKEN` | Auth for the `/admin/sms/*` endpoints |

### Extending it

- **New audience** (say, `active_7d`): add the name to `AUDIENCES` and a branch in `resolve_audience()` in `sms_marketing.py`. Dry runs, cost estimates, opt-out filtering, and idempotency all come along free.
- **Scheduled campaign**: call `run_sms_blast()` from a cron or Celery job with a date-stamped key like `promo-2026-08-01`. Reruns of the same key stay safe by design.
- **Personalized bodies**: today one body serves the whole blast. Per-recipient text means writing the rendered body onto each `sms_send_log` row and reading it back in the send loop, a small change in `run_sms_blast()`.
- **Faster blasts**: raise `TELNYX_SEND_RATE_PER_SEC` (see limits below before touching this).

---

## 4. What it costs

### Per message (US, our 10DLC number)

Every SMS costs the Telnyx rate plus a carrier fee that depends on the recipient's carrier:

| Component | Cost per SMS segment |
|---|---|
| Telnyx outbound SMS | $0.004 |
| AT&T carrier fee | $0.0035 |
| T-Mobile carrier fee | $0.0045 |
| Verizon carrier fee | $0.0045 |
| US Cellular carrier fee | $0.005 |
| **All-in, blended** | **about $0.008 to $0.009** |

Rules of thumb: **about $8.50 per 1,000 single-segment texts**, about $85 per 10,000. Inbound texts (STOP replies and such) cost $0.004 plus a small carrier fee and are pocket change at our volume. The dry-run estimate uses $0.008 per segment, which matches reality closely.

### Fixed and one-time

| Item | Cost |
|---|---|
| Campaign monthly fee (Mixed, standard) | $10.00 per month |
| Phone number | about $1 per month |
| Brand registration | $4.50 one time (paid) |
| Campaign carrier review | $15 per submission (paid; each resubmission is another $15) |
| External brand vetting (optional, raises limits) | $41.50 one time |

### OTP costs

Telnyx Verify charges **$0.03 per successful verification** plus the SMS fees above, so a successful login costs roughly $0.04. Failed or expired codes still incur the SMS cost. At small volume this is the right tool: Verify handles code generation, expiry, and retry logic for us. If OTP volume gets large, we can move OTPs onto our own 10DLC number through the Mixed campaign and keep just the per-SMS cost; that trades the $0.03 fee for owning code generation ourselves. Revisit when logins pass a few thousand per month.

### The single biggest cost keeper: stay at 1 segment

Carriers bill per **segment**, and the character budget depends on the alphabet:

- Plain GSM text (normal letters, digits, common punctuation): **160 chars = 1 segment**, then 153 per segment after that.
- Any single emoji, smart quote, or curly apostrophe flips the whole message to Unicode: **70 chars = 1 segment**, then 67. One emoji can triple the cost of a long message.

Write plain ASCII, keep it at or under 160 characters, use straight quotes, and skip emoji. The dry run tells you the segment count before you spend a cent. Skip MMS entirely (about $0.025 all-in per message); a link to an image costs a fraction of that.

---

## 5. Our sending limits, and how to raise them

Two caps matter today:

1. **AT&T: 240 SMS per minute** (message class F). Our default throttle of 1 per second sits far inside this. Safe to raise `TELNYX_SEND_RATE_PER_SEC` to 3 or 4 if a blast needs to finish faster.
2. **T-Mobile: 2,000 segments per day** (LOW tier, brand level, resets daily). This counts only messages to T-Mobile phones, but we can never see which carrier a number is on. **Safe rule: keep any single day's total sends at or under 2,000 segments until we upgrade.** Past the cap, T-Mobile messages silently fail for the rest of the day.

### When the list outgrows 2,000 a day

Order **external vetting** in the Telnyx portal (10DLC → Brands → order external vetting, Aegis standard, $41.50 one time, takes a few days). The vet assigns a score; a score of 75 or better puts T-Mobile at **200,000 messages per day** and moves AT&T to a much higher message class. This is the single highest-return $41.50 we will spend on SMS. Order it before the first big campaign rather than after a capped one.

Scores and tiers live at the brand level, so one vet covers every campaign we ever run.

---

## 6. Staying legal (this part is short because the system does most of it)

The law here is the TCPA plus carrier rules (CTIA). Fines run **$500 to $1,500 per text** in class actions, so the guardrails below are permanent.

**Consent.** Marketing texts require prior express written consent. Our sign-up flow collects exactly that: an unchecked checkbox with the full disclosure (marketing texts, frequency varies, msg and data rates, consent is never a condition of purchase, STOP to opt out). The blast code only ever texts profiles with `sms_opt_in_at` set, and leads who gave a phone number for exactly this purpose. Keep it that way: **never import a purchased list, and never text scraped numbers.** Consent records live in the database with timestamps, which is our defense file.

**OTPs are transactional.** A user asking for a login code is the consent. OTPs are exempt from the marketing consent rules, which is why login texts are always fine.

**Opt-outs.** STOP, UNSUBSCRIBE, CANCEL, END, QUIT, and friends are handled automatically by the webhook: instant opt-out record, confirmation reply, permanent exclusion from every future audience. The 2025 FCC rule gives senders 10 business days to honor a revocation; ours takes effect in seconds, which is the standard to keep. START re-subscribes, HELP gets a support reply. Leave `TELNYX_AUTOREPLY_ENABLED` on.

**Quiet hours.** Federal rule: 8am to 9pm in the recipient's local time. Our 2pm to 8pm ET window keeps every US time zone inside it. A few states (Florida, Oklahoma, Washington) run stricter rules; the 2pm to 8pm ET window and consented-only lists keep us clear of those too.

**Every message needs three things:** the brand name up front (`FitFo:`), a clear point, and an opt-out reminder on marketing sends (`Reply STOP to opt out`). The reminder is mandatory on the first message to a subscriber and good practice on every campaign send.

**Content rules.** 10DLC bans SHAFT content (sex, hate, alcohol, firearms, tobacco), cannabis, gambling, and payday-loan content. Fitness coaching is comfortably clean. Two practical catches: use full `fitfo.app` links, because shared shorteners like bit.ly get filtered as spam, and keep real sends consistent with the sample messages registered in the campaign. If we start sending a genuinely new type of message, add a sample to the campaign first.

**Frequency.** Send what the opt-in promised. One to four marketing texts a month keeps opt-out rates low; watch the opt-out count in `sms_opt_outs` after each blast, and if a send produces more than about 2% opt-outs, the message or the frequency needs work.

---

## 7. Message templates (all 1 segment, ready to adapt)

Launch announcement (marketing):
> FitFo: New creator dashboard is live. See your analytics at https://fitfo.app/coaching/dashboard. Reply STOP to opt out.

Offer to leads:
> FitFo: Coaching spots just opened for August. Grab yours at https://fitfo.app/coaching. Reply STOP to opt out.

Win-back (unpaid audience):
> FitFo: Your plan is waiting. Pick up where you left off at https://fitfo.app. Reply STOP to opt out.

Count characters before sending; the dry run confirms 1 segment. Keep the brand name first and the link on our own domain.

---

## 8. Quick reference

| Task | Command |
|---|---|
| Audience counts | `GET /admin/sms/audiences` |
| Estimate a blast | `POST /admin/sms/blast` with `"dry_run": true` |
| Canary send | `POST /admin/sms/blast` with `"limit": 10` |
| Full blast | `POST /admin/sms/blast` |
| Blast status | `GET /admin/sms/blast/{batch_key}` |
| One-off test text | `POST /admin/sms/test-send` |
| Resume a crashed blast | Re-POST with the same `batch_key` |
| OTP endpoints (mobile) | `POST /auth/send-otp`, `POST /auth/verify-otp` |

**Daily budget until vetted:** 2,000 segments. **Send window:** 2pm to 8pm ET. **Cost:** about $8.50 per 1,000 texts. **Next upgrade:** external vetting, $41.50, order it in the portal before the first big campaign.

---

## Sources

- [Telnyx SMS and MMS pricing](https://telnyx.com/pricing/messaging) (base rates and carrier fees)
- [Telnyx 10DLC fees and charges](https://support.telnyx.com/en/articles/5634625-10dlc-fees-and-charges) (brand, campaign, and review fees)
- [Telnyx 10DLC FAQ](https://support.telnyx.com/en/articles/3679260-frequently-asked-questions-about-10dlc) (AT&T message classes, T-Mobile tiers)
- [Telnyx Verify pricing](https://telnyx.com/pricing/verify-api) ($0.03 per successful verification)
- [T-Mobile daily limits by brand tier (Twilio docs)](https://support.twilio.com/hc/en-us/articles/1260804800549-T-Mobile-daily-message-limits-for-long-code-messaging-with-A2P-10DLC)
- [10DLC registration cost guide (Telgorithm)](https://www.telgorithm.com/news/how-much-does-10dlc-registration-cost-2025-guide-for-isvs) (external vetting $41.50)
- [T-Mobile 2026 pass-through fee change (Telgorithm)](https://www.telgorithm.com/news/t-mobile-announces-new-2026-a2p-sms-pass-through-fees)
- [TCPA rules for text messages (ActiveProspect)](https://activeprospect.com/blog/tcpa-text-messages/) (consent, quiet hours, revocation, penalties)
- Internal: `apps/api/app/routers/admin_sms.py`, `apps/api/app/services/sms_marketing.py`, `apps/api/app/services/telnyx_sms.py`, `apps/api/app/routers/telnyx_webhooks.py`, `apps/api/app/services/telnyx_verify.py`, `docs/telnyx-verify-otp.md`
