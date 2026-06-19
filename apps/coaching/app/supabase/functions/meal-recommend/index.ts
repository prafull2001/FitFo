// Edge function: meal-recommend
//
// Returns the client's daily macro target, a per-meal split, and a set of
// recommended meals per slot from the meal_templates library, filtered to the
// client's dietary needs (from intake) and ranked by how well each meal fits
// that slot's macro target.
//
// These are SUGGESTIONS, not medical advice. The client can pick one (logs it),
// swap to another, or log their own food against the per-meal targets instead.
//
// Auth: client token. client_id comes from the verified token, never the body.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient } from "../_shared/auth.js";

// Per-meal split ratios by meals-per-day. Same ratio applies to every macro so
// the slots always sum back to the daily target.
const SPLITS: Record<number, { slot: string; pct: number }[]> = {
  3: [
    { slot: "breakfast", pct: 0.30 },
    { slot: "lunch", pct: 0.35 },
    { slot: "dinner", pct: 0.35 },
  ],
  4: [
    { slot: "breakfast", pct: 0.25 },
    { slot: "lunch", pct: 0.30 },
    { slot: "dinner", pct: 0.30 },
    { slot: "snack", pct: 0.15 },
  ],
  5: [
    { slot: "breakfast", pct: 0.24 },
    { slot: "lunch", pct: 0.28 },
    { slot: "dinner", pct: 0.28 },
    { slot: "snack", pct: 0.20 }, // surfaced as snacks (client can split into two)
  ],
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;
  const clientId = auth.clientId;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Daily targets + the client's coach + intake dietary signals.
  const [{ data: nt }, { data: client }] = await Promise.all([
    supabase.from("nutrition_targets").select("calories, protein_g, carbs_g, fat_g, meals_per_day").eq("client_id", clientId).maybeSingle(),
    supabase.from("clients").select("coach_id, assigned_coach_id").eq("id", clientId).maybeSingle(),
  ]);

  if (!nt || !nt.calories) {
    return json({ ready: false, reason: "no_targets", message: "Your coaches set your daily targets first. Once your nutrition targets are live, meal suggestions appear here." }, 200);
  }

  const { data: intake } = await supabase
    .from("intake_responses")
    .select("eating_pattern, food_allergies, food_restrictions, food_dislikes, meals_per_day_pref, workout_time_of_day, earliest_meal_time, latest_meal_time, eating_constraints")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // ---- dietary filter ----
  const pattern = String(intake?.eating_pattern ?? "").toLowerCase();
  const restrictions = (intake?.food_restrictions ?? []).map((s: string) => String(s).toLowerCase());
  const allergies = (intake?.food_allergies ?? []).map((s: string) => String(s).toLowerCase());
  const dislikes = String(intake?.food_dislikes ?? "").toLowerCase();
  const has = (arr: string[], kw: string) => arr.some((s) => s.includes(kw)) || pattern.includes(kw);

  const needVegan = has(restrictions, "vegan");
  const needVeg = needVegan || has(restrictions, "vegetarian");
  const needPesc = has(restrictions, "pescatarian");
  const needDairyFree = has(restrictions, "dairy") || has(allergies, "dairy") || has(allergies, "lactose") || has(restrictions, "dairy_free");
  const needGlutenFree = has(restrictions, "gluten") || has(allergies, "gluten") || has(restrictions, "celiac") || has(allergies, "wheat");

  // Keyword list to exclude from ingredients (allergens + dislikes).
  const excludeKeywords: string[] = [];
  const allergenMap: Record<string, string[]> = {
    nut: ["almond", "peanut", "walnut", "cashew", "pistachio", "pecan", "nut butter"],
    peanut: ["peanut"],
    shellfish: ["shrimp", "prawn", "crab", "lobster", "scallop"],
    fish: ["salmon", "tuna", "cod", "tilapia", "white fish", "sardine"],
    egg: ["egg"],
    soy: ["soy", "tofu", "tempeh", "edamame"],
  };
  for (const a of allergies) for (const [k, kws] of Object.entries(allergenMap)) if (a.includes(k)) excludeKeywords.push(...kws);
  for (const d of dislikes.split(/[,;]+/).map((s) => s.trim()).filter((s) => s.length >= 3)) excludeKeywords.push(d);

  function passesDiet(m: any): boolean {
    const tags: string[] = (m.tags ?? []).map((t: string) => String(t).toLowerCase());
    if (needVegan && !tags.includes("vegan")) return false;
    if (needVeg && !tags.includes("vegetarian") && !tags.includes("vegan")) return false;
    if (needPesc && !(tags.includes("vegetarian") || tags.includes("vegan") || tags.includes("pescatarian"))) return false;
    if (needDairyFree && !tags.includes("dairy_free") && !tags.includes("vegan")) return false;
    if (needGlutenFree && !tags.includes("gluten_free")) return false;
    if (excludeKeywords.length) {
      const hay = (m.name + " " + (m.ingredients ?? []).map((i: any) => i.item).join(" ")).toLowerCase();
      if (excludeKeywords.some((kw) => hay.includes(kw))) return false;
    }
    return true;
  }

  // ---- per-meal split (meal count from the client's stated preference) ----
  let mpd = Number(intake?.meals_per_day_pref) || Number(nt.meals_per_day) || (pattern.includes("2") ? 2 : pattern.includes("3") ? 3 : 4);
  if (mpd < 2) mpd = 2;
  if (mpd > 5) mpd = 5;
  if (!SPLITS[mpd]) mpd = 4;
  const split = SPLITS[mpd];
  const perMeal = split.map((s) => ({
    slot: s.slot,
    kcal: Math.round(nt.calories * s.pct),
    protein_g: Math.round((nt.protein_g ?? 0) * s.pct),
    carbs_g: Math.round((nt.carbs_g ?? 0) * s.pct),
    fat_g: Math.round((nt.fat_g ?? 0) * s.pct),
    note: "",
  }));

  // ---- peri-workout carb timing ----
  // Put more of the day's carbs in the meal around the workout window (energy
  // in before, recovery after), with a touch less fat there for faster
  // digestion. Protein stays even across the day.
  const woTime = String(intake?.workout_time_of_day ?? "").toLowerCase();
  const WO_SLOT: Record<string, string> = {
    early_morning: "breakfast", morning: "breakfast", midday: "lunch", afternoon: "lunch", evening: "dinner",
  };
  const woSlot = WO_SLOT[woTime];
  const target = perMeal.find((m) => m.slot === woSlot);
  if (target && perMeal.length > 1) {
    const others = perMeal.filter((m) => m !== target);
    // shift ~20% of the day's carbs into the workout meal from the others
    const carbShift = Math.round((nt.carbs_g ?? 0) * 0.20);
    const perOther = Math.floor(carbShift / others.length);
    let moved = 0;
    for (const o of others) { const take = Math.min(perOther, Math.max(0, o.carbs_g - 10)); o.carbs_g -= take; moved += take; }
    target.carbs_g += moved;
    // a little fat off the workout meal, spread to others
    const fatShift = Math.min(target.fat_g - 5, Math.round((nt.fat_g ?? 0) * 0.10));
    if (fatShift > 0) { target.fat_g -= fatShift; const perO = Math.floor(fatShift / others.length); for (const o of others) o.fat_g += perO; }
    target.note = "around your workout: more carbs for energy and recovery";
    // recompute kcal from the adjusted macros so each meal stays consistent
    for (const m of perMeal) m.kcal = Math.round(m.protein_g * 4 + m.carbs_g * 4 + m.fat_g * 9);
  }

  // ---- load the library (global + this coach) ----
  const coachIds = [client?.coach_id, client?.assigned_coach_id].filter(Boolean);
  let q = supabase.from("meal_templates")
    .select("id, meal_slot, name, description, kcal, protein_g, carbs_g, fat_g, fiber_g, prep_minutes, ingredients, recipe, tags, size")
    .eq("is_active", true);
  // global OR this coach's meals
  q = coachIds.length
    ? q.or(`coach_id.is.null,coach_id.in.(${coachIds.join(",")})`)
    : q.is("coach_id", null);
  const { data: lib } = await q;
  const meals = (lib ?? []).filter(passesDiet);

  // ---- rank per slot ----
  const recommendations: Record<string, any[]> = {};
  for (const pm of perMeal) {
    const slotMeals = meals.filter((m) => m.meal_slot === pm.slot);
    const scored = slotMeals.map((m) => {
      const kcalGap = Math.abs(m.kcal - pm.kcal);
      const proteinShort = Math.max(0, pm.protein_g - m.protein_g);
      // lower is better: kcal closeness dominates, protein shortfall penalized
      const score = kcalGap + proteinShort * 4;
      return { m, score };
    }).sort((a, b) => a.score - b.score);
    recommendations[pm.slot] = scored.slice(0, 8).map((s) => s.m);
  }

  return json({
    ready: true,
    daily: { calories: nt.calories, protein_g: nt.protein_g, carbs_g: nt.carbs_g, fat_g: nt.fat_g },
    meals_per_day: mpd,
    per_meal: perMeal,
    recommendations,
    disclaimer: "These are meal suggestions to help you hit your targets, not medical or dietary prescriptions. Adjust to your own preferences and any medical guidance.",
  }, 200);
});
