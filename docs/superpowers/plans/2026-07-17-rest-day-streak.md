# Rest-Day Streak Check-In Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users with an active streak log a rest day from the workouts hub so the streak continues without inflating real-workout totals or FitFo Score workout days.

**Architecture:** Add a dedicated `POST /completed-workouts/rest-day` endpoint that inserts a tagged empty completed workout for today in the user’s profile timezone (same day-bucketing as streaks). Mobile shows a bottom “Log rest day” button only when streak > 0, nothing logged today, and no active session. Stats helpers and SQL score/total paths exclude `rest_day` / `admin_streak_restore` from real-workout counts while streak math still includes them.

**Tech Stack:** FastAPI, Supabase (`completed_workouts`), React Native / Expo (`SavedWorkoutsScreen`), Vitest, pytest.

## Global Constraints

- Button visibility: viewing today + streak > 0 + no completed workout today + no active session.
- Rest day row: title `Rest day`, `workout_type: rest_day`, tag `rest_day`, empty exercises.
- Idempotent if rest day already exists today; 409 if a real workout already exists today.
- No friend streak-pass, community wins, or celebration side effects on rest-day create.
- Streak includes rest days; totals / volume / FitFo Score workout_days exclude them.
- Spec: `docs/superpowers/specs/2026-07-17-rest-day-streak-design.md`.

---

## File map

| File | Responsibility |
| --- | --- |
| `apps/api/app/services/rest_day_streak.py` | Pure rest-day create + today lookup helpers |
| `apps/api/tests/test_rest_day_streak.py` | Unit tests for classification + create rules |
| `apps/api/app/routers/completed_workouts.py` | HTTP endpoint (no background win/streak tasks) |
| `apps/api/sql/169_rest_day_exclude_score_totals.sql` | Exclude rest/admin from FitFo Score workout_days + leaderboard `total_workouts` |
| `apps/mobile/src/lib/restDayWorkout.ts` | `isRestDayWorkout` / `isRealCompletedWorkout` |
| `apps/mobile/src/lib/restDayWorkout.test.ts` | Classification tests |
| `apps/mobile/src/lib/stats.ts` | Exclude non-real workouts from totals / this-week count |
| `apps/mobile/src/lib/api.ts` | `createRestDayWorkout` client |
| `apps/mobile/src/screens/SavedWorkoutsScreen.tsx` | Bottom button + confirmation + rest-logged UI |
| `apps/mobile/App.tsx` | Wire `accessToken` handler: API call + refresh completed workouts / streak cache |

---

### Task 1: Rest-day classification + create service (API)

**Files:**
- Create: `apps/api/app/services/rest_day_streak.py`
- Create: `apps/api/tests/test_rest_day_streak.py`

**Interfaces:**
- Produces:
  - `REST_DAY_TAG = "rest_day"`
  - `REST_DAY_TITLE = "Rest day"`
  - `REST_DAY_WORKOUT_PLAN: dict` (same shape as admin restore: `blocks: []`, `workout_type: "rest_day"`)
  - `is_rest_day_row(row: dict) -> bool`
  - `is_real_workout_row(row: dict) -> bool` (not rest_day and not admin_streak_restore)
  - `log_rest_day(user_id: str) -> dict` → created or existing rest-day row
  - Raises `RestDayError(code)` with `code` in `{"real_workout_exists"}`

Reuse timezone / local-day helpers from `app.services.admin_user_streak` (`_resolve_zone`, `_local_now`, `_local_day_from_completed_at`, `_completed_at_for_local_day`, `workout_days_from_rows`) or duplicate the small pure helpers if importing private names is awkward — prefer importing the public ones and copying only `_completed_at_for_local_day` / zone helpers if needed.

- [ ] **Step 1: Write the failing tests**

