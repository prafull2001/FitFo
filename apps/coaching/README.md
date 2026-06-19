# Fitness coaching app

Source for a fitness coaching web app: a single-file React front end plus a Supabase back end (Postgres and Deno edge functions). This repository is code only.

## Stack

- **Front end:** one large React app in `app/index.html` (React UMD plus Babel plus Tailwind), bundled by `app/build.mjs` (esbuild) into `app/dist/`. It installs as a PWA (`app/sw.js`, web manifest) with push notifications.
- **Back end:** Supabase. Postgres schema and migrations in `app/supabase/migrations/`. Server logic as Deno edge functions in `app/supabase/functions/` (intake, program generation, weekly updates, nutrition, community, calls, messaging, auth, admin, lifecycle automation, and more).
- **Scheduled jobs:** cron-driven edge functions (program generation, weekly program updates, macro engine, flag engine, reminders).

## Layout

```
app/
  index.html              the entire front-end app
  build.mjs               esbuild bundler -> app/dist/
  dist/                   built output (regenerate with the build)
  sw.js, manifest         PWA install + offline + push
  supabase/
    functions/<name>/     one Deno edge function per folder
    migrations/*.sql      Postgres schema, in order
  scripts/                build/seed helper scripts
README.md, SECURITY.md    app-level build and security notes (inside app/)
```

## Build

```
node app/build.mjs
```

Outputs the bundled app to `app/dist/` plus a `version.json`. The front end is static and can be served from any static host or CDN.

## Back end

The edge functions read their configuration from environment variables at runtime (Supabase function secrets), for example the Supabase URL and service role key, the model API key for program generation, email and SMS provider keys, and Stripe keys. None of these are committed; set them in the deployment environment. See `app/README.md` and `app/SECURITY.md` for the auth model and deploy steps.

Apply migrations in `app/supabase/migrations/` in filename order. Deploy each function in `app/supabase/functions/` to the Supabase project.

## Notes

- The front end embeds only the public Supabase anon key, as expected for a browser app. All privileged access goes through the edge functions, which enforce per-user and per-role scoping.
- Replace any placeholder values (for example `REPLACE_WITH_YOUR_SUPABASE_ACCESS_TOKEN` in helper scripts) with your own before running.
