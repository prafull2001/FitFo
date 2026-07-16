# Test coach environment (hidden from Discover)

Internal QA coach that can log into Coach Hub and mint client access codes,
but **never appears** on the mobile Discover shelf.

## One-time setup

1. Apply migration `apps/api/sql/154_coaching_coach_listed_in_discover.sql`
   on the Supabase project your API uses.
2. From `apps/api/`:

```bash
python -m scripts.setup_test_coach --mint-codes 5
```

Defaults:

| Field | Value |
|-------|--------|
| Email | `test-coach@fitfo.app` |
| Handle | `fitfotest` (not listed in Discover) |
| Name | FitFo Test |
| Password | printed on first create (or set via `--password` / env) |

Optional env in `apps/api/.env`:

```bash
COACHING_TEST_COACH_EMAIL=test-coach@fitfo.app
COACHING_TEST_COACH_PASSWORD=...
COACHING_TEST_COACH_HANDLE=fitfotest
FITFO_WEB_ORIGIN=http://localhost:3000
```

## Coach login

1. Open `{FITFO_WEB_ORIGIN}/coaching/dashboard`
2. Sign in with the test email + password from the script output

## Send codes to testers

**Easiest — mint a batch:**

```bash
cd apps/api
python -m scripts.setup_test_coach --mint-codes 10
```

Copy the printed `XXXX-XXXX` codes into iMessage/Slack/email.

**From Coach Hub (while logged in as the test coach):**

Clients → Add client → Invite by email (emails the code) or copy the code from the modal.

**In the FitFo app (tester):**

Community → Join a Coaching Community → enter the code  
(or Coaching → Have an access code?)

## Rotate password

```bash
python -m scripts.setup_test_coach --reset-password
# or
python -m scripts.setup_test_coach --password 'YourNewPass123'
```

## How hiding works

`coaching_coaches.listed_in_discover = false` excludes the row from
`GET /coaching/coaches` (Discover). The coach stays `active=true` so dashboard
login, claim redeem, chat, and lives still work. Direct storefront
`/fitfotest` may still resolve by handle — that is intentional for QA.

## Admin UI

On `/admin/coaching`:

- Create form → check **Test coach** (hides from Discover)
- Coach row ⋯ menu → **Mark as test coach** / **Show in Discover**
- Coach detail → **Mark as test coach** button

## Admin API

```http
POST /admin/coaching/coaches
{ "name": "...", "email": "...", "password": "...", "listed_in_discover": false }

PATCH /admin/coaching/coaches/{id}
{ "listed_in_discover": false }
```
