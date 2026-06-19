// Edge function: foods
//
// Actions (?action=):
//   search    , fuzzy search the food DB (?q= or { q })
//   get       , get one food by id
//   list      , return all foods (paginated, mostly for admin)
//
// Auth: client token (clients searching for foods to log)
//       OR coach passcode (coaches building meal plans)
//       OR anon (browsing the database, read-only is safe)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient } from "../_shared/auth.js";
import { FOODS, Food } from "../_shared/foods.js";

// Lazily-created, reused service-role client. Several actions (search,
// custom-* CRUD, and the get() DB fallback) need a service-role connection;
// memoize it so we never build more than one per isolate.
let _serviceClient: any = null;
function getServiceClient() {
  if (!_serviceClient) {
    _serviceClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
  }
  return _serviceClient;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "search";
  let body: any = {};
  if (req.method === "POST") {
    try { body = await req.json(); } catch {}
  }

  // Custom-food actions require a client token
  if (action === "create-custom" || action === "list-custom" || action === "delete-custom") {
    const auth = await requireClient(req);
    if (!auth.ok) return auth.response;
    const supabase = getServiceClient();
    if (action === "create-custom") return await createCustom(supabase, auth.clientId, body);
    if (action === "list-custom")   return await listCustom(supabase, auth.clientId);
    if (action === "delete-custom") return await deleteCustom(supabase, auth.clientId, body);
  }

  // Search needs to combine the curated DB + the caller's custom foods
  if (action === "search") {
    const auth = await requireClient(req);
    const clientId = auth.ok ? auth.clientId : null;
    let customs: any[] = [];
    if (clientId) {
      const supabase = getServiceClient();
      const { data } = await supabase
        .from("custom_foods")
        .select("*")
        .eq("client_id", clientId);
      customs = data ?? [];
    }
    return search(url, body, customs);
  }

  switch (action) {
    case "get":    return await get(url, body);
    case "list":   return await list(url);
    default:       return json({ error: "unknown_action", action }, 400);
  }
});

