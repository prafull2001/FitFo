# Coach Plan Review Gate — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hold AI-generated coaching plans as drafts the coach must review, edit, and approve before they reach the client; make the web Programs page review-first; show the client a "your coach is finalizing your plan" placeholder until approval.

**Architecture:** Split the monolithic `coaching_plan_delivery._apply_job` into a *generate draft* phase (scheduler → `status='draft'` program + nutrition + coach notification, no client calendar/push, job → `pending_review`) and an *approve* phase (coach → materialize calendar from the edited program weeks + activate + single client push, job → `ready`). Reuse the existing `coaching_programs` draft status, the existing `ProgramsPanel` editor, and the existing `require_coach` router pattern. Gated by `REQUIRE_COACH_PLAN_REVIEW` (default on).

**Tech Stack:** Python 3.12 / FastAPI / Supabase (`apps/api`), Next.js 16 + React 19 + TypeScript + Tailwind (`apps/web`), React Native / Expo (`apps/mobile`). Backend tests: `unittest` via pytest runner, run from `apps/api`.

## Global Constraints

- Feature flag `REQUIRE_COACH_PLAN_REVIEW`, read via `os.environ.get(...)`, **default ON** (`"1"`). Truthy set: `{"1","true","yes","on"}` (case-insensitive). When OFF, the legacy auto-send `_apply_job` path runs unchanged.
- Preserve all existing production behavior when the flag is off: `queue_plan()`, `process_due_plan_jobs()`, `_apply_job`, `create_program`, `create_scheduled_workout`, nutrition + fallback, and `notify_client_plan_ready`.
- The client is notified **exactly once**, only on coach approval (`notify_client_plan_ready`). Generation must never push the client.
- A draft program is a `coaching_programs` row with `status='draft'`, `is_template=False`, `client_id` set. It must be inserted **directly** (not via `coaching_programs.create_program`, which materializes the calendar and supersedes pending jobs for assigned programs).
- Run backend tests from `apps/api/`: `cd apps/api && .venv/bin/python -m pytest tests/<file> -v`.
- Follow existing module conventions: `from __future__ import annotations`, `Dict[str, Any]` for DB rows, snake_case, best-effort try/except around pushes.
- Migration numbering: next free SQL number is `075` (highest existing is `074`).
- Web API calls go through the existing `request<T>(path, { auth: "coach", ... })` helper in `apps/web/src/lib/coachingApi.ts`. Backend coach endpoints use `Depends(require_coach)` and live in `apps/api/app/routers/coaching_coach.py` (router prefix `/coaching`).

---

### Task 1: Migration — `pending_review` job status + review columns

**Files:**
- Create: `apps/api/sql/075_coaching_plan_review_gate.sql`

**Interfaces:**
- Produces: `coaching_plan_jobs.status` now allows `'pending_review'`; new columns `reviewed_at timestamptz`, `approved_by uuid`.

- [ ] **Step 1: Write the migration**

Create `apps/api/sql/075_coaching_plan_review_gate.sql`:

```sql
-- Coach plan review gate: generated plans wait in 'pending_review' until a
-- coach approves them. Adds the new status value plus review audit columns.

alter table public.coaching_plan_jobs
  drop constraint if exists coaching_plan_jobs_status_check;

alter table public.coaching_plan_jobs
  add constraint coaching_plan_jobs_status_check
  check (status in ('queued', 'generating', 'pending_review', 'ready', 'failed'));

alter table public.coaching_plan_jobs
  add column if not exists reviewed_at timestamptz;

alter table public.coaching_plan_jobs
  add column if not exists approved_by uuid
  references public.coaching_coaches(id) on delete set null;

create index if not exists idx_coaching_plan_jobs_pending_review
  on public.coaching_plan_jobs(coach_id, created_at desc)
  where status = 'pending_review';
```

- [ ] **Step 2: Apply the migration**

Apply via the project's normal SQL apply path (the same way `074_*.sql` was applied — e.g. the Supabase SQL editor or the repo's migration runner). Verify:

```sql
select conname, pg_get_constraintdef(oid)
from pg_constraint
where conname = 'coaching_plan_jobs_status_check';
```
Expected: the definition includes `pending_review`.

- [ ] **Step 3: Commit**

```bash
git add apps/api/sql/075_coaching_plan_review_gate.sql
git commit -m "feat(coaching): add pending_review status + review columns to plan jobs"
```

---

### Task 2: Backend delivery split (generate draft / approve / regenerate)

**Files:**
- Modify: `apps/api/app/services/coaching_plan_delivery.py`
- Modify: `apps/api/app/services/coaching_notifications.py`
- Test: `apps/api/tests/test_coaching_plan_review_gate.py`

**Interfaces:**
- Consumes: existing `build_template_first_program(snapshot) -> (payload, info)`, `build_ten_week_program(snapshot)`, `generate_nutrition_plan(snapshot) -> (targets, markdown)`, `_scheduled_workout_plan(item, goal)`, `_next_scheduled_dates(start_date, training_days, count)`, `_training_days(snapshot, sessions_per_week)`, `get_coaching_supabase()`, `supabase_db.create_scheduled_workout(...)`, `coaching_programs.update_program(program_id, patch)`.
- Produces (module-level in `coaching_plan_delivery`):
  - `_require_review() -> bool`
  - `generate_plan_draft(job: Mapping[str, Any], *, now: datetime) -> Dict[str, Any]`
  - `approve_plan_job(job_id: str, *, coach_id: str, now: Optional[datetime] = None) -> Dict[str, Any]`
  - `regenerate_plan_draft(job_id: str, *, overrides: Optional[Mapping[str, Any]] = None, now: Optional[datetime] = None) -> Dict[str, Any]`
  - `_scheduled_items_from_weeks(weeks: list) -> list[dict]`
  - extended `supersede_pending_plan_jobs(client_id)` (also clears `pending_review` + archives drafts)
  - `get_plan_delivery` surfaces `pending_review`
- Produces (in `coaching_notifications`): `notify_coach_plan_needs_review(*, coach_id, client_id, client_name) -> None`

- [ ] **Step 1: Write the failing test**