```python
from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import rest_day_streak


class RestDayClassificationTests(unittest.TestCase):
    def test_rest_day_by_type_and_tag(self) -> None:
        self.assertTrue(
            rest_day_streak.is_rest_day_row(
                {"tags": ["rest_day"], "workout_plan": {"workout_type": "rest_day"}}
            )
        )
        self.assertFalse(
            rest_day_streak.is_rest_day_row(
                {"tags": [], "workout_plan": {"workout_type": "strength"}}
            )
        )

    def test_admin_restore_is_not_real_workout(self) -> None:
        self.assertFalse(
            rest_day_streak.is_real_workout_row(
                {
                    "tags": ["admin_streak_restore"],
                    "workout_plan": {"workout_type": "admin_streak_restore"},
                }
            )
        )


class RestDayLogTests(unittest.TestCase):
    @patch("app.services.rest_day_streak.create_completed_workout")
    @patch("app.services.rest_day_streak.list_completed_workouts")
    @patch("app.services.rest_day_streak.get_profile_timezone", return_value="America/New_York")
    def test_creates_rest_day_when_empty_today(
        self, _tz, list_cw, create_cw
    ) -> None:
        list_cw.return_value = []
        create_cw.return_value = {"id": "r1", "title": "Rest day", "tags": ["rest_day"]}
        row = rest_day_streak.log_rest_day("user-1")
        self.assertEqual(row["id"], "r1")
        create_cw.assert_called_once()
        kwargs = create_cw.call_args.kwargs
        self.assertEqual(kwargs["title"], "Rest day")
        self.assertEqual(kwargs["exercises"], [])
        self.assertEqual(kwargs["tags"], ["rest_day"])
        self.assertEqual(kwargs["workout_plan"]["workout_type"], "rest_day")

    @patch("app.services.rest_day_streak.create_completed_workout")
    @patch("app.services.rest_day_streak.list_completed_workouts")
    @patch("app.services.rest_day_streak.get_profile_timezone", return_value="UTC")
    def test_idempotent_when_rest_day_exists(
        self, _tz, list_cw, create_cw
    ) -> None:
        from datetime import datetime, timezone

        today_noon = datetime.now(timezone.utc).replace(
            hour=12, minute=0, second=0, microsecond=0
        ).isoformat()
        existing = {
            "id": "existing",
            "tags": ["rest_day"],
            "workout_plan": {"workout_type": "rest_day"},
            "completed_at": today_noon,
        }
        list_cw.return_value = [existing]
        row = rest_day_streak.log_rest_day("user-1")
        self.assertEqual(row["id"], "existing")
        create_cw.assert_not_called()

    @patch("app.services.rest_day_streak.create_completed_workout")
    @patch("app.services.rest_day_streak.list_completed_workouts")
    @patch("app.services.rest_day_streak.get_profile_timezone", return_value="UTC")
    def test_rejects_when_real_workout_today(
        self, _tz, list_cw, create_cw
    ) -> None:
        from datetime import datetime, timezone

        today_noon = datetime.now(timezone.utc).replace(
            hour=12, minute=0, second=0, microsecond=0
        ).isoformat()
        list_cw.return_value = [
            {
                "id": "w1",
                "tags": [],
                "workout_plan": {"workout_type": "strength"},
                "completed_at": today_noon,
            }
        ]
        with self.assertRaises(rest_day_streak.RestDayError) as ctx:
            rest_day_streak.log_rest_day("user-1")
        self.assertEqual(ctx.exception.code, "real_workout_exists")
        create_cw.assert_not_called()
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && python -m pytest tests/test_rest_day_streak.py -v`  
Expected: FAIL with import / module not found

- [ ] **Step 3: Implement `rest_day_streak.py`**

