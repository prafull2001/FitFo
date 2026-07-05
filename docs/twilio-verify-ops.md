# Twilio Verify ops checklist

Use this when onboarding a new country, investigating signup failures, or reviewing monthly spend.

## 1. Geo permissions (signup blockers)

- Console: [Verify → Geo permissions](https://console.twilio.com/us1/develop/verify/geopermissions)
- FitFo accepts phone numbers worldwide; enable **SMS** for each country you support.
- Prefer **Allow all traffic** for low-risk markets; use **Monitor all traffic** (Fraud Guard) for higher-risk regions.
- Error **60605** = country disabled. Users see a friendly message suggesting Apple/Google sign-in.

## 2. Fraud Guard

- Console: Verify → your service → Fraud Guard
- Turn on for the Verify service used by `TWILIO_SERVICE_SID`.
- Review blocked attempts weekly; add legitimate countries to geo permissions if Fraud Guard is too aggressive.

## 3. Rate limits (API — already enforced)

`POST /auth/send-otp` defaults (override via env in `.env.example`):

| Guard | Default |
|-------|---------|
| Cooldown per phone | 1 send / 60s |
| Per phone | 3 sends / 15 min |
| Per client IP | 15 sends / hour |

`POST /auth/link/phone/send`: 1/min cooldown, 5/hour per profile and per phone.

Limits are in-process (single API instance). If you scale to multiple workers, move the window to Redis.

## 4. Monthly spend review

Twilio Console → **Usage summary**. Expect roughly:

| Product | Typical FitFo use |
|---------|-------------------|
| **Verify** | App signup/login OTP (~$0.05/attempt) |
| **Programmable Messaging** | Coaching presale / admin SMS blasts — **not** OTP |
| **Authy** | **Not used by FitFo** — investigate if this line appears |

Red flags:

- Verify attempts **much higher** than new signups (resend spam, bots, SMS pumping).
- Authy charges with no known integration.
- Messaging spike without an intentional blast.

Set **billing alerts** in Twilio Console before launches.

## 5. When a user can't get a code

1. Ask for full number with country code (e.g. `+62…`).
2. Check API logs for `verify_geo_blocked`, `send_otp twilio_rest_error`, or `429`.
3. Enable their country in geo permissions (or add to Safe List for one-off unblock).
4. Offer Apple/Google sign-in as fallback.
5. Offer **email sign-up** (Sign Up → “Use email instead”) — no SMS required.

## 6. Deploy / health check

```bash
cd apps/api
./venv/bin/python check_twilio_env.py
```

Confirms credentials + Verify service SID. Does **not** verify geo permissions (Console only).

## 7. Safe list (one-off unblock)

Console: Verify → Settings → Safe list — numbers here bypass geo blocks. Use sparingly for support tickets, not as a substitute for enabling a country.