Create `apps/api/tests/test_coaching_plan_review_gate.py`:

```python
from __future__ import annotations

import os
import unittest
from datetime import datetime, timezone
from unittest import mock

from app.services import coaching_plan_delivery as cpd


def _job(**over):
    base = {
        "id": "job-1",
        "coach_id": "coach-1",
        "client_id": "client-1",
        "profile_id": "profile-1",
        "kind": "initial",
        "status": "generating",
        "input_snapshot": {
            "intake": {"primary_goal": "build_muscle", "experience_level": "beginner",
                       "training_days": [0, 2, 4], "time_per_session": 60,
                       "equipment": ["barbell", "dumbbells", "machines", "cables"],
                       "injuries": "", "extra": {}},
            "profile": {"age": 30, "height_inches": 70, "current_weight_lbs": 180, "days_per_week": 3},
            "activity": {"completed_workouts_last_28_days": 8},
            "lifts": [],
        },
    }
    base.update(over)
    return base


class FlagTests(unittest.TestCase):
    def test_flag_default_on(self):
        os.environ.pop("REQUIRE_COACH_PLAN_REVIEW", None)
        self.assertTrue(cpd._require_review())
        os.environ["REQUIRE_COACH_PLAN_REVIEW"] = "0"
        self.assertFalse(cpd._require_review())
        os.environ.pop("REQUIRE_COACH_PLAN_REVIEW", None)


class ScheduledItemsFromWeeksTests(unittest.TestCase):
    def test_flattens_weeks_to_items(self):
        weeks = [
            {"week": 1, "label": "Foundation", "workouts": [
                {"day": 1, "name": "Full Body A", "exercises": [
                    {"name": "Back Squat", "sets": "3", "reps": "5-9", "notes": "drive up"},
                ]},
            ]},
        ]
        items = cpd._scheduled_items_from_weeks(weeks)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["week"], 1)
        self.assertEqual(items[0]["label"], "Full Body A")
        self.assertEqual(items[0]["exercises"][0]["name"], "Back Squat")


class GenerateDraftTests(unittest.TestCase):
    def test_generate_draft_sets_pending_review_and_no_calendar_or_push(self):
        now = datetime(2026, 6, 30, tzinfo=timezone.utc)
        inserted = {"id": "prog-1", "status": "draft", "weeks": [{"week": 1, "label": "W1", "workouts": []}]}

        supa = mock.MagicMock()
        # program insert returns the draft row; job update returns updated job
        supa.table.return_value.insert.return_value.execute.return_value.data = [inserted]
        supa.table.return_value.update.return_value.eq.return_value.execute.return_value.data = [
            {**_job(), "status": "pending_review", "program_id": "prog-1"}
        ]

        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa), \
             mock.patch.object(cpd, "build_template_first_program",
                               return_value=({"name": "P", "description": "d",
                                              "weeks": inserted["weeks"], "scheduled_workouts": [],
                                              "sessions_per_week": 3, "time_per_session": 60,
                                              "equipment": None, "metadata": {}}, {"warnings": []})), \
             mock.patch.object(cpd, "generate_nutrition_plan", return_value=({"calories": 2000}, "# Plan")), \
             mock.patch.object(cpd, "_create_scheduled_calendar") as calendar, \
             mock.patch("app.services.coaching_notifications.notify_client_plan_ready") as client_push, \
             mock.patch("app.services.coaching_notifications.notify_coach_plan_needs_review") as coach_push:
            cpd.generate_plan_draft(_job(), now=now)

        calendar.assert_not_called()
        client_push.assert_not_called()
        coach_push.assert_called_once()


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_plan_review_gate.py -v`
Expected: FAIL with `AttributeError: module 'app.services.coaching_plan_delivery' has no attribute '_require_review'` (and missing `_scheduled_items_from_weeks`, `generate_plan_draft`, `_create_scheduled_calendar`).

- [ ] **Step 3: Add the coach notification**

In `apps/api/app/services/coaching_notifications.py`, add after `notify_coach_workout_completed` (around line 152):

```python
def notify_coach_plan_needs_review(
    *,
    coach_id: str,
    client_id: str,
    client_name: str,
) -> None:
    """A generated plan is waiting for the coach to review/edit/approve."""
    if not coach_id:
        return
    name = (client_name or "").strip() or "A client"
    title = "New plan ready to review"
    body = f"{name}'s plan was generated. Review and send it from Programs."
    create_notification(
        coach_id=coach_id,
        client_id=client_id,
        kind="plan_needs_review",
        title=title,
        body=body,
        link_path="/coaching/dashboard?view=programs",
    )
    profile_id = _coach_profile_id(coach_id)
    if profile_id:
        _push_to_profile(
            profile_id,
            title=title,
            body=body,
            data={"type": "coaching_plan_needs_review", "client_id": client_id},
        )
```

- [ ] **Step 4: Refactor `coaching_plan_delivery.py` — extract calendar, add gate functions**

(a) Add the flag helper and constants near the other module constants (after line 37):

```python
_REVIEW_FLAG_DEFAULT = "1"
_TRUTHY = {"1", "true", "yes", "on"}


def _require_review() -> bool:
    return os.environ.get("REQUIRE_COACH_PLAN_REVIEW", _REVIEW_FLAG_DEFAULT).strip().lower() in _TRUTHY
```

(b) Extract the calendar-writing loop currently inside `_apply_job` (the block that cancels future automation workouts and creates scheduled workouts, lines ~727–752) into a reusable function. Add:

