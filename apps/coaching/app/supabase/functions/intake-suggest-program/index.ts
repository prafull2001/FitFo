// Edge function: intake-suggest-program
//
// When a client finishes intake, pick the best-fit program TEMPLATE from the
// coach's library (the 26 seeded programs), clone it as a DRAFT program for that
// client (status='draft', so it never reaches the client until approved), and
// notify the coach. The coach reviews it in the "New client programs" card,
// tweaks it in the editor if needed, and approves to make it active.
//
// Deterministic (no AI). Replaces the old auto-applied AI program at intake.
//
// Auth: internal service-role call (from intake-quiz), cron secret, or coach.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, requireCronAuth } from "../_shared/security.js";
import { requireCoach } from "../_shared/auth.js";

const lc = (s: any) => String(s ?? "").trim().toLowerCase();

function goalOf(primary: string, goals: string[]): string {
  const hay = (primary + " " + (goals || []).join(" ")).toLowerCase();
  if (/recomp|tone|both|lose.*(build|muscle)|build.*(lose|lean)/.test(hay)) return "recomp";
  if (/glute|booty|lower body|legs and glutes/.test(hay)) return "glutes";
  if (/strength|stronger|powerlift|1rm|squat.*bench|get strong/.test(hay)) return "strength";
  if (/athlet|sport|performance|explosive|power/.test(hay)) return "athletic";
  if (/fat|lose|cut|lean|weight loss|drop/.test(hay)) return "fatloss";
  if (/muscle|size|hypertroph|build|bigger|mass|grow/.test(hay)) return "muscle";
  if (/health|general|feel|fitness|move/.test(hay)) return "general";
  return "general";
}
// program.program_type values: hypertrophy, fat_loss, strength, glutes, athletic, general, recomp
function progGoal(pt: string): string {
  const m: Record<string, string> = { hypertrophy: "muscle", fat_loss: "fatloss", strength: "strength", glutes: "glutes", athletic: "athletic", general: "general", recomp: "recomp" };
  return m[lc(pt)] ?? "general";
}
const GOAL_M: Record<string, Record<string, number>> = {
  muscle:   { muscle: 1.0, general: 0.6, glutes: 0.5, strength: 0.55, athletic: 0.45, fatloss: 0.35, recomp: 0.7 },
  fatloss:  { fatloss: 1.0, general: 0.6, muscle: 0.5, glutes: 0.45, athletic: 0.45, strength: 0.25, recomp: 0.72 },
  strength: { strength: 1.0, muscle: 0.6, athletic: 0.6, general: 0.45, glutes: 0.3, fatloss: 0.2, recomp: 0.4 },
  glutes:   { glutes: 1.0, muscle: 0.5, fatloss: 0.45, general: 0.4, strength: 0.35, athletic: 0.3, recomp: 0.5 },
  athletic: { athletic: 1.0, strength: 0.65, muscle: 0.55, general: 0.5, fatloss: 0.4, glutes: 0.3, recomp: 0.45 },
  general:  { general: 1.0, muscle: 0.75, fatloss: 0.75, glutes: 0.55, strength: 0.55, athletic: 0.6, recomp: 0.7 },
  recomp:   { recomp: 1.0, fatloss: 0.85, muscle: 0.82, glutes: 0.6, general: 0.72, strength: 0.4, athletic: 0.5 },
};
const EXP_ORDER: Record<string, number> = { beginner: 0, intermediate: 1, advanced: 2 };
function expOf(s: string): string {
  const v = lc(s);
  if (/adv|3\+|experienced/.test(v)) return "advanced";
  if (/inter|some|1-3|couple/.test(v)) return "intermediate";
  return "beginner";
}
// Client equipment capability from the intake selection. Intake offers exactly
// three: machines, dumbbells, barbells. The richest selected wins the tier.
function clientEquipTier(equip: string[]): "gym" | "free" | "db" {
  const j = (equip || []).map(lc).join(" ");
  if (/machine|full gym|cable/.test(j)) return "gym";   // has machines -> full gym
  if (/barbell|squat rack/.test(j)) return "free";       // barbells (no machines) -> free weights
  if (/dumbbell/.test(j)) return "db";                    // dumbbells only
  return "gym";                                           // nothing recognized -> don't over-restrict
}
// Program equipment requirement bucket (labels: Full gym / Free weights / Dumbbells only).
function progEquipBucket(s: string): "gym" | "free" | "db" {
  const v = lc(s);
  if (/full gym|machine|cable/.test(v)) return "gym";
  if (/dumbbell/.test(v)) return "db";
  if (/free weight|barbell/.test(v)) return "free";
  return "gym";
}
// Equipment fit: 1.0 ideal, mid = feasible but under/over-equipped, ~0.1 =
// INFEASIBLE (program needs gear the client did not select). Feasibility
// dominates so a client is never matched to a program they cannot perform.
const EQUIP_FIT: Record<string, Record<string, number>> = {
  gym:  { gym: 1.0,  free: 0.9,  db: 0.72 }, // full-gym client can do anything
  free: { gym: 0.12, free: 1.0,  db: 0.82 }, // barbells, no machines
  db:   { gym: 0.05, free: 0.15, db: 1.0 },  // dumbbells only
};
function equipFit(clientTier: string, progBucket: string): number {
  return (EQUIP_FIT[clientTier] && EQUIP_FIT[clientTier][progBucket]) ?? 0.5;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const sr = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const internalOk = sr && (req.headers.get("authorization") === `Bearer ${sr}`);
  const cronOk = !requireCronAuth(req);
  const coachOk = !requireCoach(req);
  if (!internalOk && !cronOk && !coachOk) return json({ error: "unauthorized" }, 401);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, sr!);
  let body: any = {}; try { body = await req.json(); } catch {}
  if (!body.client_id) return json({ error: "client_id_required" }, 400);

  const { data: client } = await supabase
    .from("clients").select("id, coach_id, assigned_coach_id, tier, name, preferred_name").eq("id", body.client_id).maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);

  // Idempotent: skip if the client already has an active or draft program.
  const { data: existing } = await supabase
    .from("programs").select("id, status").eq("client_id", client.id).eq("is_template", false).in("status", ["active", "draft"]).limit(1);
  if (existing && existing.length && !body.force) return json({ skipped: "program_exists" }, 200);

  const { data: intake } = await supabase
    .from("intake_responses")
    .select("primary_goal, goals, equipment, sessions_per_week, time_per_session, experience_level, injuries, sex")
    .eq("client_id", client.id).order("completed_at", { ascending: false }).limit(1).maybeSingle();

  const coachId = client.assigned_coach_id ?? client.coach_id ?? null;
  const coachIds = [client.coach_id, client.assigned_coach_id].filter(Boolean);
  let tq = supabase.from("programs").select("id, name, description, program_type, sessions_per_week, time_per_session, equipment, nutrition_approach, non_negotiables, tags, est_weeks, weeks").eq("is_template", true);
  tq = coachIds.length ? tq.or(`coach_id.is.null,coach_id.in.(${coachIds.join(",")})`) : tq;
  const { data: templates } = await tq;
  if (!templates || !templates.length) return json({ error: "no_templates" }, 404);

  const pGoal = goalOf(intake?.primary_goal ?? "", intake?.goals ?? []);
  const pExp = expOf(intake?.experience_level ?? "");
  const pDays = Number(intake?.sessions_per_week) || 4;
  const pTime = Number(intake?.time_per_session) || 60;
  const pTier = clientEquipTier(intake?.equipment ?? []);

  // 1. Equipment feasibility is a HARD gate: never suggest a program the client
  //    cannot physically perform (e.g. a barbell/machine program to a
  //    dumbbells-only client). Fall back to the full set only if the gate would
  //    leave nothing (shouldn't happen given the library's equipment coverage).
  const feasible = templates.filter((t) => equipFit(pTier, progEquipBucket(t.equipment || "")) >= 0.5);
  const pool0 = feasible.length ? feasible : templates;

  // 2. Days/week is a near-hard constraint. A client who asked for N days must
  //    never be handed a program that is 2+ days off when a closer one exists
  //    (the old soft 18% weight let a strong goal match win with a 3-day split
  //    for a 5-day client). Restrict to the closest available day band: exact
  //    matches if any exist, otherwise within one day, before goal scoring.
  const dayDist = (t: any) => Math.abs((Number(t.sessions_per_week) || 4) - pDays);
  const minDayDist = Math.min(...pool0.map(dayDist));
  const band = Math.max(minDayDist, 1);
  const pool = pool0.filter((t) => dayDist(t) <= band);

  let best: any = null, bestScore = -1;
  for (const t of pool) {
    const gs = (GOAL_M[pGoal] && GOAL_M[pGoal][progGoal(t.program_type)]) ?? 0.4;
    const tExp = expFromTags(t);
    const d = Math.abs((EXP_ORDER[tExp] ?? 0) - (EXP_ORDER[pExp] ?? 0));
    const es = d === 0 ? 1 : d === 1 ? 0.6 : 0.25;
    const dd = dayDist(t);
    const ds = dd === 0 ? 1 : dd === 1 ? 0.7 : 0.4;
    const eqs = equipFit(pTier, progEquipBucket(t.equipment || ""));
    // Within an already equip-feasible, day-banded pool: goal leads, exact-day
    // is strongly preferred, experience and equipment break the remaining ties.
    const score = gs * 0.40 + ds * 0.24 + es * 0.18 + eqs * 0.18;
    if (score > bestScore) { bestScore = score; best = t; }
  }

  // adjustment notes for the coach
  const notes: string[] = [];
  if ((best.sessions_per_week || 4) !== pDays) notes.push(`client wants ${pDays} days/week (template is ${best.sessions_per_week}); adjust the split`);
  if (pTime && best.time_per_session && pTime < best.time_per_session) notes.push(`client has ~${pTime} min/session (template ~${best.time_per_session}); trim or superset`);
  if (equipFit(pTier, progEquipBucket(best.equipment || "")) < 0.5) notes.push(`client equipment (${pTier}) does not fully cover this template; swap the machine/barbell work for what they have`);
  if (expFromTags(best) !== pExp) notes.push(`scale volume and complexity for a ${pExp} lifter`);
  if (intake?.injuries && String(intake.injuries).trim()) notes.push(`work around stated injuries: ${String(intake.injuries).slice(0, 120)}`);

  const desc = `Suggested from intake (best fit: ${best.name}).` + (notes.length ? " Consider: " + notes.join("; ") + "." : " Looks like a clean fit.");

  const { data: created, error } = await supabase.from("programs").insert({
    coach_id: coachId, name: best.name, description: desc.slice(0, 1000),
    program_type: best.program_type, sessions_per_week: best.sessions_per_week, time_per_session: best.time_per_session,
    equipment: best.equipment, nutrition_approach: best.nutrition_approach, non_negotiables: best.non_negotiables,
    tags: best.tags, est_weeks: best.est_weeks, weeks: best.weeks,
    is_template: false, client_id: client.id, parent_program_id: best.id, status: "draft",
  }).select("id").single();
  if (error) return json({ error: "insert_failed", detail: error.message }, 500);

  if (coachId) {
    await supabase.from("notifications").insert({
      coach_id: coachId, kind: "program_suggested",
      title: `Program suggestion for ${client.preferred_name ?? client.name ?? "a new client"}`,
      body: `Best fit: ${best.name}. Review and approve to send it.`, link_path: "/",
    }).then(() => {}, () => {});
  }
  return json({ ok: true, program_id: created.id, template: best.name, notes }, 200);
});

function expFromTags(t: any): string {
  const tags = (t.tags ?? []).map(lc).join(" ");
  if (/advanced/.test(tags)) return "advanced";
  if (/beginner|foundation/.test(tags)) return "beginner";
  return "intermediate";
}
