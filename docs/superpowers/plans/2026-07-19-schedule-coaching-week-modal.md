# Schedule Coaching Week Modal — Implementation Plan

> Spec: `docs/superpowers/specs/2026-07-19-schedule-coaching-week-modal-design.md`

## Files

- `apps/api/app/services/coaching_program_schedule.py` — accept explicit weekday assignments
- `apps/api/app/routers/coaching_client.py` — extend `ScheduleProgramRequest`
- `apps/api/tests/test_coaching_program_schedule.py` — assignment tests
- `apps/mobile/src/lib/api.ts` — pass assignments
- `apps/mobile/src/components/ScheduleCoachingWeekModal.tsx` — new full-screen modal
- `apps/mobile/src/components/coachhub/HubPlanScreen.tsx` — open modal + Edit label
- `apps/mobile/App.tsx` / `CoachingTabScreen.tsx` / `CoachHub.tsx` — wire save + props

## Tasks

1. API: assignments validation + date placement + tests
2. Mobile API client
3. Modal UI
4. Wire HubPlanScreen Schedule/Edit CTA
5. Manual verify path documented in spec
