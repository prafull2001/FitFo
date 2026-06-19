// Edge function: food-search
//
// GET ?q=<query> [&upc=<barcode>] [&limit=20]
//
// Search the global `foods` table by name (Postgres tsv full-text index via
// idx_foods_name_search) OR exact UPC match. If UPC is provided and not in
// our DB, hits OpenFoodFacts as a fallback and caches the result.
//
// Auth: this endpoint is public-but-rate-limited. Most callers will be
// clients searching while logging a meal, but the food DB is a reference
// table (anon read is allowed in RLS) so we don't strictly require a token.
// We still rate-limit per IP to keep the OpenFoodFacts fallback from being
// abused as a free barcode-lookup proxy.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { logEvent } from "../_shared/events.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET" && req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Accept params from either query string (GET) or JSON body (POST).
  const url = new URL(req.url);
  let body: any = {};
  if (req.method === "POST") {
    try { body = await req.json(); } catch { body = {}; }
    if (body === null || typeof body !== "object" || Array.isArray(body)) body = {};
  }

  const q = String(body.q ?? url.searchParams.get("q") ?? "").trim();
  const upc = String(body.upc ?? url.searchParams.get("upc") ?? "").trim();
  const limit = Math.min(50, Math.max(1, parseInt(String(body.limit ?? url.searchParams.get("limit") ?? "20"), 10)));

  if (!q && !upc) return json({ error: "q_or_upc_required" }, 400);

  // Rate limit. Two buckets: IP-wide (cheap local searches) +
  // a tighter upc-lookup bucket (the OpenFoodFacts fallback is the
  // expensive path that we want to throttle harder).
  const ip = clientIp(req);
  const rl = await rateLimit(supabase, [
    { key: `food-search:ip:${ip}`, max: 120, windowSec: 60 },
    ...(upc ? [{ key: `food-search:upc-ip:${ip}`, max: 30, windowSec: 60 }] : []),
  ]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // ----- UPC PATH -----
  // If a barcode is provided, try a direct equality match first. We don't
  // also do a name search even if q is also present, barcode wins.
  if (upc) {
    // Light sanitization: barcodes are digit strings (UPC-12, EAN-13, etc).
    if (!/^[0-9]{6,14}$/.test(upc)) return json({ error: "invalid_upc" }, 400);

    const { data: local } = await supabase
      .from("foods")
      .select("*")
      .eq("upc", upc)
      .maybeSingle();
    if (local) {
      return json({ results: [local], source: "local", upc }, 200);
    }

    // Fallback to OpenFoodFacts. Their API is free + unauthenticated.
    // If the lookup fails or the product is missing, return empty results
    // (NOT 500, the caller can show "no match, log custom").
    try {
      const offUrl = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(upc)}.json`;
      const offResp = await fetch(offUrl, {
        // User-Agent is required by OFF terms of service; identify ourselves.
        headers: { "User-Agent": "fitness-coaching-app/1.0 (food-search)" },
      });
      if (!offResp.ok) {
        await logEvent(supabase, "food_search.off_http_error", { props: { upc, status: offResp.status } });
        return json({ results: [], source: "openfoodfacts", upc, found: false }, 200);
      }
      const offJson = await offResp.json();
      if (offJson?.status !== 1 || !offJson?.product) {
        return json({ results: [], source: "openfoodfacts", upc, found: false }, 200);
      }
      const product = offJson.product;
      const cached = mapOffProductToFood(upc, product);
      if (!cached) {
        // Couldn't extract enough macro data to make a useful row.
        return json({ results: [], source: "openfoodfacts", upc, found: false, reason: "insufficient_data" }, 200);
      }

      // Cache it. Upsert on the unique upc column. If the cache write fails
      // we still return the parsed row to the caller so the lookup isn't lost.
      const { data: inserted, error: insertErr } = await supabase
        .from("foods")
        .upsert(cached, { onConflict: "upc" })
        .select("*")
        .maybeSingle();

      if (insertErr) {
        console.error("food_search.cache_write_failed", insertErr.message);
        await logEvent(supabase, "food_search.off_cache_failed", { props: { upc, detail: insertErr.message } });
        // Return the parsed row inline (without an id) so the SPA can still log it
        return json({ results: [{ ...cached, id: null }], source: "openfoodfacts", upc, cached: false }, 200);
      }

      await logEvent(supabase, "food_search.off_cached", { props: { upc, name: cached.name } });
      return json({ results: [inserted], source: "openfoodfacts", upc, cached: true }, 200);
    } catch (err) {
      console.error("food_search.off_fetch_threw", (err as Error)?.message ?? err);
      await logEvent(supabase, "food_search.off_threw", { props: { upc } });
      return json({ results: [], source: "openfoodfacts", upc, found: false, error: "lookup_failed" }, 200);
    }
  }

  // ----- NAME PATH -----
  // Query length floor stops accidental empty / one-letter spam from running
  // a full-table search.
  if (q.length < 2) return json({ results: [], q, total: 0 }, 200);

  // Use full-text search on (name || ' ' || brand), exactly what
  // idx_foods_name_search indexes. plainto_tsquery handles the user's raw
  // input safely (no need to escape ' or special chars).
  // We rank by ts_rank and break ties with verified=true (curated wins over
  // user_submitted), then alphabetical for stability.
  const { data, error } = await supabase
    .rpc("food_search_tsv", { p_query: q, p_limit: limit });
  if (error) {
    // If the RPC doesn't exist yet, fall back to ilike (less precise but
    // doesn't 500 on a fresh deploy that hasn't applied the RPC migration).
    console.warn("food_search.tsv_rpc_unavailable", error.message);
    const { data: fallback, error: fbErr } = await supabase
      .from("foods")
      .select("*")
      .ilike("name", `%${q}%`)
      .order("verified", { ascending: false })
      .order("name", { ascending: true })
      .limit(limit);
    if (fbErr) return json({ error: "search_failed", detail: fbErr.message }, 500);
    return json({ results: fallback ?? [], q, total: (fallback ?? []).length, mode: "ilike" }, 200);
  }
  return json({ results: data ?? [], q, total: (data ?? []).length, mode: "tsv" }, 200);
});

/**
 * Map OpenFoodFacts product JSON to our `foods` table row shape.
 * Returns null if the product is missing the macro data we need.
 *
 * OFF stores nutriments per 100g AND per serving. We prefer per-serving
 * since that's what the food-log function uses. If per-serving is absent
 * we fall back to per-100g with serving_size_g=100.
 */
function mapOffProductToFood(upc: string, p: any): Record<string, unknown> | null {
  const name: string = String(p.product_name ?? p.product_name_en ?? "").trim();
  if (!name) return null;
  const brand: string = String(p.brands ?? "").split(",")[0]?.trim() || "";
  const nutr = p.nutriments ?? {};

  // Prefer per-serving values; OFF uses *_serving suffix
  let kcal = num(nutr["energy-kcal_serving"]);
  let protein = num(nutr["proteins_serving"]);
  let carbs = num(nutr["carbohydrates_serving"]);
  let fat = num(nutr["fat_serving"]);
  let fiber = num(nutr["fiber_serving"]);
  let servingG = parseServingG(p.serving_size, p.serving_quantity);
  let servingLabel = String(p.serving_size ?? "").trim() || null;

  // If per-serving is missing, derive from per-100g (and document that
  // serving_size_g = 100 to keep math honest).
  const havePerServing = kcal != null && protein != null && carbs != null && fat != null;
  if (!havePerServing) {
    kcal = num(nutr["energy-kcal_100g"]);
    protein = num(nutr["proteins_100g"]);
    carbs = num(nutr["carbohydrates_100g"]);
    fat = num(nutr["fat_100g"]);
    fiber = num(nutr["fiber_100g"]);
    servingG = servingG ?? 100;
    if (!servingLabel) servingLabel = "100 g";
  }

  // Still missing the basics, bail.
  if (kcal == null && protein == null && carbs == null && fat == null) return null;

  return {
    upc,
    name,
    brand: brand || null,
    serving_size_g: servingG,
    serving_size_label: servingLabel,
    kcal_per_serving: kcal,
    protein_g: protein,
    carbs_g: carbs,
    fat_g: fat,
    fiber_g: fiber,
    source: "openfoodfacts",
    verified: false,
  };
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function parseServingG(servingSize: unknown, servingQty: unknown): number | null {
  // serving_quantity is usually pre-parsed (in grams) when OFF can detect it.
  const qty = Number(servingQty);
  if (isFinite(qty) && qty > 0) return qty;
  // Fall back to parsing "30 g" / "1 cup (240 ml)" etc.
  const s = String(servingSize ?? "").toLowerCase();
  const m = s.match(/(\d+(?:\.\d+)?)\s*g\b/);
  if (m) return Number(m[1]);
  return null;
}
