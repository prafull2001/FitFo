# Coach Plan Review Gate — Design

Date: 2026-06-29
Status: Draft (pending spec review)

## Goal

Stop automated coaching plans from being auto-sent to clients. Instead, every
AI-generated plan lands as a **draft the coach must review, edit, and approve**
before it reaches the client. The web Programs page becomes review-first
("mostly build and edit programs before they're sent out"), with build-from-scratch
as a small secondary action. The client sees a friendly "your coach is finalizing
your plan" placeholder until the coach approves.

## Background (current behavior)

The automated pipeline today does everything in one shot:

1. `coaching_plan_delivery.queue_plan(...)` inserts a `coaching_plan_jobs` row
   with `status='queued'` and a `deliver_at` window.
2. The scheduler `process_due_plan_jobs()` claims due jobs (`queued -> generating`)
   and calls `_apply_job(job)`.
3. `_apply_job` (`coaching_plan_delivery.py:701`) builds the template-first program
   payload, calls `coaching_programs.create_program(..., status='active')`, writes
   every `scheduled_workouts` row into the client's calendar, generates the nutrition
   plan, flips the job to `status='ready'` + `delivered_at`, and fires
   `coaching_notifications.notify_client_plan_ready(...)` (client push).

There is no point at which a coach can intervene. The web `ProgramsPanel.tsx`
leads with a generation wizard and lists a read-only "Your programs" library below.

Relevant existing facts the design relies on:

- `coaching_programs` rows already have a `status` column (`draft`/`active`/`archived`)
  and `is_template`. `coaching_programs._active_program(client_id)` only returns
  `status='active'` (or the first program if none active), so a `draft` row never
  surfaces as the client's active program.
- `coaching_programs.create_program(..., status=...)` exists; `update_program(program_id, patch)`
  exists and, when `patch.status == 'active'`, deactivates the client's other programs.
- `coaching_plan_jobs.status` is constrained to `('queued','generating','ready','failed')`
  (`apps/api/sql/056_automated_coaching_plans.sql`).
- The mobile plan-status endpoint reads from `coaching_plan_delivery.get_plan_delivery(client_id)`,
  which already returns a `status` field.
- Template-first generation is `build_template_first_program(snapshot) -> (payload, match_info)`,
  gated by `USE_TEMPLATE_FIRST_PROGRAMS` (default on).

## Non-goals

- No timeout-based auto-send safety net (explicitly declined): a plan waits in the
  queue indefinitely until the coach acts.
- No dismiss/reject or "swap to a library program" queue action this pass
  (only edit, approve, regenerate).
- The Whop chat "What's pop'n" → FitFo-branded empty state is tracked separately.

## Approach (chosen: A)

Reuse `coaching_programs` drafts and the existing `ProgramsPanel` editor. The
generation job creates a real `coaching_programs` row with `status='draft'` and
sets the job to a new `pending_review` status. The web Programs page leads with a
review queue of these drafts; opening one drops into the existing
`BuildStep`/`ReviewStep` editor. "Approve & send" materializes the calendar and
pushes the client. Build-from-scratch opens the same editor with an empty draft.

Rejected alternatives:
- **B (separate review entity + dedicated UI):** duplicates the editor and diverges
  auto-generated vs coach-built flows. More code, no benefit. Violates YAGNI.
- **C (approve-only, no inline edit):** under-delivers on the explicit "edit before
  sending" requirement.

## Detailed design

### 1. Data model (one migration)

New SQL migration `apps/api/sql/075_coaching_plan_review_gate.sql` (next free
number; highest existing is `074`):

- Drop and recreate the `coaching_plan_jobs.status` check constraint to add
  `pending_review`: `('queued','generating','pending_review','ready','failed')`.
- Add columns:
  - `reviewed_at timestamptz` — set when the coach approves.
  - `approved_by uuid references public.coaching_coaches(id) on delete set null`.

The draft program reuses the existing `coaching_programs` row + `status='draft'`;
the job's existing `program_id` FK links job → draft program. No new tables.

### 2. Backend split (`apps/api/app/services/coaching_plan_delivery.py`)

Split the monolithic `_apply_job` into three functions plus a flag helper. The
existing payload-build, calendar-write loop, nutrition, and push code is moved, not
rewritten.

- `REQUIRE_COACH_PLAN_REVIEW` flag (default ON; truthy set `{"1","true","yes","on"}`):
  `_require_review() -> bool`.

- `generate_plan_draft(job, *, now) -> dict` (scheduler path):
  - Builds `program_payload` via the existing template-first/legacy branch.
  - Calls `coaching_programs.create_program(..., status='draft')`.
  - Generates nutrition (`generate_nutrition_plan`), stores `nutrition_plan` +
    `nutrition_markdown` + `program_id` + `template_match` on the job.
  - Sets job `status='pending_review'`.
  - Notifies the **coach** via a new
    `coaching_notifications.notify_coach_plan_needs_review(coach_id, client_id, ...)`.
  - Does **not** create `scheduled_workouts`; does **not** push the client.

- `approve_plan_job(job_id, *, coach_id, now) -> dict`:
  - Loads the job (must be `pending_review`) and its draft program (re-read so coach
    edits are included).
  - Cancels future automation-created `scheduled_workouts` (existing logic) and writes
    the calendar from the draft program's weeks (the existing
    `_scheduled_workout_plan` + `create_scheduled_workout` loop, sourced from the saved
    program rather than a freshly-built payload).
  - Flips the draft program to `status='active'` via `update_program` (deactivates
    others).
  - Sets job `status='ready'`, `delivered_at`, `reviewed_at=now`, `approved_by=coach_id`.
  - Fires the existing `notify_client_plan_ready(...)` push. This is the **only**
    client notification.

