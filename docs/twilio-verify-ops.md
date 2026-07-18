# Twilio Verify ops checklist

Use this when onboarding a new country, investigating signup failures, or reviewing monthly spend.

## 1. Geo permissions (signup blockers)

- Console: [Verify → Geo permissions](https://console.twilio.com/us1/develop/verify/geopermissions)
- FitFo accepts phone numbers worldwide; enable **SMS** for each country you support.
- Prefer **Allow all traffic** for low-risk markets; use **Monitor all traffic** (Fraud Guard) for higher-risk regions.
- Error **60605** = country disabled. Users see a friendly message suggesting Apple/Google/email sign-in.

### Philippines (and other international signups)

Users in the Philippines (`+63…`) often hit **60605** (geo off) or **60410** (Fraud Guard) until Console is configured:

1. **Verify → Settings → Geo permissions** → search **Philippines** → set **SMS** to **Allow all traffic** → Save.
2. If one user is still blocked, add their full E.164 number to the **Safe list** (Console or script below).
3. Reply from support: they can retry SMS, or use **Sign up → Use email instead** (no SMS required).

Support script (API host, loads `.env`):

```bash
cd apps/api
./venv/bin/python scripts/otp_safelist_phone.py +639XXXXXXXXX
```

## 2. Fraud Guard

- Console: Verify → your service → Fraud Guard
- Turn on for the Verify service used by `TWILIO_SERVICE_SID`.
- Error **60410** / **60412** = temporary Fraud Guard block (can look like “fraudulent activities” in raw Twilio copy). The API now returns a neutral message and suggests email/Apple/Google.
- Fraud Guard may block a **prefix** for 12 hours after suspicious traffic — enable the country in geo permissions and safelist legitimate users when support writes in.
- Review blocked attempts weekly; add legitimate countries to geo permissions if Fraud Guard is too aggressive.

## 3. Rate limits (API — already enforced)

Phone OTP limits are **Redis-backed** when Redis is available (shared across
workers), with an in-process fallback. Defaults (override via env in `.env.example`):

| Guard | Default |
|-------|---------|
| Cooldown per phone | 1 send / 60s |
| Per phone | 3 sends / 15 min |
| Per client IP | 8 sends / hour |
| **Global Verify ceiling** (all OTP sends) | **120 / hour** |
| Verify check attempts per phone | 8 / 15 min |
| Verify check attempts per IP | 40 / hour |

Also capped: `/auth/link/phone/send`, `/auth/merge/phone/send`, verify-otp,
and Messaging SMS (`TWILIO_SMS_GLOBAL_LIMIT` default 300/hour).

During an active SMS-pumping attack, temporarily lower:

```bash
OTP_SEND_GLOBAL_LIMIT=40
OTP_SEND_LIMIT_PER_IP=3
```

## 4. Monthly spend review

Twilio Console → **Usage summary**. Expect roughly:

| Product / usage category | Typical FitFo use |
|--------------------------|-------------------|
| **Verify** (`authy-phone-verifications` / `verify-voice-sms`) | Verify success fee (~$0.05) for phone OTP |
| **Authy** (`authy-sms-outbound`) | **Not a separate product** — Twilio’s legacy label for the **SMS channel cost of Verify OTP**. FitFo does not call the Authy API (`authy-authentications` should be `0`) |
| **Programmable Messaging** (`sms` / messaging API) | Coaching blasts / missed-day nudges — **off unless** `TWILIO_SMS_ENABLED=1` |

Do **not** try to “turn off Authy” in Console to cut that line — that spend is phone OTP SMS. Cutting it means users can’t get login codes.

Programmable Messaging is kill-switched in `twilio_sms.py` (defaults off). OTP
is unaffected. To re-enable blasts: set `TWILIO_SMS_ENABLED=1` and a sender
(`TWILIO_MESSAGING_SERVICE_SID` or `TWILIO_SMS_FROM`), then restart the API.

Red flags:

- Verify attempts **much higher** than new signups (resend spam, bots, SMS pumping).
- `authy-authentications` or `authy-monthly-fees` non-zero (true Authy API — FitFo should never use this).
- Messaging spike without an intentional blast.

Set **billing alerts** in Twilio Console before launches.

## 5. When a user can't get a code

1. Ask for full number with country code (e.g. `+62…`).
2. Check API logs for `verify_geo_blocked`, `send_otp twilio_rest_error`, or `429`.
3. Enable their country in geo permissions (or add to Safe List for one-off unblock).
4. Offer Apple/Google sign-in as fallback.
5. Offer **email sign-up** (Sign Up → “Use email instead”) — no SMS required.
6. If Twilio is **suspended or platform-wide down**, users see a message to
   email **support@fitfo.app** with their phone number. Do **not** enable
   `SMS_OTP_FALLBACK_ENABLED` (it auto-emails codes and floods support).

## 6. Deploy / health check

```bash
cd apps/api
./venv/bin/python check_twilio_env.py
```

Confirms credentials + Verify service SID. Does **not** verify geo permissions (Console only).

## 7. Safe list (one-off unblock)

Console: Verify → Settings → Safe list — numbers here bypass geo blocks. Use sparingly for support tickets, not as a substitute for enabling a country.