```python
"""User-facing rest-day check-in that preserves workout streaks."""

from __future__ import annotations

from datetime import date, datetime, time, timezone
from typing import Any
from zoneinfo import ZoneInfo

from app.services.admin_user_streak import ADMIN_STREAK_TAG
from app.services.supabase_db import (
    create_completed_workout,
    get_profile_timezone,
    list_completed_workouts,
)

REST_DAY_TAG = "rest_day"
REST_DAY_TITLE = "Rest day"
REST_DAY_WORKOUT_PLAN = {
    "title": REST_DAY_TITLE,
    "workout_type": "rest_day",
    "muscle_groups": [],
    "equipment": [],
    "blocks": [],
    "notes": None,
}


class RestDayError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def _resolve_zone(tz_name: str | None) -> ZoneInfo:
    cleaned = (tz_name or "").strip() or "UTC"
    try:
        return ZoneInfo(cleaned)
    except Exception:
        return ZoneInfo("UTC")


def _parse_completed_at(value: Any) -> datetime | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _local_day_from_completed_at(value: Any, tz: ZoneInfo) -> date | None:
    moment = _parse_completed_at(value)
    if moment is None:
        return None
    return moment.astimezone(tz).date()


def _completed_at_for_local_day(day: date, tz: ZoneInfo) -> str:
    local_noon = datetime.combine(day, time(hour=12, minute=0), tzinfo=tz)
    return local_noon.astimezone(timezone.utc).isoformat()


def _tags_list(row: dict[str, Any]) -> list[str]:
    raw = row.get("tags") or []
    if isinstance(raw, list):
        return [str(t) for t in raw]
    return []


def is_rest_day_row(row: dict[str, Any]) -> bool:
    tags = _tags_list(row)
    if REST_DAY_TAG in tags:
        return True
    plan = row.get("workout_plan") or {}
    if isinstance(plan, dict) and plan.get("workout_type") == "rest_day":
        return True
    return False


def is_real_workout_row(row: dict[str, Any]) -> bool:
    tags = _tags_list(row)
    if REST_DAY_TAG in tags or ADMIN_STREAK_TAG in tags:
        return False
    plan = row.get("workout_plan") or {}
    if isinstance(plan, dict):
        wtype = plan.get("workout_type")
        if wtype in ("rest_day", "admin_streak_restore"):
            return False
    return True


def _rows_for_local_day(
    rows: list[dict[str, Any]], *, day: date, tz: ZoneInfo
) -> list[dict[str, Any]]:
    return [
        row
        for row in rows
        if _local_day_from_completed_at(row.get("completed_at"), tz) == day
    ]


def log_rest_day(user_id: str) -> dict[str, Any]:
    tz = _resolve_zone(get_profile_timezone(user_id))
    today = datetime.now(timezone.utc).astimezone(tz).date()
    rows = list_completed_workouts(user_id)
    today_rows = _rows_for_local_day(rows, day=today, tz=tz)

    for row in today_rows:
        if is_rest_day_row(row):
            return row
    for row in today_rows:
        if is_real_workout_row(row):
            raise RestDayError(
                "real_workout_exists",
                "A workout is already logged for today.",
            )

    completed_at = _completed_at_for_local_day(today, tz)
    return create_completed_workout(
        user_id,
        title=REST_DAY_TITLE,
        description="Rest day — streak check-in.",
        summary="Rest day",
        exercises=[],
        workout_plan=dict(REST_DAY_WORKOUT_PLAN),
        notes=REST_DAY_TAG,
        tags=[REST_DAY_TAG],
        started_at=completed_at,
        completed_at=completed_at,
    )
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && python -m pytest tests/test_rest_day_streak.py -v`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/services/rest_day_streak.py apps/api/tests/test_rest_day_streak.py
git commit -m "$(cat <<'EOF'
Add rest-day streak check-in service.

EOF
)"
```

---

### Task 2: HTTP endpoint (no side effects)

**Files:**
- Modify: `apps/api/app/routers/completed_workouts.py`
- Modify: `apps/api/tests/test_rest_day_streak.py` (add router test) **or** Create: `apps/api/tests/test_rest_day_streak_router.py`

**Interfaces:**
- Consumes: `rest_day_streak.log_rest_day`, `RestDayError`
- Produces: `POST /completed-workouts/rest-day` → `CompletedWorkoutResponse` (201 on create, 200 on idempotent return)

Register the route **before** `/{completed_workout_id}` (same pattern as `/fitfo-score`).

- [ ] **Step 1: Write failing router test** (TestClient pattern used elsewhere, or unit-test the handler with mocks)

```python
from unittest.mock import patch
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import completed_workouts
from app.routers.deps import require_profile_id
from app.services.rest_day_streak import RestDayError


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(completed_workouts.router)
    app.dependency_overrides[require_profile_id] = lambda: "user-1"
    return TestClient(app)


class RestDayRouterTests(unittest.TestCase):
    @patch("app.routers.completed_workouts.rest_day_streak.log_rest_day")
    def test_rest_day_ok(self, log_fn) -> None:
        log_fn.return_value = {
            "id": "r1",
            "user_id": "user-1",
            "workout_id": None,
            "job_id": None,
            "source_url": None,
            "title": "Rest day",
            "description": None,
            "summary": "Rest day",
            "exercises": [],
            "workout_plan": {"title": "Rest day", "workout_type": "rest_day", "equipment": [], "blocks": [], "notes": None},
            "notes": "rest_day",
            "calories": None,
            "difficulty": None,
            "tags": ["rest_day"],
            "average_rest_seconds": None,
            "started_at": "2026-07-17T16:00:00+00:00",
            "completed_at": "2026-07-17T16:00:00+00:00",
            "created_at": None,
            "updated_at": None,
        }
        res = _client().post("/completed-workouts/rest-day")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["title"], "Rest day")

    @patch("app.routers.completed_workouts.rest_day_streak.log_rest_day")
    def test_rest_day_conflict(self, log_fn) -> None:
        log_fn.side_effect = RestDayError("real_workout_exists", "already logged")
        res = _client().post("/completed-workouts/rest-day")
        self.assertEqual(res.status_code, 409)