- `regenerate_plan_draft(job_id, *, overrides=None, now) -> dict`:
  - Archives the current draft program for the job (`status='archived'`, never hard
    delete), re-runs
    `generate_plan_draft` logic with optional `overrides` merged into the snapshot,
    leaving the job in `pending_review`.

- When `_require_review()` is **off**, `_apply_job` keeps today's behavior
  (generate + activate + calendar + client push in one shot). When on,
  `process_due_plan_jobs` routes claimed jobs through `generate_plan_draft`.

- `supersede_pending_plan_jobs(client_id)` is extended to also fail/clear
  `pending_review` jobs (and archive their draft programs) when a coach manually
  assigns a program.

### 3. Coach API (`apps/api/app/routers/coaching_coach.py`)

All gated by the existing coach-auth dependency. New endpoints:

- `GET /me/plan-reviews` → `{ reviews: [{ job_id, client_id, client_name,
  program_id, program_name, weeks, workouts, exercises, match_reasons,
  adaptation_summary, warnings, needs_human_review, created_at }] }` for the coach's
  `pending_review` jobs.
- `GET /me/plan-reviews/{job_id}` → full draft program in the editor shape
  (`name, description, weeks[]`), plus `nutrition_markdown` and `match_info`.
- `PATCH /me/plan-reviews/{job_id}` `{ name?, description?, weeks? }` → save edits to
  the draft program via `update_program`; returns the updated draft. Must reject if the
  job is not `pending_review`.
- `POST /me/plan-reviews/{job_id}/approve` → `approve_plan_job(...)`; returns the
  delivery result. 409 if not `pending_review`.
- `POST /me/plan-reviews/{job_id}/regenerate` `{ overrides? }` → `regenerate_plan_draft(...)`.

`apps/web/src/lib/coachingApi.ts` gets matching client functions:
`listPlanReviews`, `fetchPlanReview`, `savePlanReview`, `approvePlanReview`,
`regeneratePlanReview`, plus a `PlanReview` type.

### 4. Web Programs page (`apps/web/src/components/coaching/ProgramsPanel.tsx`)

Reorder the panel to be review-first. Three stacked sections:

1. **Needs review** (primary, top): one card per `pending_review` plan — client name,
   summary line ("Foundation Hypertrophy · 8 weeks · 24 workouts"), AI adaptation
   notes/warnings (and a "flagged for human review" badge when `needs_human_review`),
   with **Review & edit** and **Regenerate** actions. Empty state: "No plans waiting —
   you're all caught up."
2. **Your programs**: the existing `ProgramLibrarySection`, unchanged.
3. **Build from scratch**: a small secondary button (no longer the page's hero) that
   opens the existing brief → build → review editor with an empty draft.

"Review & edit" fetches the draft via `fetchPlanReview` and loads it into the existing
`BuildStep` → `ReviewStep`. Edits autosave (or save-on-continue) through `savePlanReview`.
The final action reads **"Approve & send to {client}"** and calls `approvePlanReview`.
On success it shows the existing `DoneStep` ("sent to {client}").

Fix the `Stepper` labels to be honest: **Edit → Review → Send** (currently the
internal `start/build/review` steps are mislabeled `Build/Review/Launch`).

### 5. Mobile client placeholder

`get_plan_delivery(client_id)` already returns `status`. Surface `pending_review`
through the client plan-status endpoint/response and render a friendly state in the
mobile screen that currently shows plan-generation/active-plan status: *"Your coach is
finalizing your plan"* with the existing illustration, replacing the "your plan is
generating" copy for this state. No calendar entries exist yet (they're created on
approval), so nothing else changes for the client until approval.

### 6. Error handling

- Approve is idempotent-guarded: a job already `ready` returns 409 (or a no-op success);
  the calendar write must not double-insert (cancel-then-create, as today).
- Generation failures keep the existing `failed` + `error_message` path; the coach
  queue can show failed jobs with a "regenerate" affordance (optional, low priority).
- Approve/regenerate must verify the job belongs to the requesting coach.

### 7. Testing

Backend (`unittest`/pytest in `apps/api`):
- `generate_plan_draft` sets `pending_review`, creates a `draft` program, generates
  nutrition, writes **no** `scheduled_workouts`, sends **no** client push, notifies coach.
- `approve_plan_job` writes the calendar from the (edited) draft, activates the program,
  sets `ready`/`delivered_at`/`reviewed_at`/`approved_by`, sends exactly one client push.
- `regenerate_plan_draft` replaces the draft and stays `pending_review`.
- Flag off → `_apply_job` auto-send behavior unchanged (regression).
- `supersede_pending_plan_jobs` clears `pending_review` jobs + archives drafts.

Web: queue renders from `listPlanReviews`; "Approve & send" calls `approvePlanReview`;
editor loads and saves a draft.

## Success criteria

- Submitting an intake no longer pushes a plan to the client; it appears in the coach's
  "Needs review" queue instead.
- A coach can open, edit, and approve a generated plan; only then does the client get the
  calendar + push.
- A coach can regenerate a pending plan.
- The client sees "your coach is finalizing your plan" while a plan is `pending_review`.
- Build-from-scratch still works via the existing editor.
- `REQUIRE_COACH_PLAN_REVIEW=0` restores today's auto-send.
- New + existing backend tests pass; no TypeScript errors.
