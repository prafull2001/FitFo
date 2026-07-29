# Coach Dashboard Mock Seed — Design Spec
**Date:** 2026-07-28
**Status:** Implemented
**Target coach:** `prafull@fitfo.app` (test coaching account)
**Environment:** Production Supabase (shared; not local-only)

---

## Overview

Add a reusable, wipe-and-reseed Python CLI that fills the Coach Hub dashboard for a test coaching account with **17 linked mock clients** so the roster, inbox, check-ins, programs, and adherence surfaces feel like a real busy coach.

Existing tools are insufficient:
- `seed_coach_hub_dev.py` / `seed_hub_fixtures` seed **one** linked client’s Coach Hub.
- `setup_test_coach.py` creates a hidden coach + claim codes only.

---

## Goals

1. Populate `prafull@fitfo.app`’s coaching dashboard with rich mock data.
2. Make the script re-runnable by other devs (wipe prior mock seed, then reseed).
3. Keep mock data clearly tagged and safe to delete (`is_test` + email/username prefix).
4. Prefer linked fake `profiles` so profile-dependent cohort metrics look real.

## Non-goals

- Real progress photo binaries / Storage uploads
- Stripe billing history or real payments
- Push notifications
- Mock clients that can log into the mobile app (no passwords / auth sessions)
- Auto-creating the coach if `prafull@fitfo.app` is missing from `coaching_coaches`

---

## CLI

**Path:** `apps/api/scripts/seed_coach_dashboard_mock.py`

```bash
cd apps/api
python -m scripts.seed_coach_dashboard_mock \
  --email prafull@fitfo.app \
  --clients 17
```

| Flag | Default | Purpose |
|------|---------|---------|
| `--email` | `prafull@fitfo.app` | Coach login email in `coaching_coaches` |
| `--clients` | `17` | Number of mock clients to create |
| `--dry-run` | off | Print wipe/seed plan; no writes |
| `--skip-wipe` | off | Additive only; default is wipe then reseed |

**Env required:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (same pattern as other `apps/api/scripts/*`).

---

## Identity + tagging

| Entity | Tagging |
|--------|---------|
| Mock profile email | `mock+prafull-{n}@fitfo.app` (or `mock+{coach_handle}-{n}@fitfo.app` derived from coach) |
| Mock username | `mock_prafull_{n}` |
| `coaching_clients.is_test` | `true` |
| Display names | Varied realistic first/last names (persona pool) |

Wipe and ownership always scoped to the resolved `coach_id`. Never delete non-test clients.

---

## Wipe rules (default)

Before seeding (unless `--skip-wipe`):

1. Find `coaching_clients` for the coach where `is_test = true` **and** email matches the mock prefix.
2. Delete dependent coaching rows for those client IDs (order respects FKs), including:
   - `coaching_chat_messages` (direct threads for those clients)
   - `coaching_workout_sessions`
   - `coaching_daily_checkins`
   - `coaching_checkins` (hub weekly)
   - `coaching_programs` assigned to those clients (`is_template = false`)
   - `coaching_entitlements` for those clients
   - community memberships for those clients
   - the `coaching_clients` rows themselves
3. Delete linked mock `profiles` whose email matches the mock prefix (only if not referenced by other non-mock coaching rows).

Print before/after counts. Abort wipe if coach email does not resolve.

---

## Seed data

### Coach-level (once)

- Resolve coach by `lower(email)`.
- Ensure default community exists (`ensure_default_community`).
- If no upcoming `coaching_live_sessions` in `scheduled`/`live`, create one sample Q&A session ~2 days out.

### Per client (N=17, linked)

For each mock client:

1. **Profile** — insert fake `profiles` row (name, email, username). No password / OAuth.
2. **Roster** — `coaching_clients` with `coach_id`, `profile_id`, `is_test=true`, `intake_completed_at` set; status mostly `active`, 1–2 `paused`.
3. **Entitlement** — `coaching_entitlements` with `access_active=true`, linked `profile_id` + `client_id`.
4. **Program** — assign from existing starter templates via `assign_template_to_client` with varied `start_date` / progress.
5. **Weekly check-ins** — insert into hub table `coaching_checkins` for last 3–6 weeks (weight trend + notes). Some recent weeks leave coach reply empty / unreplied so attention queues light up. Do **not** require legacy `coaching_weekly_check_ins` unless a specific UI gap appears.
6. **Daily check-ins** — `coaching_daily_checkins` for ~last 14 days with a realistic mix of complete / missed / today.
7. **Workouts** — several `coaching_workout_sessions` with `completed_at` in the last 1–2 weeks (varied adherence).
8. **DMs** — `coaching_chat_messages` with `chat_kind='direct'`, `client_id` set; back-and-forth with `sender_is_coach` true/false. Several threads end with unread client→coach messages for inbox.
9. **Community** — add member to coach default community.

### Persona mix

| Persona | Count (approx) | Signals |
|---------|----------------|---------|
| Crushing it | ~5 | High adherence, recent workouts, mostly replied threads |
| Needs attention | ~5 | Unread DMs and/or unreplied weekly check-ins |
| Quiet / at risk | ~4 | Missed dailies, low workouts |
| New / early | ~3 | Recent start date, short history |

---

## Architecture

```
scripts/seed_coach_dashboard_mock.py          # argparse CLI
app/services/coaching_dashboard_mock_seed.py  # wipe + seed logic (testable)
```

Reuse existing helpers where practical:
- `assign_template_to_client` (`coaching_programs`)
- chat insert helpers (`coaching_chat` / store)
- `ensure_default_community` / `add_member`
- `create_session` for live (same as `seed_hub_fixtures`)
- `get_coaching_supabase()` for service-role writes

Fail clearly if:
- Coach email not found in `coaching_coaches`
- No program templates available to assign
- Missing Supabase env

---

## Safety

- Production writes are intentional for this **test coach only**.
- Wipe is prefix + `is_test` gated; never broad `DELETE` by coach alone.
- `--dry-run` required for first remote validation when credentials are new.
- Script prints a final summary: clients created, check-ins, messages, programs, wiped counts.

---

## Docs

Add a short runbook section (either append to `docs/test-coach-environment.md` or a sibling `docs/coach-dashboard-mock-seed.md`) covering:
- env vars
- command
- how to wipe/reseed
- that mock clients are not mobile-login accounts

---

## Success criteria

Logging into Coach Hub as `prafull@fitfo.app` shows:
- ~17 clients on the roster with mixed statuses/activity
- Inbox with multiple DM threads and some unread
- Weekly + daily check-in history on client detail / cohort
- Active programs on most clients
- Non-empty adherence / recent activity signals
- Re-running the script replaces the previous mock set without touching real clients