```python
def _create_scheduled_calendar(
    job: Mapping[str, Any],
    snapshot: Mapping[str, Any],
    scheduled_items: List[Dict[str, Any]],
    sessions_per_week: int,
    total_weeks: int,
    *,
    now: datetime,
) -> None:
    """Write a job's scheduled workouts onto the member calendar (idempotent:
    cancels this automation's future sessions first)."""
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    public_db = supabase_db.get_supabase()
    public_db.table("scheduled_workouts").update({"status": "cancelled"}).eq(
        "user_id", job["profile_id"]
    ).eq("status", "scheduled").not_.is_("coaching_plan_job_id", "null").gte(
        "scheduled_for", now.date().isoformat()
    ).execute()

    dates = _next_scheduled_dates(
        now.date(), _training_days(snapshot, sessions_per_week), len(scheduled_items)
    )
    for item, scheduled_for in zip(scheduled_items, dates):
        plan = _scheduled_workout_plan(item, str(intake.get("primary_goal") or "training"))
        supabase_db.create_scheduled_workout(
            str(job["profile_id"]),
            scheduled_for=scheduled_for.isoformat(),
            scheduled_time_minutes=DEFAULT_SCHEDULE_TIME_MINUTES,
            title=str(plan["title"]),
            description=f"Week {item['week']} of {total_weeks} · {item['label']}",
            meta_left=f"{len(item['exercises'])} exercises",
            meta_right=f"Week {item['week']} of {total_weeks}",
            badge_label="Coaching Plan",
            workout_plan=plan,
            coaching_plan_job_id=str(job["id"]),
        )
```

Then replace that block inside `_apply_job` with a single call:

```python
    scheduled_items = program_payload["scheduled_workouts"]
    total_weeks = len(program_payload["weeks"]) or PROGRAM_WEEKS
    _create_scheduled_calendar(
        job, snapshot, scheduled_items, program_payload["sessions_per_week"],
        total_weeks, now=now,
    )
```

(c) Add the weeks→items converter (so approve can rebuild the calendar from the coach-edited program weeks):

```python
def _scheduled_items_from_weeks(weeks: list) -> List[Dict[str, Any]]:
    """Flatten edited program weeks into the scheduled-item shape
    _create_scheduled_calendar / _scheduled_workout_plan expect."""
    items: List[Dict[str, Any]] = []
    for wi, week in enumerate(weeks or [], start=1):
        if not isinstance(week, dict):
            continue
        week_num = int(week.get("week") or wi)
        for di, day in enumerate(week.get("workouts") or [], start=1):
            if not isinstance(day, dict):
                continue
            exercises = [e for e in (day.get("exercises") or []) if isinstance(e, dict) and e.get("name")]
            if not exercises:
                continue
            first = exercises[0]
            items.append({
                "week": week_num,
                "day": int(day.get("day") or di),
                "weekday": None,
                "label": str(day.get("name") or f"Day {di}"),
                "muscles": [],
                "sets": first.get("sets") or "3",
                "reps": first.get("reps") or "8-12",
                "duration": 60,
                "exercises": exercises,
                "note": "",
            })
    return items
```

(d) Add `generate_plan_draft` (place above `process_due_plan_jobs`):

```python
def _insert_draft_program(job: Mapping[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    """Insert a draft coaching_programs row WITHOUT materializing the calendar
    or superseding pending jobs (unlike coaching_programs.create_program)."""
    row = {
        "coach_id": str(job["coach_id"]),
        "client_id": str(job["client_id"]),
        "name": payload["name"],
        "description": payload.get("description"),
        "weeks": payload["weeks"],
        "is_template": False,
        "status": "draft",
        "metadata": payload.get("metadata") or {},
        "assigned_at": "now()",
    }
    res = get_coaching_supabase().table("coaching_programs").insert(row).execute()
    if not res.data:
        raise RuntimeError("Failed to create draft program")
    return res.data[0]


def generate_plan_draft(job: Mapping[str, Any], *, now: datetime) -> Dict[str, Any]:
    """Generate the program + nutrition as a DRAFT awaiting coach review.
    Does NOT write the client calendar and does NOT push the client."""
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    match_info: Dict[str, Any] = {}
    if _use_template_first():
        try:
            program_payload, match_info = build_template_first_program(snapshot)
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("template-first build failed in draft; using legacy")
            program_payload = build_ten_week_program(snapshot)
            match_info = {"warnings": [f"template-first failed: {exc}"], "fallback": "legacy_template"}
    else:
        program_payload = build_ten_week_program(snapshot)

    draft = _insert_draft_program(job, program_payload)
    nutrition_targets, nutrition_markdown = generate_nutrition_plan(snapshot)

    update: Dict[str, Any] = {
        "status": "pending_review",
        "program_id": draft["id"],
        "nutrition_plan": nutrition_targets,
        "nutrition_markdown": nutrition_markdown,
        "error_message": None,
        "input_snapshot": {**snapshot, "template_match": match_info} if match_info else snapshot,
    }
    result = get_coaching_supabase().table("coaching_plan_jobs").update(update).eq(
        "id", job["id"]
    ).execute()
    finished = result.data[0] if result.data else {**job, **update}

    try:
        from app.services import coaching_notifications
        client = (
            get_coaching_supabase().table("coaching_clients")
            .select("name, preferred_name, email").eq("id", job["client_id"]).limit(1)
            .execute().data or []
        )
        client_name = ""
        if client:
            c = client[0]
            client_name = (c.get("preferred_name") or c.get("name") or c.get("email") or "").strip()
        coaching_notifications.notify_coach_plan_needs_review(
            coach_id=str(job["coach_id"]), client_id=str(job["client_id"]), client_name=client_name,
        )
    except Exception:  # noqa: BLE001
        pass
    return finished
```

(e) Add `approve_plan_job` and `regenerate_plan_draft`:

