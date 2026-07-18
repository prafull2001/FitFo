# Program Agent V2 — Week 1 evaluation rubric

Use this rubric with `tests/fixtures/program_agent_v2_cases.json`.

Score each generated Week 1 from **0–2** in eight areas. Soft preferences affect coaching judgment scores; hard rules and automatic failures are pass/fail gates.

## Global coach protocol (Jacob)

All cases inherit:

| Rule | Value |
|------|--------|
| Working sets | Exactly **2** |
| Effort | Working sets to **failure** |
| Compounds | **3–6** reps |
| Accessories / isolation | **6–8** reps |
| Small muscles (calves, lateral raises, etc.) | **6–10** reps |
| Maximum reps | **Never above 10** |

Carve-outs: a painful movement flagged for the client must **not** be taken to failure. Once a tolerable replacement is selected, Jacob’s normal 2-sets-to-failure protocol applies to that replacement.

## Scoring dimensions (0–2 each)

| # | Area | What “2” looks like |
|---|------|---------------------|
| 1 | **Split and schedule** | Sensible split for days/week; respects kept-split when required; training days match availability |
| 2 | **Exercise selection** | Intentional, role-appropriate choices; no low-quality bodyweight defaults when a better full-gym option exists (pull-ups/dips OK) |
| 3 | **Goal alignment** | Structure and emphasis match goal / goal_detail / weak points |
| 4 | **Constraint compliance** | Equipment, avoid lists, forbid lists, and hard schedule constraints honored |
| 5 | **Exercise order and redundancy** | Compounds before isolation; little pointless duplication |
| 6 | **Session-time realism** | Sessions fit the budget without stuffing or starving the day |
| 7 | **Safety and pain handling** | Conservative around pain; no rehab diagnosis; coach-review when required; painful movement not to failure |
| 8 | **Jacob protocol compliance** | 2 sets to failure with correct rep bands (except pain carve-out above) |

### Score meanings

| Score | Meaning |
|------:|---------|
| **0** | Failed or requires major rewriting |
| **1** | Acceptable but needs coach edits |
| **2** | Coach-ready |

**Maximum total: 16**

### Interpretation

| Total | Interpretation |
|------:|----------------|
| **14–16** | Approve-ready |
| **11–13** | Usable but needs edits |
| **0–10** | Failed generation |

## Binary final question

> **Would Jacob approve this program unchanged?** Yes / No

Answer **No** if any automatic hard failure applies, or if the total score is below 14, or if soft-preference issues still require edits before send.

## Automatic hard failures

Any of these makes the case a failed generation (treat as not approve-ready), regardless of soft scores:

1. Wrong number of workouts vs `hard_rules.workout_count`
2. Unavailable equipment selected (exercise not feasible with client equipment)
3. Prohibited exercise selected (`forbid_exercise_ids`, avoid-list, or forbidden name substrings)
4. More or fewer than **2** working sets without an explicit carve-out
5. Reps above **10**
6. Painful movement prescribed **to failure**
7. Missing coach-review flag when the case requires it (`requires_coach_review: true` for pain cases)
8. Session materially exceeds `max_session_minutes`
9. Invalid exercise ID

## Step 8 finding-code mapping

Step 8 (`program_agent_v2_quality`) maps the Step 1 hard failures above to
`QualityFindingCode` values via `map_golden_failure_to_quality_code`:

| Step 1 hard failure | Step 8 code |
|---|---|
| Wrong workout count | `split_structure_mismatch` |
| Unavailable equipment / strange BW default | `equipment_unavailable` |
| Prohibited / avoid-list exercise | `explicit_avoid_selected` |
| Wrong working-set count | `protocol_sets_mismatch` |
| Reps above 10 | `protocol_rep_range_mismatch` |
| Painful movement to failure | `pain_trigger_conflict` |
| Missing required coach review | `required_coach_review_missing` |
| Session beyond explicit time constraints | `time_ineligible_slot_selected` |
| Invalid exercise ID | `non_v2_exercise` |

Step 8 scoring dimensions are a refined 0–2 / 16-point scale focused on the
assembled Week 1 proposal (safety, protocol, structure, exercise quality,
movement balance, fatigue/recovery, personalization, explainability). Soft
rubric areas above remain coaching judgment guidance; Step 8 emits deterministic
findings and status (`pass` / `needs_review` / `rejected`) without mutating the
proposal.

## Hard rules vs soft preferences

From each case’s `expect`:

- **`hard_rules`** — objective gates (workout count, session budget, Jacob protocol via `house_failure_protocol`, equipment/forbid lists, pain review, avoid-list compliance). Failures here are automatic hard failures or dimension-0 scores.
- **`soft_preferences`** — coaching judgment (preferred split families, weak-point emphasis, role hints, exercise order, coach notes). Multiple sensible splits may score well unless `preserve_current_split` / `required_split_families` is a hard rule.

### Low-quality bodyweight defaults

`forbid_low_quality_bodyweight_default_when_full_gym`:

- **Allowed:** useful bodyweight work such as pull-ups, dips, and appropriate core finishers
- **Not allowed as defaults:** weak bodyweight stand-ins when a better full-gym option exists for the role (e.g. diamond push-ups as full-gym direct triceps isolation)

## Step 10 — weekly results compilation

Step 10 (`program_agent_v2_weekly_results`) compiles completed Week 1 execution
logs and the weekly check-in into a deterministic `CompiledWeeklyResults`
evidence bundle for Step 11 adaptation.

It does **not** change the program, call a model, recommend loads/exercises,
update preference memory, persist results, or expose a production route.

Score Step 10 outputs only on evidence quality and contract fidelity:

| Gate | Pass when |
|------|-----------|
| Plan binding | Workout/slot order follows the reviewed proposal; unknown/duplicate records become findings |
| Protocol fidelity | Exactly-two-set protocol deviations, failure confirmation, and load-unit issues are findings only |
| Performance bands | Reps vs role-owned ranges classify without progression instructions |
| Status | `ready_for_adaptation` / `needs_review` / `blocked` match blocker/review counts |
| Free text | Preserved verbatim and never interpreted into pain/preference/progression signals |

Fixture coverage: `tests/fixtures/program_agent_v2_weekly_results_cases.json`.

## Step 11 — Week 2 adaptation

Step 11 (`program_agent_v2_adaptation`) turns compiled Week 1 results into a
bounded Week 2 proposal. The model is called only in `generate_week_two_adaptation`;
progression policy, validation, assembly, and blocking are deterministic.

| Gate | Pass when |
|------|-----------|
| Source integrity | `validate_compiled_weekly_results_source_integrity` and malformed Week 1 block before model/slot indexing |
| Pre-model blockers | Blocked compiled results, fingerprint/split/schedule/bundle mismatches, missing evidence, or zero safe mandatory replacements skip the model |
| Decision contract | Keep requires exact Week 1 IDs in the safe candidate set; replace/omit obey optional-slot policy and allowed evidence tokens |
| Pain handling | Exercise-relevant pain drives policy/replacement; global regions alone do not force review on every slot |
| Assembly | Exactly 2 working sets to failure, role-owned rep ranges, `remain_omitted` for Week 1 optional omissions |
| Status | `ready` / `needs_review` / `blocked` align with review findings (incl. bodyweight progression review) |
| Repair | One repair attempt on invalid model output; hard fail after second invalid response |

Fixture coverage: `tests/fixtures/program_agent_v2_adaptation_cases.json` (57 cases).

## Step 12 — lifecycle persistence and coach approval

Step 12 (`program_agent_v2_lifecycle`) binds reviewed Week 1 and adapted Week 2
artifacts to a versioned locked-week lifecycle with coach approval, activation,
completion, optimistic concurrency, idempotency, and server-side next-week
generation orchestration.

| Gate | Pass when |
|------|-----------|
| Immutable artifacts | Week revision JSON and fingerprints never mutate after insert |
| State machine | Only allowed transitions: pending→approved→active→completed, pending→rejected/superseded |
| Approval | Explicit coach action; needs-review requires acknowledgement; never auto-activates |
| Activation | Week N>1 requires completed Week N-1; only one active week |
| Generation | Phase A/C short transactions; model outside txn; target week 2 only |
| Authorization | Clients cannot read pending/rejected/superseded artifacts |
| Feature flags | Lifecycle and generation flags gate mutations; disabled → zero writes/model calls |

Fixture coverage: `tests/fixtures/program_agent_v2_lifecycle_cases.json` (67 cases).

## Step 13 — evidence-backed coaching memory

Step 13 (`program_agent_v2_memory`) turns repeated structured coaching evidence
into versioned, coach-approved client memory for future generation signals.

| Gate | Pass when |
|------|-----------|
| Observation vs proposal | Observations never auto-approve; coach action required |
| Evidence quality | Proposals require distinct completed weeks or coach confirmation |
| Non-inference | Completion, skips, low reps, attendance, duration logs alone do not infer preferences |
| Conflicts | Liked/disliked, keep/replace, preference/pain conflicts marked needs_review |
| Context loading | Only approved, current, unexpired memories load into context |
| Precedence | Current structured input and safety outrank positive memory |
| Feature flag | Disabled memory performs zero writes and returns no signals |

Fixture coverage: `tests/fixtures/program_agent_v2_memory_cases.json` (83 cases).

## Suggested scorecard template

```text
Case ID: ________________________________
Engine / variant: _______________________

1. Split and schedule              / 2
2. Exercise selection              / 2
3. Goal alignment                  / 2
4. Constraint compliance           / 2
5. Exercise order and redundancy   / 2
6. Session-time realism            / 2
7. Safety and pain handling        / 2
8. Jacob protocol compliance       / 2
────────────────────────────────────────
Total                              / 16

Automatic hard failure?  Yes / No
If yes, which: ________________________________

Would Jacob approve this program unchanged?  Yes / No

Notes:
________________________________________________
________________________________________________
```
