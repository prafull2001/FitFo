# Swim vertical (Nirv Swim School)

Swim is a **new sport engine on the same coaching OS**. It reuses billing,
entitlements, hub, week lock/reveal, calendar, check-ins and Whop chat, and adds
its own intake, program schema, renderer and logger. The lift path stays the
default everywhere.

---

## 1. Discriminator

`program_type` on `coaching_programs` was **already taken** — it holds the goal
taxonomy (`strength_recomp`, `fat_loss`, …) and is seeded by
`sql/060_coaching_starter_templates.sql`. Reusing it for `"swim"` would collide
with those seeds and with `apps/web/src/lib/coachingApi.ts`.

The vertical discriminator is a new, additive column named **`sport`**:

| Table                | Column | Values                    | Missing/NULL means |
| -------------------- | ------ | ------------------------- | ------------------ |
| `coaching_coaches`   | `sport`| `'lift' \| 'swim'`        | `lift`             |
| `coaching_programs`  | `sport`| `'lift' \| 'swim'`        | `lift`             |

* `coaching_coaches.sport` gates **intake** (needed before any program exists).
* `coaching_programs.sport` gates **rendering + logging** of an existing program.

Both are surfaced to the client:

* `GET /coaching/client/me` → `coach.sport`, `program.sport`
* `GET /coaching/client/hub` → `activeEntitlements[].coach.sport`

Reads are wrapped in the same defensive select-then-fallback pattern
`coaching_entitlements.get_active_entitlements` already uses for `tier`, so an
unapplied migration degrades to `lift` instead of 500-ing the hub.

## 2. Swim session schema (v1)

Swim sessions live **inside the existing `weeks[].workouts[]` array** so that
week lock/reveal, calendar scheduling and session-completion plumbing keep
working unchanged. They do **not** use `sets`/`reps`.

```jsonc
{
  "day": 1,
  "name": "Aerobic base + catch technique",
  "kind": "swim",          // discriminator on the workout itself
  "exercises": [],         // ALWAYS empty — lift parsers see a rest day and no-op
  "swim": {
    "version": 1,
    "unit": "yd",                    // "yd" | "m"
    "pool_length": 25,
    "environment": "pool",           // "pool" | "open_water"
    "total_distance": 2200,
    "estimated_minutes": 60,
    "target_rpe": 6,                 // 1–10, the recommended RPE for the session
    "blocks": [
      {
        "kind": "warmup",            // warmup|drill|main|pull|kick|swim|cooldown|strength
        "label": "Warm-up",
        "text": "400 easy free, breathe every 3",
        "distance": 400,
        "rationale": "Raises HR gradually and grooves bilateral breathing."
      }
    ],
    "rationale": "Why this session exists in the block."
  }
}
```

`swim.blocks[].text` is the TrainingPeaks-style plain text the app renders
verbatim. Drill videos attach to blocks later without a schema change.

**Why `exercises: []` rather than a sibling `sessions[]` array:** every lift
consumer already treats a workout with zero exercises as a rest day and skips
it, so an unguarded lift code path meets a swim week and does nothing rather
than crashing. A sibling array would make swim weeks look empty to
`isProgramWeekLocked`, breaking reveal.

## 3. Type guards

* API — `app/services/swim_program.py`: `is_swim_program`, `is_swim_workout`,
  `swim_payload`, `normalize_swim_session`, `validate_swim_week`.
* Mobile — `src/lib/swimProgram.ts`: `isSwimProgram`, `isSwimWorkout`,
  `swimPayload`, `swimSessionsForWeek`, `resolveSwimSessionToStart`,
  `swimSessionPlainText`.

Both default to lift when the discriminator is absent or unrecognised.

## 4. Shared files touched (and why it is safe)

| File | Change | Safety |
| ---- | ------ | ------ |
| `services/coaching_entitlements.py` | select `sport` on the coach row, fallback select without it | Additive field; lift callers ignore it |
| `services/coaching_hub.py` | `_hub_coach_display` emits `sport` | Additive key |
| `services/coaching_client.py` | `_coach_public` selects + normalises `sport` | Additive key on `/me` |
| `services/coaching_programs.py` | `sport` added to the select ladder; optional `sport=` kwarg on `create_program` | Column dropped on `42703` like `updated_at` already is; the kwarg is omitted from the insert unless passed, so every lift insert is byte-identical |
| `services/coaching_week_generator.py` | dispatch to the swim generator when `is_swim_program` | Guarded by the discriminator; the lift template/spec/dynamic branches are untouched |
| `mobile/src/lib/coachHub.ts` | `planProgressSummary` counts swim sessions | Guard is `\|\| isSwimWorkout(w)`, false for every lift workout; lift arithmetic unchanged |
| `mobile/src/components/coachhub/HubPlanScreen.tsx` | export becomes a 2-line dispatcher; the lift body moves verbatim into `LiftPlanScreen` | Two components ⇒ independent hook orders; lift render path unchanged |
| `mobile/src/types/index.ts` | optional `sport` / `kind` / `swim` fields | All optional |
| `web/app/[handle]/checkout/EmbeddedCoachingCheckout.tsx` | reads an `offer_id` query param and forwards it | No existing link sets it, so Jesse/JN resolve the default offer exactly as before; a stale id already falls back to the default inside `startCoachingCheckout` |
| `apps/mobile/.../CoachHub.tsx`, `CoachingTabScreen.tsx` | pass `accessToken` to `HubPlanScreen` | One added prop, optional |
| `web/.../ProgramsPanel.tsx` | swim-aware draft load/save + `SwimSessionEditor` | Detected via `sport` / swim workouts; lift editor path unchanged. Lift AI edit + cardio tab hidden for swim. |
| `coaching_coach.py` `/me` + create/bulk assign | exposes `sport`; stamps swim on create when coach/weeks are swim | Additive; lift inserts omit `sport` |