```

- [ ] **Step 2: Run test — expect FAIL** (route missing)

Run: `cd apps/api && python -m pytest tests/test_rest_day_streak.py -k Router -v`

- [ ] **Step 3: Add route** in `completed_workouts.py` (import `rest_day_streak`; **do not** add the background tasks used by normal create)

```python
@router.post("/rest-day", response_model=CompletedWorkoutResponse)
def create_rest_day_workout(
    profile_id: str = Depends(require_profile_id),
) -> CompletedWorkoutResponse:
    try:
        row = rest_day_streak.log_rest_day(profile_id)
        return CompletedWorkoutResponse(**row)
    except rest_day_streak.RestDayError as exc:
        if exc.code == "real_workout_exists":
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to log rest day: {exc}"
        ) from exc
```

Place this handler next to `/fitfo-score`, **above** `/{completed_workout_id}`.

- [ ] **Step 4: Run tests — expect PASS**

Run: `cd apps/api && python -m pytest tests/test_rest_day_streak.py -v`

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/routers/completed_workouts.py apps/api/tests/test_rest_day_streak.py
git commit -m "$(cat <<'EOF'
Expose POST /completed-workouts/rest-day without win side effects.

EOF
)"
```

---

### Task 3: SQL — exclude rest days from FitFo Score + leaderboard totals

**Files:**
- Create: `apps/api/sql/169_rest_day_exclude_score_totals.sql`

**Interfaces:**
- Produces: updated `fitfo_score_weeks`, `fitfo_score_weeks_for_users` (copy latest body from `162_fitfo_score_weeks_safe_tz.sql` / `159`), and `streak_leaderboard` (from `106_streak_leaderboard_timezone.sql`) so:
  - **Streak day islands** still include rest_day rows
  - **`total_workouts`** excludes rows where `tags` contains `rest_day` or `admin_streak_restore`, or `workout_plan->>'workout_type'` is either
  - **FitFo Score `workout_days`** uses the same exclusion

Shared predicate:

```sql
and not (
  coalesce(cw.tags, '[]'::jsonb) ?| array['rest_day', 'admin_streak_restore']
  or coalesce(cw.workout_plan->>'workout_type', '') in ('rest_day', 'admin_streak_restore')
)
```

Apply that filter only in:
1. FitFo Score `workout_days` CTE(s)
2. Streak leaderboard `totals` CTE (`count(*)` for `total_workouts`)

Do **not** filter it out of streak `workout_days` CTE.

- [ ] **Step 1: Write migration** by copying the latest function definitions and adding the predicate in the two places above. Include `drop function if exists ...` then `create or replace` with grants matching prior migrations.

- [ ] **Step 2: Commit**

```bash
git add apps/api/sql/169_rest_day_exclude_score_totals.sql
git commit -m "$(cat <<'EOF'
Exclude rest-day rows from FitFo Score days and leaderboard totals.

EOF
)"
```

---

### Task 4: Mobile rest-day helpers + stats filtering

**Files:**
- Create: `apps/mobile/src/lib/restDayWorkout.ts`
- Create: `apps/mobile/src/lib/restDayWorkout.test.ts`
- Modify: `apps/mobile/src/lib/stats.ts`
- Modify: `apps/mobile/src/lib/workoutSessionLoop.test.ts` (or add cases in `restDayWorkout.test.ts` / stats tests)

**Interfaces:**
- Produces:
  - `isRestDayWorkout(workout: CompletedWorkoutRecord): boolean`
  - `isRealCompletedWorkout(workout: CompletedWorkoutRecord): boolean`
- Consumes in `getTotalWorkouts` / `getThisWeekStats`: filter with `isRealCompletedWorkout`
- `getStreakDays` / `getLongestStreakDays`: **unchanged** (include rest days)

- [ ] **Step 1: Write failing tests**