```python
def approve_plan_job(job_id: str, *, coach_id: str, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Coach approval: materialize the calendar from the (edited) draft program,
    activate it, and push the client. Idempotent-guarded on status."""
    from app.services import coaching_programs
    current = _now(now)
    supa = get_coaching_supabase()
    rows = supa.table("coaching_plan_jobs").select("*").eq("id", job_id).limit(1).execute().data or []
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if str(job.get("coach_id")) != str(coach_id):
        raise PermissionError("not_your_job")
    if job.get("status") != "pending_review":
        raise ValueError(f"job_not_pending_review:{job.get('status')}")

    program = coaching_programs.get_program(str(job["program_id"]))
    if not program:
        raise LookupError("draft_program_not_found")

    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    weeks = program.get("weeks") or []
    scheduled_items = _scheduled_items_from_weeks(weeks)
    total_weeks = len(weeks) or PROGRAM_WEEKS
    sessions_per_week = max(1, len({i["day"] for i in scheduled_items if i.get("week") == (scheduled_items[0]["week"] if scheduled_items else 1)}) or 3)

    _create_scheduled_calendar(job, snapshot, scheduled_items, sessions_per_week, total_weeks, now=current)

    start = _next_scheduled_dates(current.date(), _training_days(snapshot, sessions_per_week), 1)[0]
    coaching_programs.update_program(
        str(job["program_id"]), {"status": "active", "start_date": start.isoformat()}
    )

    update = {
        "status": "ready",
        "delivered_at": current.isoformat(),
        "reviewed_at": current.isoformat(),
        "approved_by": coach_id,
        "error_message": None,
    }
    result = supa.table("coaching_plan_jobs").update(update).eq("id", job_id).execute()
    finished = result.data[0] if result.data else {**job, **update}

    try:
        from app.services import coaching_notifications
        coaching_notifications.notify_client_plan_ready(
            profile_id=str(job["profile_id"]), client_id=str(job["client_id"])
        )
    except Exception:  # noqa: BLE001
        pass
    return finished


def regenerate_plan_draft(
    job_id: str, *, overrides: Optional[Mapping[str, Any]] = None, now: Optional[datetime] = None
) -> Dict[str, Any]:
    """Archive the current draft and re-run generation, staying in pending_review."""
    current = _now(now)
    supa = get_coaching_supabase()
    rows = supa.table("coaching_plan_jobs").select("*").eq("id", job_id).limit(1).execute().data or []
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if job.get("status") != "pending_review":
        raise ValueError(f"job_not_pending_review:{job.get('status')}")
    if job.get("program_id"):
        supa.table("coaching_programs").update({"status": "archived"}).eq("id", job["program_id"]).execute()
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    merged = {**snapshot, **(overrides or {})} if overrides else snapshot
    return generate_plan_draft({**job, "input_snapshot": merged}, now=current)
```

(f) Route the scheduler through the gate. In `process_due_plan_jobs`, replace the `_apply_job(...)` call (line ~809) with:

```python
        try:
            claimed_job = {**job, **claimed[0]}
            if _require_review():
                generate_plan_draft(claimed_job, now=current)
            else:
                _apply_job(claimed_job, now=current)
            completed += 1
```

(g) Extend `supersede_pending_plan_jobs` to clear `pending_review` and archive its drafts:

```python
def supersede_pending_plan_jobs(client_id: str) -> None:
    """Coach-assigned programs replace stale automated jobs (queued/generating/pending_review)."""
    supa = get_coaching_supabase()
    stale = (
        supa.table("coaching_plan_jobs")
        .select("id, program_id, status")
        .eq("client_id", client_id)
        .in_("status", ["queued", "generating", "pending_review"])
        .execute().data or []
    )
    for j in stale:
        if j.get("program_id"):
            supa.table("coaching_programs").update({"status": "archived"}).eq("id", j["program_id"]).execute()
    supa.table("coaching_plan_jobs").update(
        {"status": "failed", "error_message": "superseded_by_coach_program", "delivered_at": _now().isoformat()}
    ).eq("client_id", client_id).in_("status", ["queued", "generating", "pending_review"]).execute()
```

(h) In `get_plan_delivery`, include `pending_review` in the "pending" detection so the mobile placeholder shows and no plan is treated as ready. Change the `pending = next(...)` line to:

```python
    pending = next(
        (row for row in rows if row.get("status") in {"queued", "generating", "pending_review"}), None
    )
```

- [ ] **Step 5: Run the new test + existing delivery tests**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_plan_review_gate.py tests/test_coaching_plan_delivery_template_first.py tests/test_coaching_programs.py -v`
Expected: new file PASS; existing tests still PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/api/app/services/coaching_plan_delivery.py apps/api/app/services/coaching_notifications.py apps/api/tests/test_coaching_plan_review_gate.py
git commit -m "feat(coaching): split plan delivery into generate-draft + coach approve behind REQUIRE_COACH_PLAN_REVIEW"
```

---

### Task 3: Coach service helpers + review API endpoints

**Files:**
- Modify: `apps/api/app/services/coaching_plan_delivery.py` (add `list_plan_reviews`, `get_plan_review`)
- Modify: `apps/api/app/routers/coaching_coach.py` (5 endpoints + 2 request models)
- Test: `apps/api/tests/test_coaching_plan_reviews_api.py`

**Interfaces:**
- Consumes: `approve_plan_job`, `regenerate_plan_draft`, `coaching_programs.get_program`, `coaching_programs.update_program`, `require_coach` dependency, `get_coaching_supabase()`.
- Produces:
  - `coaching_plan_delivery.list_plan_reviews(coach_id) -> list[dict]` — each `{job_id, client_id, client_name, program_id, program_name, weeks, workouts, exercises, match_reasons, adaptation_summary, warnings, needs_human_review, created_at}`
  - `coaching_plan_delivery.get_plan_review(coach_id, job_id) -> dict` — `{job_id, client_id, client_name, status, program, nutrition_markdown, match_info}` where `program` is `{id, name, description, weeks}`
  - Endpoints: `GET /coaching/me/plan-reviews`, `GET /coaching/me/plan-reviews/{job_id}`, `PATCH /coaching/me/plan-reviews/{job_id}`, `POST /coaching/me/plan-reviews/{job_id}/approve`, `POST /coaching/me/plan-reviews/{job_id}/regenerate`

- [ ] **Step 1: Write the failing test**

Create `apps/api/tests/test_coaching_plan_reviews_api.py`:

```python
from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_plan_delivery as cpd


class ListPlanReviewsTests(unittest.TestCase):
    def test_list_maps_jobs_to_review_cards(self):
        supa = mock.MagicMock()
        jobs = [{
            "id": "job-1", "client_id": "client-1", "program_id": "prog-1",
            "created_at": "2026-06-30T00:00:00Z",
            "input_snapshot": {"template_match": {
                "match_reasons": ["Goal matches"], "adaptation_summary": ["Swapped X"],
                "warnings": [], "needs_human_review": False}},
        }]
        # plan_jobs select
        (supa.table.return_value.select.return_value.eq.return_value
         .eq.return_value.order.return_value.execute.return_value.data) = jobs
        with mock.patch.object(cpd, "get_coaching_supabase", return_value=supa), \
             mock.patch("app.services.coaching_programs.get_program",
                        return_value={"id": "prog-1", "name": "Foundation Hypertrophy",
                                      "weeks": [{"week": 1, "workouts": [
                                          {"day": 1, "name": "A", "exercises": [{"name": "Squat"}]}]}]}), \
             mock.patch.object(cpd, "_client_name_for", return_value="Alex"):
            out = cpd.list_plan_reviews("coach-1")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["program_name"], "Foundation Hypertrophy")
        self.assertEqual(out[0]["client_name"], "Alex")
        self.assertEqual(out[0]["weeks"], 1)
        self.assertEqual(out[0]["workouts"], 1)
        self.assertEqual(out[0]["exercises"], 1)


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_plan_reviews_api.py -v`
Expected: FAIL with `AttributeError: ... has no attribute 'list_plan_reviews'`.

- [ ] **Step 3: Add the service helpers in `coaching_plan_delivery.py`**

```python
def _client_name_for(client_id: str) -> str:
    rows = (
        get_coaching_supabase().table("coaching_clients")
        .select("name, preferred_name, email").eq("id", client_id).limit(1)
        .execute().data or []
    )
    if not rows:
        return "Client"
    c = rows[0]
    return (c.get("preferred_name") or c.get("name") or c.get("email") or "Client").strip()


def _program_counts(program: Mapping[str, Any]) -> tuple[int, int, int]:
    weeks = program.get("weeks") or []
    workouts = exercises = 0
    for w in weeks:
        for d in (w.get("workouts") or []):
            workouts += 1
            exercises += len([e for e in (d.get("exercises") or []) if isinstance(e, dict) and e.get("name")])
    return len(weeks), workouts, exercises


def list_plan_reviews(coach_id: str) -> List[Dict[str, Any]]:
    from app.services import coaching_programs
    jobs = (
        get_coaching_supabase().table("coaching_plan_jobs")
        .select("id, client_id, program_id, created_at, input_snapshot")
        .eq("coach_id", coach_id).eq("status", "pending_review")
        .order("created_at", desc=True).execute().data or []
    )
    out: List[Dict[str, Any]] = []
    for job in jobs:
        program = coaching_programs.get_program(str(job["program_id"])) if job.get("program_id") else None
        if not program:
            continue
        weeks, workouts, exercises = _program_counts(program)
        match = (job.get("input_snapshot") or {}).get("template_match") or {}
        out.append({
            "job_id": str(job["id"]),
            "client_id": str(job["client_id"]),
            "client_name": _client_name_for(str(job["client_id"])),
            "program_id": str(program["id"]),
            "program_name": program.get("name"),
            "weeks": weeks, "workouts": workouts, "exercises": exercises,
            "match_reasons": match.get("match_reasons") or [],
            "adaptation_summary": match.get("adaptation_summary") or [],
            "warnings": match.get("warnings") or [],
            "needs_human_review": bool(match.get("needs_human_review")),
            "created_at": job.get("created_at"),
        })
    return out


def get_plan_review(coach_id: str, job_id: str) -> Dict[str, Any]:
    from app.services import coaching_programs
    rows = (
        get_coaching_supabase().table("coaching_plan_jobs").select("*")
        .eq("id", job_id).limit(1).execute().data or []
    )
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if str(job.get("coach_id")) != str(coach_id):
        raise PermissionError("not_your_job")
    program = coaching_programs.get_program(str(job["program_id"])) if job.get("program_id") else None
    if not program:
        raise LookupError("draft_program_not_found")
    return {
        "job_id": str(job["id"]),
        "client_id": str(job["client_id"]),
        "client_name": _client_name_for(str(job["client_id"])),
        "status": job.get("status"),
        "program": {
            "id": str(program["id"]),
            "name": program.get("name"),
            "description": program.get("description"),
            "weeks": program.get("weeks") or [],
        },
        "nutrition_markdown": job.get("nutrition_markdown"),
        "match_info": (job.get("input_snapshot") or {}).get("template_match") or {},
    }
```

- [ ] **Step 4: Add request models + endpoints in `coaching_coach.py`**

Near the other Pydantic request models (top of file, after the existing `ProgramUpdateRequest`-style models), add:

```python
class PlanReviewEditRequest(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    weeks: Optional[List[Dict[str, Any]]] = None


class PlanReviewRegenerateRequest(BaseModel):
    overrides: Optional[Dict[str, Any]] = None
```

Add the endpoints after the existing `update_program` route (around line 1353). Reference `coaching_plan_delivery` (import it at the top of the file alongside the other service imports if not present: `from app.services import coaching_plan_delivery`):

```python
@router.get("/me/plan-reviews")
def list_plan_reviews(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    try:
        return {"reviews": coaching_plan_delivery.list_plan_reviews(coach["id"])}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load plan reviews: {exc}") from exc


@router.get("/me/plan-reviews/{job_id}")
def get_plan_review(job_id: str, coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    try:
        return coaching_plan_delivery.get_plan_review(coach["id"], job_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load plan review: {exc}") from exc


@router.patch("/me/plan-reviews/{job_id}")
def edit_plan_review(
    job_id: str,
    body: PlanReviewEditRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    review = coaching_plan_delivery.get_plan_review(coach["id"], job_id)  # validates ownership + status
    if review.get("status") != "pending_review":
        raise HTTPException(status_code=409, detail="Plan is not pending review.")
    patch = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
    if "name" in patch:
        patch["name"] = str(patch["name"]).strip()
    if not patch:
        raise HTTPException(status_code=400, detail="No fields to update.")
    try:
        updated = coaching_programs.update_program(review["program"]["id"], patch)
        if updated is None:
            raise HTTPException(status_code=404, detail="Draft program not found.")
        return coaching_plan_delivery.get_plan_review(coach["id"], job_id)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update plan: {exc}") from exc


@router.post("/me/plan-reviews/{job_id}/approve")
def approve_plan_review(job_id: str, coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    try:
        return coaching_plan_delivery.approve_plan_job(job_id, coach_id=coach["id"])
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not approve plan: {exc}") from exc


@router.post("/me/plan-reviews/{job_id}/regenerate")
def regenerate_plan_review(
    job_id: str,
    body: PlanReviewRegenerateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    review = coaching_plan_delivery.get_plan_review(coach["id"], job_id)  # validates ownership
    if review.get("status") != "pending_review":
        raise HTTPException(status_code=409, detail="Plan is not pending review.")
    try:
        coaching_plan_delivery.regenerate_plan_draft(job_id, overrides=body.overrides)
        return coaching_plan_delivery.get_plan_review(coach["id"], job_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not regenerate plan: {exc}") from exc
```

