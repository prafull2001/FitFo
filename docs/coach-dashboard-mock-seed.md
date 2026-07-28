# Coach dashboard mock seed

Reusable wipe+reseed script that fills a test coach’s Coach Hub with linked mock clients (programs, weekly/daily check-ins, DMs, workouts).

## Prerequisites

In `apps/api/.env`:

```bash
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
```

The coach must already exist in `coaching_coaches` (script does **not** create coaches).

## Run

```bash
cd apps/api
source .venv/bin/activate

# Preview
python -m scripts.seed_coach_dashboard_mock --dry-run

# Seed Prafull’s test dashboard (default)
python -m scripts.seed_coach_dashboard_mock --email prafull@fitfo.app --clients 17
```

| Flag | Default | Meaning |
|------|---------|---------|
| `--email` | `prafull@fitfo.app` | Coach login email |
| `--clients` | `17` | Mock roster size |
| `--dry-run` | off | No writes |
| `--skip-wipe` | off | Additive; default wipes prior mock seed for that coach |

## What gets created

- Fake `profiles` + `coaching_clients` (`is_test=true`)
- Emails like `mock+prafull-{n}@fitfo.app`
- Active entitlements, assigned starter programs
- Weekly hub check-ins + ~2 weeks of daily check-ins
- Direct DM threads (some ending with unread client messages)
- Recent workout sessions
- Default community membership + a sample live session if none exists

## Wipe safety

Default wipe only deletes clients for that coach where:

- `is_test = true`, and
- email matches `mock+{coach-local-part}-%@fitfo.app`

Real / non-test clients are never touched.

## Notes

- Mock clients are **not** mobile login accounts (no passwords).
- Re-run anytime to refresh the dashboard demo set.