```ts
import { describe, expect, it } from "vitest";
import {
  isRealCompletedWorkout,
  isRestDayWorkout,
} from "./restDayWorkout";
import { getStreakDays, getTotalWorkouts } from "./stats";

const base = {
  id: "1",
  user_id: "u",
  workout_id: null,
  job_id: null,
  source_url: null,
  description: null,
  summary: null,
  exercises: [],
  notes: null,
  calories: null,
  difficulty: null,
  average_rest_seconds: null,
  started_at: null,
  created_at: null,
  updated_at: null,
} as const;

describe("restDayWorkout", () => {
  it("detects rest day by type or tag", () => {
    expect(
      isRestDayWorkout({
        ...base,
        title: "Rest day",
        tags: ["rest_day"],
        workout_plan: {
          title: "Rest day",
          workout_type: "rest_day",
          equipment: [],
          blocks: [],
          notes: null,
        },
        completed_at: new Date().toISOString(),
      }),
    ).toBe(true);
  });

  it("counts rest day for streak but not totals", () => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const workouts = [
      {
        ...base,
        id: "r",
        title: "Rest day",
        tags: ["rest_day"],
        workout_plan: {
          title: "Rest day",
          workout_type: "rest_day",
          equipment: [],
          blocks: [],
          notes: null,
        },
        completed_at: today.toISOString(),
      },
      {
        ...base,
        id: "w",
        title: "Push",
        tags: [],
        workout_plan: {
          title: "Push",
          workout_type: "strength",
          equipment: [],
          blocks: [],
          notes: null,
        },
        completed_at: yesterday.toISOString(),
      },
    ];
    expect(getStreakDays(workouts as never)).toBe(2);
    expect(getTotalWorkouts(workouts as never)).toBe(1);
    expect(isRealCompletedWorkout(workouts[0] as never)).toBe(false);
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

Run: `cd apps/mobile && pnpm test src/lib/restDayWorkout.test.ts`  
Expected: FAIL module not found / totals still 2

- [ ] **Step 3: Implement helpers + update stats**

`restDayWorkout.ts`:

```ts
import type { CompletedWorkoutRecord } from "../types";

const NON_WORKOUT_TYPES = new Set(["rest_day", "admin_streak_restore"]);
const NON_WORKOUT_TAGS = new Set(["rest_day", "admin_streak_restore"]);

export function isRestDayWorkout(workout: CompletedWorkoutRecord): boolean {
  if ((workout.tags ?? []).includes("rest_day")) return true;
  return workout.workout_plan?.workout_type === "rest_day";
}

export function isRealCompletedWorkout(workout: CompletedWorkoutRecord): boolean {
  const tags = workout.tags ?? [];
  if (tags.some((t) => NON_WORKOUT_TAGS.has(t))) return false;
  const wtype = workout.workout_plan?.workout_type;
  if (wtype && NON_WORKOUT_TYPES.has(wtype)) return false;
  return true;
}
```

In `stats.ts`, import `isRealCompletedWorkout` and:

```ts
export function getTotalWorkouts(workouts: CompletedWorkoutRecord[]): number {
  return workouts.filter(isRealCompletedWorkout).length;
}
```

In `getThisWeekStats`, only increment counters when `isRealCompletedWorkout(workout)`.

- [ ] **Step 4: Run — expect PASS**

Run: `cd apps/mobile && pnpm test src/lib/restDayWorkout.test.ts src/lib/workoutSessionLoop.test.ts`

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/lib/restDayWorkout.ts apps/mobile/src/lib/restDayWorkout.test.ts apps/mobile/src/lib/stats.ts
git commit -m "$(cat <<'EOF'
Exclude rest days from mobile workout totals while keeping streaks.

EOF
)"
```

---

### Task 5: Mobile API client

**Files:**
- Modify: `apps/mobile/src/lib/api.ts`

**Interfaces:**
- Produces: `createRestDayWorkout(accessToken: string): Promise<CompletedWorkoutRecord>`
- Calls `POST /completed-workouts/rest-day` with no body; normalize via `normalizeCompletedWorkoutRecord`

- [ ] **Step 1: Add client next to `createCompletedWorkout`**

```ts
export async function createRestDayWorkout(
  accessToken: string,
): Promise<CompletedWorkoutRecord> {
  const row = await request<CompletedWorkoutRecord>(
    "/completed-workouts/rest-day",
    {
      method: "POST",
      accessToken,
    },
  );
  return normalizeCompletedWorkoutRecord(row);
}
```

- [ ] **Step 2: Commit**