If `BaseModel` / `List` / `Dict` aren't already imported at the top of `coaching_coach.py`, add `from pydantic import BaseModel` and `from typing import Any, Dict, List, Optional` (most are already present — verify before adding).

- [ ] **Step 5: Run the test**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_coaching_plan_reviews_api.py -v`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/api/app/services/coaching_plan_delivery.py apps/api/app/routers/coaching_coach.py apps/api/tests/test_coaching_plan_reviews_api.py
git commit -m "feat(coaching): coach plan-review API (list/get/edit/approve/regenerate)"
```

---

### Task 4: Web API client — plan review functions + types

**Files:**
- Modify: `apps/web/src/lib/coachingApi.ts`

**Interfaces:**
- Consumes: existing `request<T>(path, { auth: "coach", method, body })`, existing `ProgramWeek` type.
- Produces: `PlanReviewCard`, `PlanReviewDetail` types; `listPlanReviews()`, `fetchPlanReview(jobId)`, `savePlanReview(jobId, patch)`, `approvePlanReview(jobId)`, `regeneratePlanReview(jobId, overrides?)`.

- [ ] **Step 1: Add types + functions**

Append near the existing program functions (after `generateProgram`, around line 1820):

```ts
export interface PlanReviewCard {
  job_id: string;
  client_id: string;
  client_name: string;
  program_id: string;
  program_name: string;
  weeks: number;
  workouts: number;
  exercises: number;
  match_reasons: string[];
  adaptation_summary: string[];
  warnings: string[];
  needs_human_review: boolean;
  created_at: string | null;
}

export interface PlanReviewDetail {
  job_id: string;
  client_id: string;
  client_name: string;
  status: string;
  program: { id: string; name: string; description: string | null; weeks: ProgramWeek[] };
  nutrition_markdown: string | null;
  match_info: Record<string, unknown>;
}

export function listPlanReviews(): Promise<{ reviews: PlanReviewCard[] }> {
  return request<{ reviews: PlanReviewCard[] }>("/me/plan-reviews", { auth: "coach" });
}

export function fetchPlanReview(jobId: string): Promise<PlanReviewDetail> {
  return request<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}`, { auth: "coach" });
}

export function savePlanReview(
  jobId: string,
  patch: { name?: string; description?: string; weeks?: ProgramWeek[] },
): Promise<PlanReviewDetail> {
  return request<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}`, {
    auth: "coach", method: "PATCH", body: patch,
  });
}

export function approvePlanReview(jobId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/me/plan-reviews/${encodeURIComponent(jobId)}/approve`, {
    auth: "coach", method: "POST",
  });
}

export function regeneratePlanReview(
  jobId: string,
  overrides?: Record<string, unknown>,
): Promise<PlanReviewDetail> {
  return request<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}/regenerate`, {
    auth: "coach", method: "POST", body: { overrides },
  });
}
```

- [ ] **Step 2: Type-check**

Run: `cd apps/web && npx tsc --noEmit`
Expected: no new errors from `coachingApi.ts`.

- [ ] **Step 3: Commit**

```bash
git add apps/web/src/lib/coachingApi.ts
git commit -m "feat(web): coachingApi plan-review client functions + types"
```

---

### Task 5: Web Programs page — review-first layout

**Files:**
- Modify: `apps/web/src/components/coaching/ProgramsPanel.tsx`

**Interfaces:**
- Consumes: `listPlanReviews`, `fetchPlanReview`, `savePlanReview`, `approvePlanReview`, `regeneratePlanReview`, `PlanReviewCard`, `PlanReviewDetail` from `@/lib/coachingApi`; the existing `BuildStep`, `ReviewStep`, `DoneStep`, `Draft`, `programToWeeks`, `draftToWeeks` in this file.
- Produces: a `PlanReviewQueue` section + a `reviewingJobId` flow. No new exported symbols.

- [ ] **Step 1: Add the review-queue state + loader**

In `ProgramsPanel`, add state and a loader near the existing library state:

```tsx
const [reviews, setReviews] = useState<PlanReviewCard[]>([]);
const [reviewsLoading, setReviewsLoading] = useState(false);
const [reviewingJobId, setReviewingJobId] = useState<string | null>(null);
const [showScratch, setShowScratch] = useState(false);

const loadReviews = async () => {
  setReviewsLoading(true);
  try {
    const { reviews: list } = await listPlanReviews();
    setReviews(list);
  } catch {
    /* non-fatal */
  } finally {
    setReviewsLoading(false);
  }
};

useEffect(() => { void loadReviews(); }, []);
```

Add the imports at the top:

```tsx
import {
  approvePlanReview,
  fetchPlanReview,
  listPlanReviews,
  regeneratePlanReview,
  savePlanReview,
  type PlanReviewCard,
} from "@/lib/coachingApi";
```

- [ ] **Step 2: Add the "open a review into the editor" flow**

Add a handler that loads a draft into the existing editor draft + switches to the build step, and wire approve to the review step:

```tsx
const openReview = async (jobId: string) => {
  setError(null);
  try {
    const detail = await fetchPlanReview(jobId);
    setReviewingJobId(jobId);
    setSelectedClientId(detail.client_id);
    setDraft({
      id: detail.program.id,
      name: detail.program.name,
      description: detail.program.description ?? "",
      weeks: programToWeeks({ weeks: detail.program.weeks }),
    });
    setActiveWeek(0);
    setStep("build");
  } catch (e) {
    setError(e instanceof Error ? e.message : "Couldn't open the plan.");
  }
};

const approveReview = async () => {
  if (!reviewingJobId) return;
  setSaving(true);
  setError(null);
  try {
    await savePlanReview(reviewingJobId, {
      name: draft.name.trim(),
      description: draft.description.trim(),
      weeks: draftToWeeks(draft),
    });
    await approvePlanReview(reviewingJobId);
    setStep("done");
    setReviewingJobId(null);
    void loadReviews();
    void loadLibrary();
  } catch (e) {
    setError(e instanceof Error ? e.message : "Couldn't approve the plan.");
  } finally {
    setSaving(false);
  }
};

const regenerateReview = async (jobId: string) => {
  try {
    await regeneratePlanReview(jobId);
    void loadReviews();
  } catch (e) {
    setError(e instanceof Error ? e.message : "Couldn't regenerate the plan.");
  }
};
```

- [ ] **Step 3: Branch publish vs approve in the review step**

Where the panel renders `step === "review"`, when `reviewingJobId` is set the final action approves; otherwise it publishes as today. Update the `ReviewStep` usage:

```tsx
) : step === "review" ? (
  <ReviewStep
    draft={draft}
    totals={totals}
    saving={saving}
    publishLabel={
      reviewingJobId
        ? `Approve & send to ${selectedClient ? clientDisplayName(selectedClient) : "client"}`
        : publishLabel
    }
    onBack={() => setStep("build")}
    onPublish={() => (reviewingJobId ? void approveReview() : void publish())}
  />
```

- [ ] **Step 4: Render the review queue + reorder the page**

Replace the top-of-panel layout so that when not actively building/reviewing (`step === "start"` and not `showScratch`), the page leads with the queue, then the library, then a small "Build from scratch" button. Add a `PlanReviewQueue` component to this file:

```tsx
function PlanReviewQueue({
  reviews,
  loading,
  onReview,
  onRegenerate,
}: {
  reviews: PlanReviewCard[];
  loading: boolean;
  onReview: (jobId: string) => void;
  onRegenerate: (jobId: string) => void;
}) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[22px] font-semibold tracking-[-0.3px] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}>
          Needs review
        </h2>
        <p className="mt-1 text-sm text-text-muted">
          Plans FitFo generated from your clients&apos; intake. Review and edit before they go out.
        </p>
      </div>
      {loading && reviews.length === 0 ? (
        <div className={`${panelCard} flex items-center gap-3 text-sm text-text-muted`}>
          <Loader2 size={18} className="animate-spin text-primary" /> Loading…
        </div>
      ) : reviews.length === 0 ? (
        <div className={`${panelCard} text-sm text-text-muted`}>
          No plans waiting — you&apos;re all caught up.
        </div>
      ) : (
        <div className="grid gap-3">
          {reviews.map((r) => (
            <div key={r.job_id} className={`${panelCard} flex flex-wrap items-center justify-between gap-4`}>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-text-primary">
                  {r.client_name}
                  {r.needs_human_review ? (
                    <span className="ml-2 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                      Needs attention
                    </span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-[13px] text-text-muted">
                  {r.program_name} · {r.weeks} weeks · {r.workouts} workouts
                </p>
                {r.adaptation_summary.slice(0, 2).map((s, i) => (
                  <p key={i} className="mt-1 text-[12.5px] text-text-secondary">• {s}</p>
                ))}
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={() => onRegenerate(r.job_id)} className={ghostBtn}>
                  Regenerate
                </button>
                <button type="button" onClick={() => onReview(r.job_id)} className={primaryBtn}>
                  Review &amp; edit
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
```

In the panel body, gate the start screen behind `showScratch`. When `step === "start"` and not `showScratch`, render the queue + library + a "Build from scratch" button instead of the brief wizard:

```tsx
{step === "start" && !showScratch ? (
  <div className="space-y-8">
    <PlanReviewQueue
      reviews={reviews}
      loading={reviewsLoading}
      onReview={(id) => void openReview(id)}
      onRegenerate={(id) => void regenerateReview(id)}
    />
    <ProgramLibrarySection
      error={libraryError}
      library={library}
      loading={libraryLoading}
      onRetry={() => void loadLibrary()}
    />
    <div className="flex justify-center border-t border-border-soft pt-6">
      <button type="button" onClick={() => { resetFlow(); setShowScratch(true); }} className={ghostBtn}>
        <Plus size={16} /> Build a program from scratch
      </button>
    </div>
  </div>
) : step === "start" ? (
  <LaunchBriefStep
    /* ...existing props unchanged... */
  />
) : step === "build" ? (
  /* ...existing BuildStep... */
```

Also: hide the duplicate bottom `ProgramLibrarySection` (the existing `{step !== "done" ? <ProgramLibrarySection .../> : null}`) when `step === "start" && !showScratch`, since the queue view already renders it. Change that condition to:

```tsx
{step !== "done" && !(step === "start" && !showScratch) ? (
  <ProgramLibrarySection ... />
) : null}
```

