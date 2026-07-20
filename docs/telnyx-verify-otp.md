# Telnyx Verify OTP (phone login)

FitFo phone login OTP uses **Telnyx Verify** in production. Twilio Verify remains
available only for explicit manual rollback via `OTP_PROVIDER=twilio`. There is
**no automatic fallback** between providers.

## Enable in UAT / production

1. In the API environment (never in Expo / React Native), set:
   - `OTP_PROVIDER=telnyx`
   - `TELNYX_API_KEY` (server secret)
   - `TELNYX_VERIFY_PROFILE_ID` (Verify profile UUID from Telnyx Mission Control)
2. Keep existing `PHONE_DEFAULT_REGION` and Redis (`CELERY_BROKER_URL`) configured
   so E.164 normalization and shared rate limits work across workers.
3. Deploy the API. Mobile endpoints stay the same:
   - `POST /auth/send-otp`
   - `POST /auth/verify-otp`
4. Smoke-test with a real handset (see checklist below). Do not send real SMS
   from the automated test suite.

## Manual rollback to Twilio

Set `OTP_PROVIDER=twilio` and ensure `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
and `TWILIO_SERVICE_SID` are still present. Do not leave both providers active
as a failover path — a failure must not charge both.

## Rate limits (defaults)

| Scope | Limit |
|-------|--------|
| Phone send | 8 / 15 minutes, 20 / hour |
| IP send | 60 / hour |
| Resend cooldown | 20 seconds / phone |
| Phone verify attempts | 10 / 15 minutes |
| IP verify attempts | 60 / hour |

Device/installation send limits are **not** implemented yet: the mobile auth
payloads do not include a stable device id. Phone + IP limits are enforced now.

## UAT checklist

1. Request a real SMS code via the app login screen (or `POST /auth/send-otp`).
2. Enter the received code (`POST /auth/verify-otp`) and confirm a bearer token
   plus profile are returned.
3. Submit an incorrect code and confirm HTTP 400.
4. Rapidly re-request codes and confirm HTTP 429 with a generic message.