```bash
git add apps/mobile/src/lib/api.ts
git commit -m "$(cat <<'EOF'
Add createRestDayWorkout API client.

EOF
)"
```

---

### Task 6: Workouts hub UI — Log rest day button

**Files:**
- Modify: `apps/mobile/src/screens/SavedWorkoutsScreen.tsx`
- Modify: `apps/mobile/App.tsx`

**Interfaces:**
- Consumes: `accessToken`, `completedWorkouts`, `activeWorkout`, `createRestDayWorkout`, `getStreakDays`, `isRestDayWorkout`, `onPullToRefresh` / `loadCompletedWorkouts`, `refreshStreakLeaderboard`
- Produces: bottom “Log rest day” control + confirmation; rest-logged today card state

- [ ] **Step 1: Visibility helper (can live in screen file or `restDayWorkout.ts`)**

```ts
export function shouldShowLogRestDayButton(args: {
  isViewingToday: boolean;
  streakDays: number;
  hasCompletedToday: boolean;
  hasActiveWorkout: boolean;
}): boolean {
  return (
    args.isViewingToday &&
    args.streakDays > 0 &&
    !args.hasCompletedToday &&
    !args.hasActiveWorkout
  );
}
```

Add unit tests for the four boolean gates in `restDayWorkout.test.ts`.

- [ ] **Step 2: Wire handler in `App.tsx`**

```ts
const handleLogRestDay = useCallback(async () => {
  if (!accessToken) return;
  const row = await createRestDayWorkout(accessToken);
  setCompletedWorkouts((current) => dedupeCompletedWorkouts([row, ...current]));
  void refreshStreakLeaderboard(accessToken).catch(() => undefined);
}, [accessToken]);
```

Pass `onLogRestDay={handleLogRestDay}` into `SavedWorkoutsScreen`.

- [ ] **Step 3: UI in `SavedWorkoutsScreen`**

Near the bottom of the main scroll content (above or just inside `hubBottomPanel`), when `shouldShowLogRestDayButton(...)`:

- Pressable labeled **Log rest day**
- `Alert.alert("Log rest day?", "This keeps your streak without counting as a workout.", [{ text: "Cancel", style: "cancel" }, { text: "Log rest day", onPress: () => void handle... }])`
- Disable / loading flag while request in flight
- On error: `Alert.alert` / toast with `errorMessage(error)`
- When today’s completed list is only a rest day, show a simple “Rest day logged · streak kept” row (reuse completed-today chrome but without volume/sets stats — or hide volume/sets when `isRestDayWorkout`)

Prefer placing the button in the bottom area of the hub (user asked for bottom). Example placement: above `HubBottomTabBar` inside `hubBottomPanelInner`, or at the end of the top hub scroll block with bottom margin — pick the one that stays visible without burying it in Menu tab content.

- [ ] **Step 4: Manual check list**

1. Active streak, no workout today → button visible  
2. Tap → confirm → rest day appears → streak increments / holds  
3. Button disappears  
4. Totals / this-week workout count unchanged  
5. Active workout or streak 0 → button hidden  

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/screens/SavedWorkoutsScreen.tsx apps/mobile/App.tsx apps/mobile/src/lib/restDayWorkout.ts apps/mobile/src/lib/restDayWorkout.test.ts
git commit -m "$(cat <<'EOF'
Add Log rest day control on the workouts hub.

EOF
)"
```

---

## Spec coverage checklist

| Spec requirement | Task |
| --- | --- |
| Button only when streak + empty today + viewing today + no active session | Task 6 |
| Confirmation then API | Task 6 |
| Dedicated `POST /completed-workouts/rest-day` | Tasks 1–2 |
| Idempotent rest / 409 real workout | Task 1 |
| No wins / streak-pass side effects | Task 2 |
| History shows Rest day | Task 6 |
| Streak includes rest day | Tasks 1, 4 (unchanged streak helpers) |
| Totals / volume exclude rest day | Task 4 |
| FitFo Score workout_days exclude rest day | Task 3 |
| Leaderboard totals exclude rest day | Task 3 |
| Same-day real workout after rest allowed later via normal complete | No special block (API only blocks rest-day create when real exists) |

## Self-review notes

- Route order: `/rest-day` must sit above `/{completed_workout_id}`.
- Do not reuse the normal `POST ""` create handler (it attaches background tasks).
- Apply SQL migration in Supabase before relying on score/total filtering in prod.
