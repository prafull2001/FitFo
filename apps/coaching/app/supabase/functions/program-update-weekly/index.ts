// Edge function: program-update-weekly
//
// Sunday cron. For every active group client, kicks off
// program-generate with trigger='weekly_review'. The generated programs land
// in program_generations with status='pending_review' so the coach can approve
// + tweak before they reach the client.
//
// User-facing copy (in notifications + DMs): "Jacob and Nuno updated your week"
//, NEVER any AI / model / generation reference.
//
// Auth: CRON_SECRET header.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { mapPool } from "../_shared/batch.js";
import { cronOk, cronFail } from "../_shared/cronlog.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ae = requireCronAuth(req);
  if (ae) return ae;

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
  // Self-drain depth guard (set when this function chains to itself).
  let body: any = {}; try { body = await req.json(); } catch {}
  const depth = Number(body?.__depth ?? 0);
  // MAX_PER_RUN was 60. At ~5 concurrency and 20-60s per blocking Sonnet call,
  // 60 clients took minutes and routinely blew the edge wall-clock, killing the
  // invocation mid-batch. 8 clients / 5 concurrency = 2 sequential waves of
  // <=60s each (~2 min worst case) provably fits one invocation; the self-drain
  // chain (now enqueued BEFORE the await) handles the rest.
  const MAX_PER_RUN = 8;
  const weekAgo = new Date(Date.now() - 6 * 86400_000).toISOString();

  // Eligible clients: active group tier. intake_completed_at pulled here so we
  // don't do a per-client lookup (was an N+1).
  const { data: clients } = await supabase
    .from("clients")
    .select("id, name, preferred_name, tier, coach_id, assigned_coach_id, intake_completed_at")
    .eq("status", "active")
    .in("tier", ["group", "solo", "solo_calls"]);

  const allIds = (clients ?? []).map((c: any) => c.id);
  // Bulk skip-guard (was a per-client query inside the loop): clients with a
  // weekly_review generation in the last 6 days are already done this week.
  const done = new Set<string>();
  if (allIds.length) {
    const { data: recent } = await supabase
      .from("program_generations")
      .select("client_id")
      .eq("trigger", "weekly_review")
      .gte("created_at", weekAgo)
      .in("client_id", allIds);
    for (const r of recent ?? []) done.add(r.client_id);
  }
  const todo = (clients ?? []).filter((c: any) => c.intake_completed_at && !done.has(c.id));
  const skipped = (clients ?? []).length - todo.length;
  const batch = todo.slice(0, MAX_PER_RUN);
  const lastBatch = todo.length <= batch.length;

  // Self-drain, enqueued BEFORE the awaited batch (P1-36). Previously this fetch
  // sat AFTER the mapPool await, so if the edge wall-clock killed the invocation
  // mid-batch the chain step never ran and the remaining pages were never
  // retried. Enqueuing first means even a mid-batch death has already scheduled
  // the next page.
  //
  // Safe to chain before processing because this is an idempotent, SHRINKING
  // set, not offset paging: each run re-derives `todo` by excluding clients that
  // already have a weekly_review generation in the last 6 days (the `done`
  // guard above). Once program-generate writes a generation row for a client,
  // the next run drops it from `todo`, so re-running cannot double-process.
  //
  // Termination (all must hold to chain): !lastBatch means at least one client
  // remains beyond this page (todo.length > batch.length), so the set strictly
  // shrinks each pass; batch.length > 0 means this page actually has work
  // (never chain on an empty page); depth < 12 is a hard cap so a persistently
  // failing client (one that never gets a generation row, hence never leaves
  // `todo`) cannot loop forever. We intentionally dropped the old `kicked > 0`
  // guard: kicked is only known AFTER the await, which is exactly the value we
  // can no longer trust, so the depth cap is now the sole runaway backstop.
  if (!lastBatch && batch.length > 0 && depth < 12) {
    const cont = fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/program-update-weekly`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cron-secret": Deno.env.get("CRON_SECRET") ?? "" },
      body: JSON.stringify({ __depth: depth + 1 }),
    }).catch(() => {});
    // @ts-ignore EdgeRuntime is provided by the Supabase edge runtime
    if (typeof EdgeRuntime !== "undefined" && (EdgeRuntime as any).waitUntil) (EdgeRuntime as any).waitUntil(cont);
  }
  const chained = !lastBatch && batch.length > 0 && depth < 12;

  let kicked = 0, failed = 0;
  // Bounded concurrency: at most 5 program-generate (LLM) calls in flight. A
  // serial loop of N blocking AI calls cannot finish at 500 clients; this plus
  // the per-run cap and self-drain keeps every invocation inside the wall-clock.
  await mapPool(batch, 5, async (c: any) => {
    try {
      const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/program-generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
        },
        body: JSON.stringify({ client_id: c.id, trigger: "weekly_review" }),
      });
      if (r.ok) {
        kicked++;
        const coachId = c.assigned_coach_id ?? c.coach_id;
        if (coachId) {
          const tierPhrase = c.tier === "solo"
            ? "Solo Training"
            : c.tier === "solo_calls"
            ? "Solo + Calls"
            : "Group Training";
          await supabase.from("notifications").insert({
            client_id: c.id,
            kind: "program_update_live",
            title: "Next week is live",
            body: `Your next week of ${tierPhrase} is live. Open the app to see it. Jacob and Nuno.`,
          });
        }
      } else {
        failed++;
      }
    } catch (e) {
      console.error("program_weekly_kickoff_error", c.id, e);
      failed++;
    }
  });

  // Notify each coach once, only on the final drain pass.
  const { data: coaches } = lastBatch
    ? await supabase.from("coaches").select("id, email, name").eq("active", true)
    : { data: [] as any[] };
  for (const coach of (coaches ?? [])) {
    const { count } = await supabase
      .from("program_generations")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending_review")
      .eq("trigger", "weekly_review")
      .gte("created_at", new Date(Date.now() - 86400_000).toISOString());
    if ((count ?? 0) > 0) {
      await supabase.from("coach_actions").insert({
        coach_id: coach.id,
        action: "weekly_review_queue_ready",
        metadata: { pending_count: count },
      });
    }
  }

  // Heartbeat: out-of-band completion signal so a timed-out edge run is visible
  // (pg_cron only measures pg_net enqueue, not edge execution).
  await cronOk(supabase, "program-update-weekly", { processed: kicked, chained });

  return json({ eligible: (clients ?? []).length, kicked, skipped, failed }, 200);
  } catch (e) {
    await cronFail(supabase, "program-update-weekly", e);
    throw e;
  }
});