When the scratch flow finishes or the user backs out, reset `showScratch` to `false` (in `resetFlow` add `setShowScratch(false);` and in `DoneStep`'s `onAnother`).

- [ ] **Step 5: Fix the stepper labels**

In `Stepper`, rename the labels to be honest:

```tsx
const steps: { key: Step; label: string }[] = [
  { key: "start", label: "Brief" },
  { key: "build", label: "Edit" },
  { key: "review", label: "Send" },
];
```

(When reviewing a generated plan there is no brief; that's acceptable — the stepper still reads Edit → Send as the coach moves build → review.)

- [ ] **Step 6: Type-check + lint**

Run: `cd apps/web && npx tsc --noEmit && npx eslint src/components/coaching/ProgramsPanel.tsx`
Expected: no new errors.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/components/coaching/ProgramsPanel.tsx
git commit -m "feat(web): review-first Programs page with plan-review queue + approve flow"
```

---

### Task 6: Mobile — "your coach is finalizing your plan" placeholder

**Files:**
- Modify: the mobile screen that renders coaching plan-delivery status (find via grep below)
- Test: manual (no RN test harness for this screen)

**Interfaces:**
- Consumes: the client plan-status response from the backend, which now returns `status: "pending_review"` (Task 2h).

- [ ] **Step 1: Locate the plan-status UI**

Run (via the repo search tools):
- Grep for the status strings the client screen switches on: `rg -n "generating|deliver_at|plan.*ready|finalizing" apps/mobile/src`
- Grep for the API call that fetches delivery: `rg -n "plan-delivery|planDelivery|get_plan_delivery|plan_status" apps/mobile/src apps/api/app/routers/coaching_client.py`

Identify the component that renders the "your plan is being generated / is on its way" state and the field it reads (`status` and/or `deliver_at`).

- [ ] **Step 2: Add the `pending_review` branch**

In that component, add a case for `status === "pending_review"` that renders a friendly card reusing the existing illustration/styles used for the "generating" state, with copy:
- Title: `Your coach is finalizing your plan`
- Body: `{coachName} is reviewing your program. You'll get a notification the moment it's ready.`

Treat `pending_review` like the existing "pending/generating" state for everything else (no calendar entries, no nutrition shown). Do **not** show a countdown/`deliver_at` for `pending_review` (the wait is coach-driven, not time-driven).

Example shape (adapt to the actual component's prop/state names found in Step 1):

```tsx
if (status === "pending_review") {
  return (
    <PlanStatusCard
      title="Your coach is finalizing your plan"
      body={`${coachName || "Your coach"} is reviewing your program. You'll get a notification the moment it's ready.`}
    />
  );
}
```

- [ ] **Step 3: Verify**

Run TypeScript check for the mobile app:
`cd apps/mobile && npx tsc --noEmit`
Expected: no new errors. Manually confirm the screen renders the new copy when `status === "pending_review"` (e.g. temporarily stub the status).

- [ ] **Step 4: Commit**

```bash
git add apps/mobile/src
git commit -m "feat(mobile): show 'coach is finalizing your plan' for pending_review plans"
```

---

### Task 7: End-to-end verification

**Files:** none (verification only)

- [ ] **Step 1: Run the full touched backend suite**

```bash
cd apps/api && .venv/bin/python -m pytest \
  tests/test_coaching_plan_review_gate.py \
  tests/test_coaching_plan_reviews_api.py \
  tests/test_coaching_plan_delivery_template_first.py \
  tests/test_coaching_programs.py \
  tests/test_coaching_coach.py -v
```
Expected: ALL PASS.

- [ ] **Step 2: Web build sanity**

```bash
cd apps/web && npx tsc --noEmit
```
Expected: no errors.

- [ ] **Step 3: Manual smoke (staging/local)**

- With `REQUIRE_COACH_PLAN_REVIEW` unset (on): trigger a client intake → confirm no client push, a `pending_review` job exists, a `draft` program exists, no `scheduled_workouts` written, the coach sees the plan under Programs → Needs review.
- Open the plan, edit a day, approve → confirm the calendar is written, the program flips to `active`, the client receives exactly one `plan_ready` push, and the job is `ready`.
- Regenerate a pending plan → confirm the old draft is `archived` and a new draft replaces it, still `pending_review`.
- Set `REQUIRE_COACH_PLAN_REVIEW=0` → confirm auto-send still works end-to-end.

- [ ] **Step 4: Commit (if any verification fixups were needed)**

```bash
git add -A
git commit -m "test(coaching): verify plan review gate end-to-end"
```

---

## Self-Review

**Spec coverage:**
- Migration / `pending_review` + `reviewed_at`/`approved_by` → Task 1.
- Backend split (`generate_plan_draft`/`approve_plan_job`/`regenerate_plan_draft`, flag, calendar extraction, `supersede` extension, `get_plan_delivery`) → Task 2.
- Coach notification → Task 2 (Step 3).
- Coach API (list/get/edit/approve/regenerate) → Task 3.
- Web API client → Task 4.
- Review-first Programs page + reused editor + honest stepper + build-from-scratch → Task 5.
- Mobile placeholder → Task 6.
- Edge cases (supersede clears pending_review; flag-off regression; idempotent approve) → Tasks 2 & 7.

**Placeholder scan:** No "TBD"/"handle errors"-style placeholders; every code step includes concrete code. Task 6 is the one task that requires a grep-to-locate step because the mobile component name isn't known from the spec exploration; the step gives the exact grep commands and the exact copy/branch to add.

**Type consistency:** `generate_plan_draft(job, *, now)`, `approve_plan_job(job_id, *, coach_id, now=None)`, `regenerate_plan_draft(job_id, *, overrides=None, now=None)`, `_scheduled_items_from_weeks(weeks)`, `_create_scheduled_calendar(job, snapshot, scheduled_items, sessions_per_week, total_weeks, *, now)` are used with identical names/signatures across Tasks 2 and 3. Web `PlanReviewCard`/`PlanReviewDetail` field names match the service dicts in Task 3 (`job_id`, `client_id`, `client_name`, `program_id`, `program_name`, `weeks`, `workouts`, `exercises`, `match_reasons`, `adaptation_summary`, `warnings`, `needs_human_review`, `created_at`; and `program.{id,name,description,weeks}`, `nutrition_markdown`, `match_info`). The web functions (`listPlanReviews`/`fetchPlanReview`/`savePlanReview`/`approvePlanReview`/`regeneratePlanReview`) match the endpoint paths in Task 3.

**Open risk to watch during execution:** `_create_scheduled_calendar` was extracted verbatim from `_apply_job`; confirm `_apply_job` still passes its existing tests after the extraction (Task 2 Step 5). On approve, the calendar is rebuilt from the **edited** program `weeks` via `_scheduled_items_from_weeks` (not the original `scheduled_workouts`), so a coach's edits are honored — verify the resulting `scheduled_workouts` count matches the edited weeks in the manual smoke (Task 7 Step 3).