function search(url: URL, body: any, customs: any[] = []) {
  // NOTE: this searches only the static FOODS array + the caller's custom_foods.
  // It does NOT search the DB `foods` table (UPC/OpenFoodFacts/curated rows).
  // That is intentional: DB-backed food search is delegated to the separate
  // /food-search edge function (the SPA's FoodSearchModal calls that, then runs
  // normalizeFoodForPicker on the per-serving results). Only get() needs the DB
  // fallback because the Recents tap replays a stored DB food_id straight here.
  const q = (body.q ?? url.searchParams.get("q") ?? "").trim().toLowerCase();
  if (!q || q.length < 1) return json({ results: [], q }, 200);
  const limit = Math.min(50, parseInt(url.searchParams.get("limit") ?? "20", 10));

  // Wrap custom foods into Food shape (per_100g derived from their serving)
  const customAsFoods: Food[] = customs.map((c) => {
    const sg = Number(c.serving_g) || 100;
    const ratio = 100 / sg;
    return {
      id: `custom-${c.id}`,
      name: c.name,
      brand: c.brand,
      category: c.is_recipe ? "recipe" : "custom",
      serving_g: sg,
      serving_label: c.serving_label,
      per_100g: {
        calories:  Math.round((c.calories || 0) * ratio),
        protein_g: Math.round((c.protein_g || 0) * ratio * 10) / 10,
        carbs_g:   Math.round((c.carbs_g || 0) * ratio * 10) / 10,
        fat_g:     Math.round((c.fat_g || 0) * ratio * 10) / 10,
        ...(c.fiber_g != null ? { fiber_g: Math.round(c.fiber_g * ratio * 10) / 10 } : {}),
        ...(c.sugar_g != null ? { sugar_g: Math.round(c.sugar_g * ratio * 10) / 10 } : {}),
        ...(c.sodium_mg != null ? { sodium_mg: Math.round(c.sodium_mg * ratio) } : {}),
      },
      source: "estimate",
    };
  });

  const pool = [...customAsFoods, ...FOODS];
  const scored = pool
    .map((f) => ({ food: f, score: scoreMatch(f, q) + (f.id.startsWith("custom-") ? 50 : 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.food);

  return json({ results: scored, q, total: pool.length }, 200);
}

async function createCustom(supabase: any, clientId: string, body: any) {
  if (!body.name || typeof body.name !== "string") return json({ error: "name_required" }, 400);
  if (body.calories == null) return json({ error: "calories_required" }, 400);
  const { data, error } = await supabase
    .from("custom_foods")
    .insert({
      client_id: clientId,
      name: body.name,
      brand: body.brand ?? null,
      serving_g: body.serving_g ?? 100,
      serving_label: body.serving_label ?? `${body.serving_g ?? 100}g`,
      calories: Math.round(body.calories),
      protein_g: body.protein_g ?? 0,
      carbs_g: body.carbs_g ?? 0,
      fat_g: body.fat_g ?? 0,
      fiber_g: body.fiber_g ?? null,
      sugar_g: body.sugar_g ?? null,
      sodium_mg: body.sodium_mg ?? null,
      is_recipe: !!body.is_recipe,
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ food: data }, 200);
}

async function listCustom(supabase: any, clientId: string) {
  const { data, error } = await supabase
    .from("custom_foods")
    .select("*")
    .eq("client_id", clientId)
    .order("name");
  if (error) return json({ error: error.message }, 500);
  return json({ results: data ?? [] }, 200);
}

async function deleteCustom(supabase: any, clientId: string, body: any) {
  if (!body.id) return json({ error: "id_required" }, 400);
  const { error } = await supabase.from("custom_foods").delete()
    .eq("id", body.id).eq("client_id", clientId);
  if (error) return json({ error: error.message }, 500);
  return json({ deleted: true }, 200);
}

function scoreMatch(f: Food, q: string): number {
  const name = f.name.toLowerCase();
  const cat = f.category.toLowerCase();
  const brand = (f.brand ?? "").toLowerCase();
  const aliases = (f.aliases ?? []).map((a) => a.toLowerCase());

  let score = 0;

  // Exact name match: huge boost
  if (name === q) score += 1000;
  // Name starts with query
  if (name.startsWith(q)) score += 500;
  // Any word in name starts with query
  if (name.split(/\s|,/).some((w) => w.startsWith(q))) score += 200;
  // Substring in name
  if (name.includes(q)) score += 100;
  // Brand match
  if (brand && brand.includes(q)) score += 300;
  // Alias match
  if (aliases.some((a) => a === q)) score += 600;
  if (aliases.some((a) => a.includes(q))) score += 150;
  // Category match (lowest priority)
  if (cat.includes(q)) score += 20;

  return score;
}

async function get(url: URL, body: any) {
  const id = body.id ?? url.searchParams.get("id");
  if (!id) return json({ error: "id_required" }, 400);

  // 1) Static curated array (slug ids like "chicken-breast-cooked").
  const staticFood = FOODS.find((f) => f.id === id);
  if (staticFood) return json({ food: staticFood }, 200);

  // 2) DB fallback. The SPA "Recents" tap (client_frequent_foods view) replays
  //    whatever food_id was originally logged. Foods added via DB food-search,
  //    UPC barcode, or OpenFoodFacts carry a UUID food_id that is never in the
  //    static array, and custom foods carry a "custom-<uuid>" id. Both 404'd
  //    here before, so the re-log button silently did nothing. Look them up in
  //    the DB and return them in the SAME { food: Food } per_100g shape the SPA
  //    consumes directly (it does NOT run normalizeFoodForPicker on this path).
  const supabase = getServiceClient();

  // 2a) Custom foods: id is "custom-<uuid>". The custom_foods row stores macros
  //     per its serving_g serving (mirrors the search() mapping above).
  if (typeof id === "string" && id.startsWith("custom-")) {
    const customId = id.slice("custom-".length);
    const { data: c } = await supabase
      .from("custom_foods")
      .select("*")
      .eq("id", customId)
      .maybeSingle();
    if (c) {
      const sg = Number(c.serving_g) || 100;
      const ratio = 100 / sg;
      const food: Food = {
        id,
        name: c.name,
        brand: c.brand ?? undefined,
        category: c.is_recipe ? "recipe" : "custom",
        serving_g: sg,
        serving_label: c.serving_label,
        per_100g: {
          calories:  Math.round((c.calories || 0) * ratio),
          protein_g: Math.round((c.protein_g || 0) * ratio * 10) / 10,
          carbs_g:   Math.round((c.carbs_g || 0) * ratio * 10) / 10,
          fat_g:     Math.round((c.fat_g || 0) * ratio * 10) / 10,
          ...(c.fiber_g != null ? { fiber_g: Math.round(c.fiber_g * ratio * 10) / 10 } : {}),
          ...(c.sugar_g != null ? { sugar_g: Math.round(c.sugar_g * ratio * 10) / 10 } : {}),
          ...(c.sodium_mg != null ? { sodium_mg: Math.round(c.sodium_mg * ratio) } : {}),
        },
        source: "estimate",
      };
      return json({ food }, 200);
    }
    return json({ error: "not_found" }, 404);
  }

  // 2b) DB foods table (UUID id). Columns per migration
  //     20260603100000_tranche_a_foundation.sql: serving_size_g,
  //     serving_size_label, kcal_per_serving, protein_g, carbs_g, fat_g,
  //     fiber_g, brand, source. Macros are stored PER SERVING, so convert to
  //     per_100g (ratio = 100 / serving_size_g) to match the Food shape.
  const { data: row } = await supabase
    .from("foods")
    .select("id, upc, name, brand, serving_size_g, serving_size_label, kcal_per_serving, protein_g, carbs_g, fat_g, fiber_g, source")
    .eq("id", id)
    .maybeSingle();
  if (row) {
    const sg = Number(row.serving_size_g) || 100;
    const ratio = 100 / sg;
    const food: Food = {
      id: String(row.id),
      name: row.name,
      brand: row.brand ?? undefined,
      category: row.source ?? "curated",
      serving_g: sg,
      serving_label: row.serving_size_label ?? "1 serving",
      per_100g: {
        calories:  Math.round((Number(row.kcal_per_serving) || 0) * ratio),
        protein_g: Math.round((Number(row.protein_g) || 0) * ratio * 10) / 10,
        carbs_g:   Math.round((Number(row.carbs_g) || 0) * ratio * 10) / 10,
        fat_g:     Math.round((Number(row.fat_g) || 0) * ratio * 10) / 10,
        ...(row.fiber_g != null ? { fiber_g: Math.round(Number(row.fiber_g) * ratio * 10) / 10 } : {}),
      },
      source: "estimate",
    };
    return json({ food }, 200);
  }

  return json({ error: "not_found" }, 404);
}

function list(url: URL) {
  // TODO: list() returns only the static FOODS array (admin/browse use). It does
  // not page over the DB `foods` table. Left as-is since the admin browse surface
  // does not consume DB rows; extend with a DB query here if that changes.
  const limit = Math.min(500, parseInt(url.searchParams.get("limit") ?? "50", 10));
  const offset = Math.max(0, parseInt(url.searchParams.get("offset") ?? "0", 10));
  const cat = url.searchParams.get("category");
  const filtered = cat ? FOODS.filter((f) => f.category === cat) : FOODS;
  return json({
    results: filtered.slice(offset, offset + limit),
    total: filtered.length,
    offset, limit,
    categories: [...new Set(FOODS.map((f) => f.category))],
  }, 200);
}
