// Edge function: food-log-add
//
// POST { client_token, date, meal_slot, food_id|custom_food_id|free_text, servings }
//
// Resolves the food via the global `foods` table OR per-client `custom_foods`
// table OR (as a fallback) accepts a free-text food_name with caller-supplied
// macros. Multiplies stored per-serving macros by `servings` and inserts a
// `food_logs` row tied to the authenticated client + date + meal_slot.
//
// Auth: client token (X-Client-Token header or query param). The client_id
// is taken from the verified token, never from the request body, so a
// malicious caller cannot log against another client.
//
// Tranche E: nutrition + adaptive macro engine. Pairs with macro-engine-run
// (Sunday cron) which reads from food_logs to compute adherence.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const VALID_MEAL_SLOTS = ["breakfast", "lunch", "dinner", "snack", "other"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Verify the client token first, we never trust client_id from the body.
  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;
  const clientId = auth.clientId;

  // Robust body parse: null/array JSON would otherwise crash later property
  // accesses (same defensive pattern used by lead-capture R30i).
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};

  // Date defaults to today (UTC date, clients are expected to pass their
  // local date when timezone matters).
  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
    ? body.date
    : new Date().toISOString().slice(0, 10);

  // meal_slot is optional in schema but if provided must be one of the
  // allowed values. Null is fine.
  let mealSlot: string | null = null;
  if (body.meal_slot != null) {
    const ms = String(body.meal_slot).trim().toLowerCase();
    if (!VALID_MEAL_SLOTS.includes(ms)) {
      return json({ error: "invalid_meal_slot", expected: VALID_MEAL_SLOTS }, 400);
    }
    mealSlot = ms;
  }

  // Servings, default 1.0, must be positive. Cap at 100 to prevent abuse.
  let servings = 1.0;
  if (body.servings != null) {
    const s = Number(body.servings);
    if (!isFinite(s) || s <= 0 || s > 100) {
      return json({ error: "invalid_servings", got: body.servings }, 400);
    }
    servings = s;
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Resolve the food source. Priority: food_id > custom_food_id > free_text.
  // Exactly one resolution path must succeed.
  let foodName = "";
  let foodId: string | null = null;
  let customFoodId: string | null = null;
  let perServingKcal = 0;
  let perServingProtein = 0;
  let perServingCarbs = 0;
  let perServingFat = 0;

  if (body.food_id) {
    // Global foods table, has per-serving values directly.
    if (!isUuid(String(body.food_id))) return json({ error: "invalid_food_id" }, 400);
    const { data: f, error } = await supabase
      .from("foods")
      .select("id, name, kcal_per_serving, protein_g, carbs_g, fat_g")
      .eq("id", body.food_id)
      .maybeSingle();
    if (error) return json({ error: "foods_lookup_failed", detail: error.message }, 500);
    if (!f) return json({ error: "food_not_found" }, 404);
    foodId = f.id;
    foodName = f.name;
    perServingKcal = Number(f.kcal_per_serving ?? 0);
    perServingProtein = Number(f.protein_g ?? 0);
    perServingCarbs = Number(f.carbs_g ?? 0);
    perServingFat = Number(f.fat_g ?? 0);
  } else if (body.custom_food_id) {
    // Per-client custom_foods table, stores per-serving values
    // (calories/protein_g/carbs_g/fat_g) plus serving_g. We use the
    // per-serving values directly since `servings` is what the client logs.
    if (!isUuid(String(body.custom_food_id))) return json({ error: "invalid_custom_food_id" }, 400);
    const { data: cf, error } = await supabase
      .from("custom_foods")
      .select("id, name, calories, protein_g, carbs_g, fat_g, client_id")
      .eq("id", body.custom_food_id)
      .maybeSingle();
    if (error) return json({ error: "custom_foods_lookup_failed", detail: error.message }, 500);
    if (!cf) return json({ error: "custom_food_not_found" }, 404);
    // Defense in depth: a custom food belongs to one client; refuse to log it
    // for any other client (otherwise a leaked uuid lets one client snoop on
    // another's macro data).
    if (cf.client_id && cf.client_id !== clientId) {
      return json({ error: "custom_food_not_authorized" }, 403);
    }
    customFoodId = cf.id;
    foodName = cf.name;
    perServingKcal = Number(cf.calories ?? 0);
    perServingProtein = Number(cf.protein_g ?? 0);
    perServingCarbs = Number(cf.carbs_g ?? 0);
    perServingFat = Number(cf.fat_g ?? 0);
  } else if (body.free_text) {
    // Free-text fallback: client types a name + supplies their own macros
    // (e.g. restaurant meal not in either DB). All four macro fields are
    // optional but if any are passed they must be non-negative numbers.
    const name = String(body.free_text).trim();
    if (!name) return json({ error: "free_text_empty" }, 400);
    if (name.length > 200) return json({ error: "free_text_too_long" }, 400);
    foodName = name;
    perServingKcal = nonNegNumber(body.kcal, "kcal");
    perServingProtein = nonNegNumber(body.protein_g, "protein_g");
    perServingCarbs = nonNegNumber(body.carbs_g, "carbs_g");
    perServingFat = nonNegNumber(body.fat_g, "fat_g");
    if (perServingKcal < 0 || perServingProtein < 0 || perServingCarbs < 0 || perServingFat < 0) {
      return json({ error: "negative_macros_not_allowed" }, 400);
    }
  } else {
    return json({ error: "food_id_or_custom_food_id_or_free_text_required" }, 400);
  }

  // Compute logged values (per-serving * servings, rounded to 1 dp for macros
  // and 0.5 dp for kcal, matches `food_logs` numeric precision).
  const kcal = round1(perServingKcal * servings);
  const proteinG = round2(perServingProtein * servings);
  const carbsG = round2(perServingCarbs * servings);
  const fatG = round2(perServingFat * servings);

  // Insert the row. logged_at defaults to now(); we don't override unless the
  // client passes one (back-dating support for "I forgot to log lunch").
  const { data: row, error: insertErr } = await supabase
    .from("food_logs")
    .insert({
      client_id: clientId,
      date,
      meal_slot: mealSlot,
      food_id: foodId,
      custom_food_id: customFoodId,
      food_name: foodName,
      servings,
      kcal,
      protein_g: proteinG,
      carbs_g: carbsG,
      fat_g: fatG,
    })
    .select("*")
    .single();
  if (insertErr) {
    console.error("food_log_insert_failed", insertErr.message);
    return json({ error: "insert_failed", detail: insertErr.message }, 500);
  }

  // Fire-and-forget event so retention/streaks logic (Tranche F) can hook in
  // without us having to import it here.
  await logEvent(supabase, "food_log.added", {
    client_id: clientId,
    props: {
      date,
      meal_slot: mealSlot,
      food_name: foodName,
      kcal,
      source: foodId ? "foods" : (customFoodId ? "custom_foods" : "free_text"),
    },
  });

  return json({ log: row }, 200);
});

function nonNegNumber(v: unknown, _label: string): number {
  // Returns -1 if invalid so caller can reject; 0 if absent.
  if (v == null) return 0;
  const n = Number(v);
  if (!isFinite(n)) return -1;
  return n;
}

function round1(n: number): number {
  // kcal has numeric(7,1) precision in food_logs
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  // protein/carbs/fat have numeric(6,2)
  return Math.round(n * 100) / 100;
}

function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}
