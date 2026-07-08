# fitfo-planner

Standalone meal-planning microservice for FitFo. Adapts Culin (recipe
generation + flavor engine) and Layer1 (nutrition scoring) into two
contracts FitFo calls directly:

- `POST /fitfo/v1/goals` — sync, deterministic daily macro targets (no LLM).
- `POST /fitfo/v1/plans` — async job that fills FitFo's `weekly_programs ->
  days -> meals[]` skeleton with Culin-generated, Layer1-scored recipes.

FitFo runs this image **in their own VPC**, with their own Postgres and
their own LLM key (used on the Culin side). See "Deploy runbook" below.

## Why it looks the way it does

- **FitFo owns meal count/slots.** We never invent meal objects — `/plans`
  only fills in `recipe` + `nutrition` + `adherence` on the meals FitFo sent.
- **Identical parameter buckets share one Culin generate.** Clients (or
  different days for the same client) with the same rounded calories/protein,
  the same restriction set, and the same slot multiset land in one bucket and
  get the same generated recipes — see `app/bucketing.py`.
- **Dual-source goals, pinned by version.** FitFo may send precomputed
  `targets` on `/plans`, or let us compute them from `body`. Either way every
  response carries `GOALS_POLICY_VERSION`; a mismatched or missing version on
  supplied targets is rejected with `400`, never silently overridden — see
  `app/goals.py`.
- **Hard DB-resolvability requirement.** Every ingredient in a delivered
  recipe must resolve to a Layer1 `ingredient_id`. Generation is biased with
  an allowlist pulled from Layer1's own ingredient DB; anything that still
  fails to resolve gets one repair pass, then one bucket regeneration, then
  falls back to a fixed, always-resolvable template — see `app/allowlist.py`
  and `app/fallback.py`. Ingredient parsing/resolution runs **locally**
  in-process (`app/layer1_vendored/`) against a read-only connection to
  Layer1's ingredient DB — see "Why ingredient scoring is vendored, not an
  HTTP call" below.
- **Partial results, durable jobs.** One bad client/day never wipes a batch;
  jobs survive process restarts via Postgres (`FOR UPDATE SKIP LOCKED`), not
  in-memory state — see `app/jobs.py` and `app/worker.py`.

## Architecture

```mermaid
flowchart TD
  FitFo[FitFo backend in VPC] -->|X-API-Key| Planner[fitfo-planner]
  Planner --> Goals[goals math + policy version]
  Planner --> Worker[Postgres job worker]
  Worker -->|bucket then generate once| Culin[thin POST /api/internal/meal-plan]
  Culin --> LLM[FitFo or Culin OpenAI key]
  Worker --> Repair["allowlist repair (app/layer1_vendored, in-process)"]
  Repair -->|read-only SQL| Layer1DB[(Layer1 ingredient DB)]
  Worker --> Store[(FitFo Postgres: fitfo_planner_* tables)]
