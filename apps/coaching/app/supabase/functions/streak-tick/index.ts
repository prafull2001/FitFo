// Edge function: streak-tick
//
// Tranche F (retention surfaces). Internal-only endpoint called by other
// edge functions whenever a client performs a "logging" action that should
// count toward their daily streak. The canonical triggers:
//   - daily check-in submitted
//   - workout set logged
//   - food log entry created
//
// Body: { client_id }
// Returns: { current_streak_days, longest_streak_days, last_logged_date,
//            new_achievements: ['first_4wk_streak', ...] }
//
// Auth: requires the service-role key as Authorization header OR a matching
// X-Cron-Secret. We treat this as a server-to-server endpoint, never call
// it directly from the SPA. The SPA hits its logging endpoint, which then
// calls streak-tick with the service role on the server side.
//
// Logic:
//   - If streaks row missing, insert with current=1, longest=1, today.
//   - If last_logged_date == today, no-op (multiple logs same day don't
//     stack, one streak day = one calendar day).
//   - If last_logged_date == yesterday (in client's local date space), bump
//     current_streak by 1.
//   - Otherwise (older than yesterday, or null), reset current_streak to 1.
//   - longest_streak_days = max(longest, current) after the bump.
//
// Auto-award achievements (idempotent, unique key on client+achievement_key):
//   - current == 28 → 'first_4wk_streak'
//   - current == 56 → 'first_8wk_streak'
//
// Why service-role gated, not client-token gated: streaks are sensitive
// (drive retention metrics + visible achievements). We do not want clients
// to be able to inflate their own streak by hammering this endpoint. The
// only legitimate callers are other edge functions on the server side.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";

// Service-role guard: caller must present either the SUPABASE_SERVICE_ROLE_KEY
// in an Authorization: Bearer header, or the X-Cron-Secret. Both work because
// pg_cron + cross-function service-role calls naturally have the SR key.
function requireServiceRole(req: Request): Response | null {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
  const sr = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  const provCron = req.headers.get("x-cron-secret") ?? "";
  if (sr && bearer && bearer === sr) return null;
  if (cronSecret && provCron && provCron === cronSecret) return null;
  return json({ error: "unauthorized_service" }, 401);
}

// UUID validator (defense in depth, we never want to insert garbage into
// the streaks PK).
function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

// Today's calendar date in UTC. We intentionally use UTC across the whole
// app so streaks are deterministic regardless of where the client is. If
// we ever want client-local dates, we can plumb client.timezone later.
function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

// "yesterday" relative to a date string, in UTC.
function yesterdayOf(date: string): string {
  const t = new Date(date + "T00:00:00Z").getTime();
  return new Date(t - 86400_000).toISOString().slice(0, 10);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const authResp = requireServiceRole(req);
  if (authResp) return authResp;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  const clientId = String(body.client_id ?? "").trim();
  if (!isUuid(clientId)) return json({ error: "client_id_required" }, 400);

  // Read existing streak row (if any). Streaks PK is client_id so at most one row.
  const today = todayUtc();
  const { data: existing, error: readErr } = await supabase
    .from("streaks")
    .select("client_id, current_streak_days, longest_streak_days, last_logged_date")
    .eq("client_id", clientId)
    .maybeSingle();
  if (readErr) {
    console.error("streak_tick_read_failed", readErr.message);
    return json({ error: "read_failed" }, 500);
  }

  let current = 1;
  let longest = 1;
  let resetReason: string | null = null;

  if (!existing) {
    // First-ever log. current=1, longest=1.
    current = 1;
    longest = 1;
  } else if (existing.last_logged_date === today) {
    // Already logged today. No-op, return current state. We do NOT bump
    // current_streak_days because that would let two logs in one day add two
    // days to the streak.
    return json({
      current_streak_days: existing.current_streak_days,
      longest_streak_days: existing.longest_streak_days,
      last_logged_date: existing.last_logged_date,
      new_achievements: [],
      noop: "already_logged_today",
    }, 200);
  } else {
    const yesterday = yesterdayOf(today);
    if (existing.last_logged_date === yesterday) {
      // Consecutive day, bump.
      current = (existing.current_streak_days ?? 0) + 1;
    } else {
      // Gap. Reset to 1.
      current = 1;
      resetReason = existing.last_logged_date
        ? `gap_from_${existing.last_logged_date}`
        : "no_prior_date";
    }
    longest = Math.max(existing.longest_streak_days ?? 0, current);
  }

  // Upsert the new row. We use upsert on the PK so the first-ever insert
  // and the subsequent updates take the same code path.
  const { error: writeErr } = await supabase
    .from("streaks")
    .upsert({
      client_id: clientId,
      current_streak_days: current,
      longest_streak_days: longest,
      last_logged_date: today,
      updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
  if (writeErr) {
    console.error("streak_tick_write_failed", writeErr.message);
    return json({ error: "write_failed" }, 500);
  }

  // Achievements. The unique (client_id, achievement_key) constraint makes
  // these idempotent, if we ever double-tick at exactly 28, the second
  // insert is silently ignored.
  const newAchievements: string[] = [];
  if (current === 28) {
    const inserted = await awardAchievement(supabase, clientId, "first_4wk_streak", {
      streak_days: 28,
    });
    if (inserted) newAchievements.push("first_4wk_streak");
  }
  if (current === 56) {
    const inserted = await awardAchievement(supabase, clientId, "first_8wk_streak", {
      streak_days: 56,
    });
    if (inserted) newAchievements.push("first_8wk_streak");
  }

  // Telemetry, useful for dashboards on retention impact.
  await logEvent(supabase, "streak.ticked", {
    client_id: clientId,
    props: {
      current_streak_days: current,
      longest_streak_days: longest,
      reset_reason: resetReason,
      new_achievements: newAchievements,
    },
  });

  return json({
    current_streak_days: current,
    longest_streak_days: longest,
    last_logged_date: today,
    new_achievements: newAchievements,
    reset_reason: resetReason,
  }, 200);
});

// Award an achievement, return true if newly inserted, false if already had it.
// We rely on the unique constraint + ON CONFLICT DO NOTHING semantics in PG.
// The supabase-js client does not expose "on conflict do nothing" cleanly, so
// we read-first then insert; the race is benign because the unique constraint
// would catch a true double-insert anyway.
async function awardAchievement(
  supabase: any,
  clientId: string,
  key: string,
  meta: Record<string, unknown>,
): Promise<boolean> {
  const { data: prior } = await supabase
    .from("achievements")
    .select("id")
    .eq("client_id", clientId)
    .eq("achievement_key", key)
    .maybeSingle();
  if (prior) return false;

  const { error } = await supabase
    .from("achievements")
    .insert({ client_id: clientId, achievement_key: key, meta });
  if (error) {
    // Likely a unique-violation race, still treat as already-had.
    if (String(error.code) === "23505") return false;
    console.error("award_achievement_failed", key, error.message);
    return false;
  }
  return true;
}
