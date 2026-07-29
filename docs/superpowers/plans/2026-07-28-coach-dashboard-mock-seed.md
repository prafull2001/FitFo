# Coach Dashboard Mock Seed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reusable wipe+reseed CLI that fills `prafull@fitfo.app` Coach Hub with 17 linked mock clients (programs, weekly/daily check-ins, DMs, workouts).

**Architecture:** Thin CLI (`scripts/seed_coach_dashboard_mock.py`) calls `app/services/coaching_dashboard_mock_seed.py` which resolves the coach, wipes prior `is_test` mock rows for that coach, then seeds profiles + roster + entitlements + programs + check-ins + chat + workouts.

**Tech Stack:** Python, Supabase service role (`get_coaching_supabase`), existing coaching helpers (`assign_template_to_client`, `coaching_chat_store.insert_message`, community/live helpers).

## Global Constraints

- Target email default: `prafull@fitfo.app`
- Client count default: `17`
- Tag: `is_test=true` + email prefix `mock+prafull-{n}@fitfo.app`
- Never wipe non-test clients
- No coach auto-create; fail if coach missing
- Env: `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`

---

## File map

| File | Role |
|------|------|
| `apps/api/app/services/coaching_dashboard_mock_seed.py` | Wipe + seed logic |
| `apps/api/scripts/seed_coach_dashboard_mock.py` | CLI |
| `docs/coach-dashboard-mock-seed.md` | Runbook |
| `docs/superpowers/specs/2026-07-28-coach-dashboard-mock-seed-design.md` | Spec (done) |

---

### Task 1: Service module (wipe + seed)

- [ ] Implement `resolve_coach`, `wipe_mock_clients`, `seed_mock_dashboard`
- [ ] Seed 17 personas with linked profiles, entitlements, programs, weekly/daily check-ins, DMs, workouts
- [ ] Dry-run support

### Task 2: CLI + docs

- [ ] `python -m scripts.seed_coach_dashboard_mock` with `--email/--clients/--dry-run/--skip-wipe`
- [ ] Short runbook doc

### Task 3: Run against prod for prafull

- [ ] Dry-run then real seed
- [ ] Verify coach + client counts via Supabase query
