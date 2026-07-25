# FitFo PostHog setup report

## Outcome

FitFo mobile now globally autocaptures touch events and records the active app
screen with every event. Stable labels were added to shared navigation, community,
notification, Apple sign-in, and Google sign-in controls. Unhandled mobile errors
are also captured.

The old generic PostHog iframe on Admin → Data was replaced with a native table
that summarizes button/touch labels by screen, total taps, unique users, and most
recent use across 7, 30, or 90 days.

## Production configuration

- EAS `development`, `preview`, and `production` environments now contain
  `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`.
- Mobile analytics will be active in builds produced after this configuration.
- The API needs the same public token and ingestion host for server event capture.
- The admin summary requires a server-only `POSTHOG_PERSONAL_API_KEY`,
  `POSTHOG_PROJECT_ID`, and `POSTHOG_API_HOST`. These were not available in this
  workspace and must be added to the API runtime before the live table can query
  PostHog. The personal key must never be exposed to mobile or browser code.

## Event coverage

| Event | Purpose | Source |
| --- | --- | --- |
| `$autocapture` | Every mobile button/touch with element labels and screen context | `apps/mobile/App.tsx` |
| `$screen` | App screen transitions and current screen registration | `apps/mobile/App.tsx` |
| `$exception` | Uncaught exceptions and unhandled promise rejections | `apps/mobile/src/lib/posthog.ts` |
| `account_created_server` | Server-confirmed signup by authentication method | `apps/api/app/routers/auth.py` |
| `workout_saved_server` | Server-confirmed completed workout persistence | `apps/api/app/routers/completed_workouts.py` |
| `subscription_lifecycle_processed` | Server-confirmed RevenueCat webhook processing | `apps/api/app/routers/revenuecat.py` |

The existing FitFo project predominantly uses `snake_case` custom event names, so
the new server events follow that established format. PostHog-reserved SDK events
retain their native `$` names.

## Admin summary

The authenticated endpoint is:

`GET /admin/posthog/button-taps?days=30&limit=150`

It reads recent `$autocapture` events with a personal API key, extracts stable
labels from PostHog's element hierarchy, groups them by FitFo screen, and returns a
bounded summary. Reads are capped at 5,000 events per request and the response
reports when that cap was reached.

## PostHog dashboard

The requested PostHog dashboard and insight links could not be created because no
PostHog MCP/dashboard connector is installed in this workspace. The equivalent
button summary is implemented directly in FitFo Admin → Data, and the page retains
an “Open in PostHog” shortcut.

## Validation

- 46 focused API tests passed, including new aggregation and capture tests.
- API application and new routes imported successfully.
- Web TypeScript and edited-file ESLint checks passed.
- Mobile project-wide TypeScript remains blocked by unrelated pre-existing type
  errors; no reported error pointed to the new PostHog bootstrap, screen tracking,
  or labeled shared-button changes.
- Repository whitespace/diff checks passed.

## $30 community programming instrumentation

The deterministic community programming flow adds the following events:

| Event | Source | Success boundary |
| --- | --- | --- |
| `community30_intake_started` | Mobile | Six-question intake first becomes visible |
| `community30_intake_completed` | API | Valid intake is persisted |
| `community30_program_assigned` | API | Versioned template and exercise assignments are persisted |
| `community30_workout_started` | Mobile | The next prescribed workout is opened |
| `community30_workout_completed` | API | All two-set exercise logs are persisted |
| `community30_exercise_progressed` | API | A completed exposure advances weight, reps, or variation |
| `community30_weight_reduced` | API | Two consecutive full misses persist a weight reduction |
| `community30_checkin_completed` | API | The weekly check-in and resulting actions are persisted |
| `community30_deload_started` | API | Two poor-recovery check-ins persist a temporary deload |
| `community30_exercise_substituted` | API | An approved pain substitution is persisted |
| `community30_training_days_changed` | API | A schedule or split transition is persisted |

Server events use the authenticated profile as `distinct_id`, include stable
program/template/action identifiers, and exclude free-text restriction, pain,
workout-note, email, and display-name fields. Assignment, workout, check-in,
deload, and schedule events include deterministic `$insert_id` values where one
authoritative persistence record is available.

Recommended dashboard panels when PostHog dashboard access is connected:

- Intake started → intake completed → program assigned funnel
- Workout started → workout completed funnel
- Weekly unique members completing workouts and check-ins
- Progression action trend split by `action`
- Deload, weight-reduction, substitution, and training-day-change counts
- Exception trend filtered to `feature = community_programming`

Validation for this addition:

- API events execute only after the corresponding repository operation succeeds.
- Client events are limited to view/open actions that do not have a server
  persistence boundary.
- No restriction notes, pain notes, or workout notes are sent to PostHog.
- Dashboard creation was not attempted because no PostHog dashboard connector or
  management credentials are available in this workspace.