```

### Why ingredient scoring is vendored, not an HTTP call

Culin's deployed nutrition-engine service only exposes `/estimate`,
`/estimate-from-text`, and `/food/*` — it does **not** expose a
`recipe/analyze`-style endpoint with per-ingredient DB resolution, even
though that logic exists in Culin's Layer1 source. Rather than requiring a
new route + redeploy on Culin's nutrition-engine service, `app/layer1_vendored/`
is a trimmed, read-only port of Culin's `IngredientParser` +
`NutrientCalculator` (ingredient text → grams → matched `ingredient_id` →
macros), running in-process against a **read-only** connection to the same
Postgres database Layer1 uses.

Trade-offs worth knowing:

- **This is Culin's proprietary ingredient-parsing/nutrient-calculation
  logic, copied into this repo.** Treat this repo's contents accordingly.
- **`LAYER1_DATABASE_URL` must be a read-only credential**, scoped to just
  `ingredients`, `ingredient_synonyms`, `usda_foods`, `nutrients`,
  `food_nutrients`, `unit_conversions` — this service only ever runs
  `SELECT`s against it (see `app/layer1_vendored/`).
- If Culin's Layer1 schema or parsing logic changes upstream, the vendored
  copy here needs to be re-synced by hand — it's a one-time port, not a
  live dependency.

## Deploy runbook

1. **Provision Postgres access.** fitfo-planner needs a `DATABASE_URL` to a
   database you control. It creates and only ever touches tables prefixed
   `fitfo_planner_*` (idempotent `CREATE TABLE IF NOT EXISTS` at startup —
   never on the request path, never destructive).
2. **Point it at Culin and Layer1's DB.** Set `CULIN_BACKEND_BASE_URL` +
   `CULIN_INTERNAL_API_KEY`, and `LAYER1_DATABASE_URL`.
   - `CULIN_INTERNAL_API_KEY` requires a small **additive** change on the
     Culin side (a new `POST /api/internal/meal-plan` route + `X-Internal-
     API-Key` check) — nothing existing there is modified, but that repo
     does need one redeploy for the route to exist. Set the same value as
     `CULIN_INTERNAL_API_KEYS` in Culin's own env.
   - Set `FITFO_OPENAI_API_KEY` if you want recipe-generation calls billed
     to your own OpenAI account rather than Culin's — it's forwarded as
     `X-Client-OpenAI-Key` and Culin prefers it over its own key when
     present. Leave it blank to let Culin bill its own key instead.
   - `LAYER1_DATABASE_URL` is a direct Postgres connection to Layer1's
     ingredient DB, used **read-only** by `app/layer1_vendored/` (in-process
     ingredient parsing/scoring — see "Why ingredient scoring is vendored"
     above). No Culin/nutrition-engine code change or redeploy needed for
     this — provision a **read-only DB user** scoped to the ingredient/
     nutrient tables and hand FitFo that connection string.
3. **Generate an API key** for FitFo's backend to call fitfo-planner with:
   `openssl rand -hex 32`, set as `FITFO_PLANNER_API_KEYS`.
4. **Copy `.env.example` to `.env`** (or set the equivalent container env
   vars) and fill in every value under "Required". See the full variable
   list below.
5. **Build and run:**
   ```bash
   docker build -t fitfo-planner .
   docker run --env-file .env -p 8080:8080 fitfo-planner
   ```
   On first boot the process runs the idempotent schema migration, then
   starts serving. Check `GET /ready` — `{"status": "ready"}` means the
   schema is in place and the DB is reachable.
6. **Worker topology.** By default (`RUN_WORKER_INPROCESS=true`) the same
   container polls its own job queue in a background thread — simplest
   option, fine for low/medium volume. For higher volume or independent
   scaling, set `RUN_WORKER_INPROCESS=false` and run a second
   deployment/command of the same image with:
   ```bash
   python -m app.worker
   ```
7. **Smoke test:**
   ```bash
   curl -s -X POST http://localhost:8080/fitfo/v1/goals \
     -H "X-API-Key: $FITFO_PLANNER_API_KEYS" -H "Content-Type: application/json" \
     -d '{"clients":[{"client_id":"c1","body":{"weight_lbs":180,"height_inches":70,"age":28,"sex":"male","days_per_week":4,"goal":"build_muscle"}}]}'
   ```

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | FitFo's own Postgres. |
| `FITFO_PLANNER_API_KEYS` | yes | Comma-separated `X-API-Key` values accepted from FitFo's backend. |
| `CULIN_BACKEND_BASE_URL` | yes | Base URL of the Culin backend (thin internal meal-plan endpoint). |
| `CULIN_INTERNAL_API_KEY` | yes | `X-Internal-API-Key` Culin expects on `/api/internal/meal-plan`. |
| `FITFO_OPENAI_API_KEY` | no | Your own OpenAI key, forwarded so recipe generation bills to your account instead of Culin's. Omit to have Culin bill it to its own key. |
| `LAYER1_DATABASE_URL` | yes | Read-only Postgres connection to Layer1's ingredient DB (used in-process by `app/layer1_vendored/`, not an HTTP call). |
| `GOALS_POLICY_VERSION` | yes | Pin for the dual-source goals contract; bump on any formula change. |
| `PROMPT_VERSION` | no (default `1.0.0`) | Included in the bucket fingerprint so a prompt change busts the memo cache. |
| `ALLOWLIST_VERSION` | no (default `1.0.0`) | Same, for allowlist changes. |
| `MAX_CLIENTS_PER_JOB` | no (default `500`) | Hard cap; larger requests get `400`. |
| `MAX_LLM_CALLS_PER_JOB` | no (default `60`) | Hard per-job Culin-generate budget; exceeding it triggers the fallback template. |
| `JOB_RESULT_TTL_DAYS` | no (default `30`) | How long completed job rows are kept before cleanup. |
| `BUCKET_MEMO_TTL_HOURS` | no (default `24`) | How long a bucket's generated recipes are memoized across jobs. |
| `RESOLVE_COVERAGE_THRESHOLD` | no (default `0.9`) | Minimum fraction of ingredients that must resolve to a Layer1 `ingredient_id`. |
| `RUN_WORKER_INPROCESS` | no (default `true`) | Run the job worker as a background thread in the API process. |
| `WORKER_POLL_INTERVAL_SECONDS` | no (default `2.0`) | Worker poll cadence when the queue is empty. |
| `RATE_LIMIT_RPM` | no (default `60`) | Per-API-key sliding-window rate limit. |
| `CORS_ORIGINS` | no (empty = disabled) | Only needed if a browser calls this API directly. |
| `FLAVOR_ENABLED` / `FLAVOR_RECOMMENDER_BASE_URL` | no | Off for v1; flavor-biased generation is deferred (see below). |

## Explicitly deferred (Phase 2)

HMAC request signing, a required Redis path, flavor-biased generation,
regenerate-to-macro-tolerance loops, webhooks, and multi-tenant hosting
(taking FitFo's DB password on our infrastructure). See the plan document
for rationale.

## Tests

```bash
pip install -r requirements.txt
pytest
```

Tests use dependency-injected fakes for Culin/Layer1/DB — no network or
Postgres required to run the suite.