Everything else is new files.

## 4b. Post-session logging flow

Logging is reachable in one tap from the session list (a `Log` pill on each row)
as well as from inside an expanded session. It opens a full-screen, one-question-
per-screen flow that mirrors the intake's shape:

```
status ──▶ effort (RPE) ──▶ volume ──▶ notes ──▶ recap ──▶ save
   └── "Missed it" ────────────────────▶ notes ──▶ recap ──▶ save
```

* **Status** (`completed | modified | partial | skipped`) is asked first because
  it changes what the rest of the flow means: RPE 8 on a finished session and
  RPE 8 on one that was cut short are opposite signals for the weekly rebuild.
  It lives in `coaching_swim_session_logs.status`
  (`236_swim_session_log_status.sql`); NULL/unknown reads as `completed`, which
  is what logging a session used to imply.
* **Effort** marks the prescribed RPE on the scale with a dashed outline and
  reports the gap ("Harder than planned"). ±1 counts as on target — RPE isn't
  precise enough to act on a single point.
* **Volume** prefills the prescribed distance for a finished session (one tap)
  but starts blank for a shortened one, and offers all/¾/half quick picks.
  Optional — nobody is blocked from logging.
* **Missed** sessions skip effort and volume entirely and ask what got in the
  way. The service nulls `actual_rpe` / `completed_distance` on write so
  re-logging over an earlier entry can't leave stale numbers behind.

Branching lives in `mobile/src/lib/swimSessionLog.ts` (pure, covered by
`swimSessionLog.test.ts`); `SwimSessionLogFlow.tsx` only renders. Re-opening a
logged session rehydrates the flow for editing rather than restarting it.

## 5. Deliberately NOT touched

`program_agent_v2_*`, `coaching_spec_program.py`, `coaching_dynamic_program.py`,
`coaching_template_adapter.py`, `ActiveWorkoutScreen.tsx`,
`coachingProgramPlan.ts` conversion helpers, Jacob & Nuno / Jesse funnels and
their offers.

## 6. Extending the AI next

`swim_program.py` currently builds a 4-week block from parameterised templates
(`build_swim_block` → `build_swim_week`). To swap in an LLM, replace
`build_swim_week` with a call that returns the same week payload and keep
`validate_swim_week` as the gate — the renderer, logger and reveal mechanics are
schema-driven and need no change. PRD progression rules (10–15 % on build weeks,
3-on/1-deload, CSS test in week 1, equipment-gated drills, taper) live in
`app/services/swim_programming_rules.py` so the template builder and a future
generator share one source of truth. `test_swim_program.py::TestProgressionRules`
asserts the band, so a generator that drifts outside it fails CI.

Phase 5 (end-of-week batched rebuild) plugs into
`swim_week_generator.reveal_next_week`: it already reads
`coaching_swim_session_logs` territory via `swim_intake.list_swim_session_logs`
and is called from the shared check-in trigger.

## 7. Manual test checklist

**Lift regression (must be unchanged):**
1. Open a Jacob & Nuno / Jesse client's Training Plan — sessions and exercises render as before.
2. Start a workout, log sets, finish — the finish modal behaves as before.
3. Submit the weekly check-in — the next week unlocks and appears.
4. Community programming and `program_agent_v2` clients open their plans normally.
5. `/jesse` apply → checkout still mounts embedded Stripe with the same price.

**Swim (new):**
1. `/nirv` → apply → "Ready to start now" → embedded Stripe mounts at $50/mo (or $135/3mo when the quarterly plan is picked).
2. Redeem the access code in the app → Coach hub shows Nirv.
3. Training Plan shows the swim intake, not the lift intake.
4. Complete intake → week 1 appears with plain-text sessions and rationales; weeks 2–4 read as locked.
5. Tap `Log` on a session row → status → RPE → distance → notes → recap → save. The row badge turns to a check and the subtitle becomes the logged summary.
6. Tap `Edit` on that row → the flow reopens with the saved answers, not a blank form.
7. Log another session as "Missed it" → effort and volume steps are skipped, the badge shows a dash.
8. Submit the weekly check-in → week 2 fills in with ~12 % more volume.
