// Edge function: archetype-router
//
// Routes a newly-signed-up Group Training client into the nearest archetype
// template based on their intake answers. Sets clients.archetype_id and
// triggers program-generate with the archetype's starting weeks JSON.
//
// PARKED: deploy only when MULTI_TIER_ENABLED flips to true per HOW_TO_SHIP.md.
//
// Triggers:
//   - stripe-webhook after a Group subscription is created
//   - intake-quiz after a Group client completes intake
//   - admin/manual coach re-route ("this archetype isn't fitting, try a different one")
//
// Body: { client_id, source?: 'intake' | 'stripe' | 'manual', override_slug?: string }
// Returns: { archetype_id, archetype_name, program_generation_triggered }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireCoach } from "../_shared/auth.js";
import { MULTI_TIER_ENABLED } from "../_shared/feature_flags.js";

const ROUTING_DEFAULT = "maintenance_lifter"; // fallback if no rule matches

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  if (!MULTI_TIER_ENABLED) {
    return json({ error: "multi_tier_not_enabled" }, 503);
  }

  // Service-role or coach passcode
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const isService = req.headers.get("authorization") === `Bearer ${serviceRoleKey}`;
  const isCoach = !requireCoach(req);
  if (!isService && !isCoach) return json({ error: "unauthorized" }, 401);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

  let body: any = {};
  try { body = await req.json(); } catch {}
  if (!body.client_id) return json({ error: "client_id_required" }, 400);

  // Load client + intake
  const [{ data: client }, { data: intake }] = await Promise.all([
    supabase.from("clients").select("*").eq("id", body.client_id).maybeSingle(),
    supabase.from("intake_responses").select("*").eq("client_id", body.client_id).order("completed_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!client) return json({ error: "client_not_found" }, 404);
  if (client.tier !== "group") return json({ error: "archetype_only_for_group_tier" }, 400);

  // Determine archetype
  let archetypeSlug: string;
  if (body.override_slug) {
    archetypeSlug = body.override_slug;
  } else if (!intake) {
    archetypeSlug = ROUTING_DEFAULT;
  } else {
    archetypeSlug = routeToArchetype(intake);
  }

  // Load the archetype template owned by this client's coach
  const { data: template } = await supabase
    .from("archetype_templates")
    .select("*")
    .eq("coach_id", client.coach_id)
    .eq("slug", archetypeSlug)
    .eq("is_active", true)
    .maybeSingle();

  if (!template) {
    return json({
      error: "archetype_template_missing",
      detail: `Coach ${client.coach_id} has not authored an active template for archetype ${archetypeSlug}. Fall back to coach-authored custom program.`,
    }, 422);
  }

  // Persist archetype assignment
  await supabase.from("clients")
    .update({ archetype_id: archetypeSlug })
    .eq("id", client.id);

  // Trigger program-generate with the archetype template as starting weeks.
  // program-generate handles its own personalization layer + safety lint.
  const programResp = await fetch(
    `${Deno.env.get("SUPABASE_URL")!}/functions/v1/program-generate`,
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: client.id,
        trigger: "intake",
        starting_template_id: template.id,
        starting_weeks: template.weeks,
      }),
    },
  );
  const programResult = await programResp.json().catch(() => ({}));

  return json({
    archetype_id: archetypeSlug,
    archetype_name: template.name,
    program_generation_triggered: programResp.ok,
    program_result: programResult,
  });
});

// Routing rules. Returns the most-fit archetype slug for an intake row.
// Order matters: most-specific (postpartum, back-friendly) checked first,
// then goal-driven, then default.
function routeToArchetype(intake: any): string {
  const goals = (intake.primary_goal || "").toLowerCase();
  const injuries = ((intake.injuries_list || []) as string[]).map((s) => s.toLowerCase());
  const days = intake.days_per_week || 4;
  const age = intake.age || 30;
  const bf = intake.body_fat_pct || null;
  const postpartum = intake.is_postpartum || (intake.life_status || "").toLowerCase().includes("postpartum");
  const exAthlete = (intake.training_history || "").toLowerCase().includes("athlete") || (intake.training_history || "").toLowerCase().includes("sport");
  const setting = (intake.training_setting || "gym").toLowerCase();

  // Hard-priority safety routings
  if (postpartum) return "postpartum_return";
  if (injuries.some((i) => i.includes("back") || i.includes("disc") || i.includes("spine"))) {
    return "back_friendly";
  }

  // Goal + body comp routings
  if (goals.includes("lose") || goals.includes("cut") || goals.includes("fat")) {
    if (bf && bf >= 30) return "desk_cut";
    if (age >= 30) return "mid_30s_reclaim";
    return "desk_cut";
  }
  if (goals.includes("size") || goals.includes("muscle") || goals.includes("build")) {
    if (age <= 25 && bf && bf <= 22) return "lean_build";
    if (goals.includes("glute") || goals.includes("lower")) return "lower_body_focus";
    return "lean_build";
  }
  if (goals.includes("glute") || goals.includes("lower body") || goals.includes("legs")) {
    return "lower_body_focus";
  }
  if (exAthlete || goals.includes("performance") || goals.includes("athletic") || goals.includes("sport")) {
    return "athletic_crossover";
  }
  if (goals.includes("maintain") || goals.includes("stay")) {
    return "maintenance_lifter";
  }

  // Default
  return ROUTING_DEFAULT;
}
