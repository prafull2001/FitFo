# Coaching Cardio Plan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let coaches prescribe weekday cardio (what / minutes / notes) as editor step 2, and let athletes run/log it from a Plan Cardio tab with a ±1/±5 timer.

**Architecture:** Store `weeks[].cardio[]` on the program JSON. Coach web adds a Cardio editor tab. Client APIs schedule weekdays + insert `coaching_cardio_logs` with `source_cardio_id`. Mobile Plan gets Program|Cardio + schedule modal + timer screen.

**Tech Stack:** FastAPI/Supabase, Next.js ProgramsPanel, React Native HubPlanScreen

## Global Constraints

- Mon=0 … Sun=6 weekdays
- duration_min 5–180 when any day selected; empty cardio allowed
- Log elapsed minutes (min 1) on Finish
- No new Coaching bottom-nav tab

---

### Task 1: Types + SQL + API schedule/log

**Files:**
- Create: `apps/api/sql/181_coaching_cardio_plan.sql`
- Modify: `apps/api/app/services/coaching_program_schedule.py` (or new `coaching_cardio_plan.py`)
- Modify: `apps/api/app/routers/coaching_client.py`
- Modify: `apps/web/src/lib/coachingApi.ts`, `apps/mobile/src/types/index.ts`, `apps/mobile/src/lib/api.ts`
- Test: `apps/api/tests/test_coaching_cardio_plan.py`

- [x] Add `source_cardio_id` / `program_week` columns on `coaching_cardio_logs`
- [x] `POST /coaching/client/schedule-cardio` + `POST /coaching/client/cardio-logs`
- [x] Passthrough `weeks[].cardio` on program save (verify no strip)
- [x] Tests for schedule remap + log insert

### Task 2: Coach web Cardio step

**Files:**
- Modify: `apps/web/src/components/coaching/ProgramsPanel.tsx`

- [x] editorTab: workout | cardio | nutrition
- [x] Stepper 1/2/3 + Cardio UI (weekday chips + what/how much/notes)
- [x] Draft round-trip `cardio[]` on save/load

### Task 3: Mobile Cardio tab + schedule + timer

**Files:**
- Modify: `apps/mobile/src/components/coachhub/HubPlanScreen.tsx`
- Create: `apps/mobile/src/components/ScheduleCoachingCardioModal.tsx`
- Create: `apps/mobile/src/components/coachhub/CardioTimerScreen.tsx`
- Wire: `App.tsx` / `CoachingTabScreen` start + log handlers

- [x] Program | Cardio segment
- [x] Edit schedule modal
- [x] Timer ±1/±5 + Finish → log
- [x] Unit tests for clamp / weekday swap helpers
