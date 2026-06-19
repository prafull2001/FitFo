// Edge function: program-generate-tick
//
// Service-role only. Invoked by pg_cron every 5 minutes (see
// 20260604080000_program_generate_tick_cron.sql).
//
// Picks up clients whose intake → program-generate delay has elapsed
// (Fix A, we no longer fire program-generate synchronously from
// intake-quiz; we stage it for ~3 hours so the program doesn't drop in
// instantly and feel robotic).
//
// Flow per tick:
//   1. SELECT up to 50 clients with state='scheduled' and a due scheduled_at
//   2. For each: flip state='generating', then call program-generate,
//      then flip to 'applied' on success or 'failed' on error
//   3. If the client has an intake_responses.requested_start_date in the
//      future (or today), the active client_cycle is upserted to use that
//      date as its start_date, Fix B. If it's null or already in the past,
//      we leave start_date alone (cycle stays at whatever
//      program-generate's downstream logic produced, fallback = today).
//
// Authorization: service_role only. We check the bearer at the top so a
// stray public hit can't trigger the tick.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { mapPool } from "../_shared/batch.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  // Service-role check. Accept either:
  //   - Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY> (for direct invokes)
  //   - X-Cron-Secret: <CRON_SECRET> (preferred for pg_cron, matches the
  //     pattern every other cron-tickled function in this project uses)
  //
  // The original cron job command tried to read app.settings.supabase_url
  // and app.settings.service_role_key via current_setting, both of which
  // were NULL in this project's Postgres GUCs, so the cron POST always
  // built `url := NULL || '...'` and `Authorization: Bearer NULL`,
  // crashing the http_request_queue insert before the function was ever
  // reached. Every tick since deploy day was failing silently. Fix is in
  // 20260605160000_program_generate_tick_cron_fix.sql.
  const sr = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  const provBearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const provCron = req.headers.get("x-cron-secret") ?? "";
  const okBearer = sr && provBearer && provBearer === sr;
  const okCron = cronSecret && provCron && provCron === cronSecret;
  if (!okBearer && !okCron) {
    return json({ error: "unauthorized" }, 401);
  }

  const base = Deno.env.get("SUPABASE_URL");
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, sr);

  const nowIso = new Date().toISOString();

  // Stranded-claim sweep. A tick can time out mid-loop while a client is
  // atomically claimed into state='generating'. Without this, those rows
  // stay stuck in 'generating' forever and never get retried. Reset any
  // claim older than 10 minutes back to 'scheduled' so the next tick can
  // pick it up again. We never touch 'failed' (it's terminal). The 5-minute
  // cadence drains any backlog safely.
  const strandedCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { error: sweepErr } = await supabase
    .from("clients")
    .update({ program_generation_state: "scheduled" })
    .eq("program_generation_state", "generating")
    .lt("program_generation_claimed_at", strandedCutoff);
  if (sweepErr) {
    console.warn("program_generate_tick_stranded_sweep_failed", sweepErr.message);
  }

  // Find due clients. LIMIT 5 is concurrency-sized: each client triggers a
  // blocking ~90s AI call, so a serial loop of 50 would time out the tick
  // mid-flight and strand claims. We process a small batch with bounded
  // concurrency instead, and the 5-minute cadence drains any backlog.
  const { data: dueClients, error: dueErr } = await supabase
    .from("clients")
    .select("id, program_generation_scheduled_at")
    .eq("program_generation_state", "scheduled")
    .lte("program_generation_scheduled_at", nowIso)
    .limit(5);

  if (dueErr) {
    console.error("program_generate_tick_due_query_failed", dueErr.message);
    return json({ error: "due_query_failed", message: dueErr.message }, 500);
  }
  const due = dueClients ?? [];
  if (due.length === 0) {
    return json({ triggered: 0 }, 200);
  }

  // Process the batch with bounded concurrency (4 lanes). The serial loop
  // this replaces blocked on each ~90s AI call in turn, so the tick timed
  // out before draining even a handful of clients. mapPool keeps each
  // client's claim/process/finalize isolated, so one failure never aborts
  // the batch. We return a sentinel ("triggered") only when a client was
  // actually claimed and generated, so we can count successes afterward.
  const outcomes = await mapPool(due, 4, async (c) => {
    const clientId = c.id;

    // Atomically flip state='scheduled' → 'generating'. If a parallel tick
    // (or lane) already grabbed this client, the .eq() guard returns 0 rows
    // and we skip it cleanly. We stamp program_generation_claimed_at so the
    // stranded-claim sweep can recover this row if the tick dies mid-call.
    const { data: claim, error: claimErr } = await supabase
      .from("clients")
      .update({
        program_generation_state: "generating",
        program_generation_claimed_at: new Date().toISOString(),
      })
      .eq("id", clientId)
      .eq("program_generation_state", "scheduled")
      .select("id")
      .maybeSingle();
    if (claimErr || !claim) {
      // Another tick beat us to it, or the row just changed state. Skip.
      return "skipped" as const;
    }

    try {
      // Fix B: apply requested_start_date to the active cycle, if any.
      // We look up the most recent intake for this client and the most
      // recent client_cycle. If both exist AND the requested date is today
      // or in the future, we update the cycle.start_date. If the date is
      // null or already in the past we leave start_date alone so program-
      // generate's downstream code keeps its own default (today).
      const [{ data: intakeRow }, { data: cycleRow }] = await Promise.all([
        supabase
          .from("intake_responses")
          .select("requested_start_date, completed_at")
          .eq("client_id", clientId)
          .order("completed_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("client_cycles")
          .select("id, cycle_number, start_date, end_date")
          .eq("client_id", clientId)
          .order("cycle_number", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const todayIso = new Date().toISOString().slice(0, 10);
      const requested = intakeRow?.requested_start_date ?? null;
      const useRequested = !!(requested && requested >= todayIso);
      if (useRequested && cycleRow) {
        // Preserve cycle window length when we shift the start_date.
        const startMs = new Date(cycleRow.start_date + "T00:00:00Z").getTime();
        const endMs = new Date(cycleRow.end_date + "T00:00:00Z").getTime();
        const lenDays = Math.max(0, Math.round((endMs - startMs) / 86400_000));
        const newStartMs = new Date(requested + "T00:00:00Z").getTime();
        const newEndIso = new Date(newStartMs + lenDays * 86400_000).toISOString().slice(0, 10);
        const { error: upErr } = await supabase
          .from("client_cycles")
          .update({ start_date: requested, end_date: newEndIso })
          .eq("id", cycleRow.id);
        if (upErr) {
          console.warn("program_generate_tick_cycle_date_update_failed", upErr.message);
        }
      }

      // Call program-generate. trigger='intake' so it auto-applies (same
      // status semantics as the synchronous path we replaced).
      const res = await fetch(`${base}/functions/v1/program-generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${sr}`,
        },
        body: JSON.stringify({ client_id: clientId, trigger: "intake" }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`program_generate_http_${res.status}: ${text.slice(0, 200)}`);
      }
      // Success.
      await supabase
        .from("clients")
        .update({ program_generation_state: "applied" })
        .eq("id", clientId);
      return "triggered" as const;
    } catch (e) {
      console.error("program_generate_tick_failed_for_client", { client_id: clientId, error: String((e as any)?.message ?? e) });
      await supabase
        .from("clients")
        .update({ program_generation_state: "failed" })
        .eq("id", clientId);
      return "failed" as const;
    }
  });

  // Count clients we actually claimed and generated. Each lane's outcome is
  // captured per-item by mapPool, so a single failure never aborts the batch.
  const triggered = outcomes.filter((o) => o.ok && o.value === "triggered").length;

  return json({ triggered }, 200);
});
