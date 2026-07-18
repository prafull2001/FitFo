# Task 2 Report: HTTP endpoint (no side effects)

## Status: DONE

Branch: `program-agent-v2`  
Commit: `5ca77891` — "Expose POST /completed-workouts/rest-day without win side effects."

## What was built

### Modified files

- `apps/api/app/routers/completed_workouts.py` — new `POST /rest-day` handler
- `apps/api/tests/test_rest_day_streak.py` — added `RestDayRouterTests` (2 cases)

### Public interface

| Route | Method | Response | Notes |
|-------|--------|----------|-------|
| `/completed-workouts/rest-day` | POST | `CompletedWorkoutResponse` | 200 on success/idempotent return; 409 when `real_workout_exists`; no background tasks |

Handler placed after `/fitfo-score`, before `/{completed_workout_id}` (same static-before-dynamic pattern).

### Behavior

1. Authenticates via `require_profile_id`.
2. Delegates to `rest_day_streak.log_rest_day(profile_id)`.
3. Maps `RestDayError(code="real_workout_exists")` → HTTP 409.
4. Other `RestDayError` → HTTP 400.
5. `SupabaseNotConfiguredError` → HTTP 503; generic failures → HTTP 500.
6. **No** `BackgroundTasks`: unlike `POST ""`, does not trigger friend streak-pass, community wins, or challenge refresh.

## TDD evidence

### RED — Step 1–2

Added router tests verbatim from brief, then ran:

```bash
cd apps/api && .venv/bin/python -m pytest tests/test_rest_day_streak.py -k Router -v
```

Result (expected failure before route):

```
AttributeError: module 'app.routers.completed_workouts' has no attribute 'rest_day_streak'
2 failed, 5 deselected
```

Exit code: 1.

### GREEN — Step 3–4

Implemented route verbatim from brief, then ran full suite:

```bash
cd apps/api && .venv/bin/python -m pytest tests/test_rest_day_streak.py -v
```

Result:

```
7 passed in 0.34s
```

Exit code: 0.

## Self-review

### Correctness

- Route registration order prevents `/rest-day` being captured by `/{completed_workout_id}`.
- Error mapping matches brief and Task 1 service contract.
- Side-effect isolation confirmed: handler has no `BackgroundTasks` param and no `background_tasks.add_task` calls.

### Concerns (minor)

1. **201 vs 200** — Brief interfaces mention "201 on create, 200 on idempotent return", but Step 3 handler and tests use default 200 for both. Implemented exactly as Step 3/test specify; status-code split can be a follow-up if product wants it.
2. **Router tests mock service** — No end-to-end TestClient test against real DB; consistent with Task 1 scope and brief's mock pattern.
3. **Import placement in test file** — Router imports added after service tests (matches brief snippet); could move to top in a cleanup pass but not required.

### Lint

No new linter issues on touched files.

## Files changed

```
apps/api/app/routers/completed_workouts.py   (+19 lines route + import)
apps/api/tests/test_rest_day_streak.py       (+50 lines router tests)
```

## Commit

```
5ca77891 Expose POST /completed-workouts/rest-day without win side effects.
```

Not pushed (per instructions).
