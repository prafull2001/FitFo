// Edge function: program-progress
//
// Deterministic progressive overload + repeated-swap detection, staged for coach
// approval (never auto-applied). For each active Group client:
//   - PROGRESSION: read the last 14 days of logged sets per exercise and apply
//     double progression on the 5-9 rep scheme. Hit the top of the range at a
//     clean RPE -> recommend adding load and resetting reps. Hit the target but
//     not the top -> add a rep. Otherwise hold.
//   - SWAP: if a client has swapped the same exercise 3+ times in 21 days,
//     recommend making that swap the program.
// Each produces a row in program_change_suggestions (status pending) that a
// coach accepts (applies payload.weeks to the program) or rejects.
//
// Auth: cron secret OR coach passcode. Optional body { client_id } to run one.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { requireCoach } from "../_shared/auth.js";
import { mapPool } from "../_shared/batch.js";

const SWAP_THRESHOLD = 3;
const RPE_CLEAN = 8.5; // at or below this, the top set was not a grind

function parseRange(reps: string): [number, number] {
  const s = String(reps || "").replace(/[^0-9-]/g, "");
  const m = s.match(/(\d+)\s*-\s*(\d+)/);
  if (m) return [parseInt(m[1]), parseInt(m[2])];
  const n = parseInt(s);
  return Number.isFinite(n) ? [n, n] : [8, 10];
}
function repsStrOf(ex: any): string {
  if (typeof ex.reps === "string") return ex.reps;
  if (Array.isArray(ex.sets) && ex.sets[0]?.reps) return String(ex.sets[0].reps);
  return "";
}
function lower(s: any) { return String(s ?? "").trim().toLowerCase(); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const cronOk = !requireCronAuth(req);
  const coachOk = !requireCoach(req);
  if (!cronOk && !coachOk) return json({ error: "unauthorized" }, 401);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let body: any = {}; try { body = await req.json(); } catch {}

  // Coached tiers get adaptive progression (Group, Solo, Solo+Calls).
  let clientsQ = supabase.from("clients").select("id, assigned_coach_id, coach_id, tier, status").eq("status", "active").in("tier", ["group", "solo", "solo_calls"]);
  if (body.client_id) clientsQ = supabase.from("clients").select("id, assigned_coach_id, coach_id, tier, status").eq("id", body.client_id);
  const { data: clients } = await clientsQ;

  const nowIso = new Date().toISOString();
  const since14 = new Date(Date.now() - 14 * 86400_000).toISOString();
  const since21 = new Date(Date.now() - 21 * 86400_000).toISOString();
  let progCount = 0, swapCount = 0;
  const errors: any[] = [];

  // Bounded concurrency so the per-client loop stays inside the wall-clock at
  // 500+ members (was a fully serial for-of loop).
  await mapPool(clients ?? [], 8, async (c) => {
    try {
      const coachId = c.assigned_coach_id ?? c.coach_id ?? null;
      const { data: prog } = await supabase
        .from("programs")
        .select("id, weeks")
        .eq("client_id", c.id).eq("is_template", false).eq("status", "active")
        .order("assigned_at", { ascending: false }).limit(1).maybeSingle();
      if (!prog || !Array.isArray(prog.weeks)) return; // skip this client (arrow, not a loop)

      // unique exercises in the program (by lowercased name) + their rep target
      const exTargets = new Map<string, string>();
      for (const w of prog.weeks) for (const wk of (w.workouts ?? [])) for (const e of (wk.exercises ?? [])) {
        const nm = lower(e.name); if (nm && !exTargets.has(nm)) exTargets.set(nm, repsStrOf(e));
      }

      // ---- PROGRESSION ----
      const { data: logs } = await supabase
        .from("workout_logs")
        .select("exercise_name, set_number, reps, weight_lbs, rpe, completed, created_at")
        .eq("client_id", c.id).eq("completed", true).gte("created_at", since14)
        .order("created_at", { ascending: false });
      // group by exercise -> most recent date's sets
      const byEx = new Map<string, any[]>();
      for (const l of (logs ?? [])) {
        const nm = lower(l.exercise_name); if (!exTargets.has(nm)) continue;
        const arr = byEx.get(nm) ?? []; arr.push(l); byEx.set(nm, arr);
      }
      const changes: any[] = [];
      for (const [nm, sets] of byEx) {
        if (!sets.length) continue;
        const recentDay = sets[0].created_at.slice(0, 10);
        const todays = sets.filter((s) => s.created_at.slice(0, 10) === recentDay && s.weight_lbs != null);
        if (todays.length === 0) continue;
        const top = todays.reduce((a, b) => (Number(b.weight_lbs) > Number(a.weight_lbs) ? b : a));
        const repsDone = Number(top.reps) || 0;
        const rpe = top.rpe == null ? null : Number(top.rpe);
        const [lo, hi] = parseRange(exTargets.get(nm) || "");
        if (repsDone >= hi && (rpe == null || rpe <= RPE_CLEAN)) {
          changes.push({ exercise: top.exercise_name, action: "add_load",
            from: `${repsDone} reps @ ${top.weight_lbs} lb`, to: `add load, reset to ${lo} reps`,
            reason: "hit the top of the range at a clean RPE" });
        } else if (repsDone >= lo && repsDone < hi) {
          changes.push({ exercise: top.exercise_name, action: "add_rep",
            from: `${repsDone} reps`, to: `${Math.min(hi, repsDone + 1)} reps next time`,
            reason: "hit the target, room left in the range" });
        }
      }
      if (changes.length > 0) {
        // adjusted weeks: bump rep targets for add_rep; add a load note for add_load
        const adj = JSON.parse(JSON.stringify(prog.weeks));
        const byName = new Map(changes.map((ch) => [lower(ch.exercise), ch]));
        for (const w of adj) for (const wk of (w.workouts ?? [])) for (const e of (wk.exercises ?? [])) {
          const ch = byName.get(lower(e.name)); if (!ch) continue;
          if (ch.action === "add_rep") {
            const [lo, hi] = parseRange(repsStrOf(e));
            const cur = parseInt(String(ch.from)) || lo;
            const next = Math.min(hi, cur + 1);
            if (typeof e.reps === "string") e.reps = `${next}`;
          } else if (ch.action === "add_load") {
            e.notes = ((e.notes ? e.notes + " " : "") + "progress: add load this block, reset to bottom of range").slice(0, 200);
          }
        }
        const summary = changes.map((ch) => `${ch.exercise}: ${ch.action === "add_load" ? "add load + reset reps" : "add a rep"}`).join("; ").slice(0, 500);
        await supabase.from("program_change_suggestions").delete().eq("client_id", c.id).eq("kind", "progression").eq("status", "pending");
        await supabase.from("program_change_suggestions").insert({
          client_id: c.id, coach_id: coachId, program_id: prog.id, kind: "progression",
          dedupe_key: "current", summary, changes, payload: { weeks: adj },
        });
        progCount++;
      }

      // ---- SWAP ----
      const { data: swaps } = await supabase
        .from("exercise_swap_requests")
        .select("original_name, new_name, created_at")
        .eq("client_id", c.id).gte("created_at", since21);
      const swapTally = new Map<string, { original: string; replacement: string; n: number }>();
      for (const s of (swaps ?? [])) {
        const key = `${lower(s.original_name)}>>${lower(s.new_name)}`;
        const t = swapTally.get(key) ?? { original: s.original_name, replacement: s.new_name, n: 0 };
        t.n++; swapTally.set(key, t);
      }
      for (const t of swapTally.values()) {
        if (t.n < SWAP_THRESHOLD) continue;
        if (!exTargets.has(lower(t.original))) continue; // program no longer has it
        const adj = JSON.parse(JSON.stringify(prog.weeks));
        let replaced = 0;
        for (const w of adj) for (const wk of (w.workouts ?? [])) for (const e of (wk.exercises ?? [])) {
          if (lower(e.name) === lower(t.original)) { e.name = t.replacement; replaced++; }
        }
        if (!replaced) continue;
        const summary = `Client swapped ${t.original} for ${t.replacement} ${t.n} times. Recommend making it the program.`;
        await supabase.from("program_change_suggestions").delete().eq("client_id", c.id).eq("kind", "swap").eq("dedupe_key", lower(t.original)).eq("status", "pending");
        await supabase.from("program_change_suggestions").insert({
          client_id: c.id, coach_id: coachId, program_id: prog.id, kind: "swap",
          dedupe_key: lower(t.original), summary,
          changes: [{ exercise: t.original, action: "swap", to: t.replacement, reason: `${t.n} swaps in 21 days` }],
          payload: { weeks: adj },
        });
        swapCount++;
      }
    } catch (e) {
      errors.push({ client_id: c.id, error: String((e as any)?.message ?? e).slice(0, 160) });
    }
  });

  return json({ ok: true, ran_at: nowIso, clients: (clients ?? []).length, progression_suggested: progCount, swap_suggested: swapCount, errors }, 200);
});
