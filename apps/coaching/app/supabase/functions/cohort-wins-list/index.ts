// Edge function: cohort-wins-list
//
// Tranche F (retention surfaces). Public GET endpoint, returns the most
// recent 50 cohort wins so the client SPA can render the cohort feed.
//
// Query params:
//   coach_id    (optional), filter to wins posted by clients of that coach
//   tier        (optional), 'group' | 'one_on_one' (filters by the win's
//                            client's current tier)
//   limit       (optional), 1..50, default 50
//
// Returns: { wins: [{ id, title, detail, win_kind, posted_at,
//                     preferred_name, tier, coach_handle }] }
//
// Auth: requires a valid client token (so we don't expose the feed publicly
// to anonymous traffic). Cohort wins are a community feature for paying +
// free members, randos shouldn't be able to scrape it.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient } from "../_shared/auth.js";

function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  // We allow both GET (canonical for read endpoints) and POST (some clients
  // / fetch wrappers default to POST when sending the x-client-token header).
  if (req.method !== "GET" && req.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const url = new URL(req.url);
  const qsCoachId = url.searchParams.get("coach_id");
  const qsTier = url.searchParams.get("tier");
  const qsLimit = url.searchParams.get("limit");

  // Bounded limit, 50 is the contract, never let the caller pull more.
  let limit = 50;
  if (qsLimit) {
    const n = parseInt(qsLimit, 10);
    if (isFinite(n) && n >= 1 && n <= 50) limit = n;
  }

  // We build a single query with an inner-join on clients. The PostgREST
  // syntax for joins is "clients(...)". We select the fields the SPA needs
  // for rendering, preferred name + tier + assigned coach handle.
  //
  // The clients(*) join is implicit-inner-on-not-null because clients is
  // referenced via cohort_wins.client_id (NOT NULL FK). We also pull the
  // assigned coach handle via coach_id (which on cohort_wins may be the
  // coach attribution, or fall back to the client's current coach).
  let query = supabase
    .from("cohort_wins")
    .select(`
      id,
      title,
      detail,
      win_kind,
      posted_at,
      achievement_id,
      coach_id,
      client:clients!inner (
        id,
        preferred_name,
        name,
        tier,
        coach_id,
        coach:coaches ( handle )
      )
    `)
    .eq("archived", false)
    .order("posted_at", { ascending: false })
    .limit(limit);

  // Optional coach filter, wins are tagged with the coach at post time.
  if (qsCoachId && isUuid(qsCoachId)) {
    query = query.eq("coach_id", qsCoachId);
  }

  // Optional tier filter, applied on the joined clients row. Postgrest
  // exposes the join as the embedded resource name so we use the dotted
  // selector. Only allow the two known tier values.
  if (qsTier === "group" || qsTier === "one_on_one" || qsTier === "free") {
    query = query.eq("client.tier", qsTier);
  }

  const { data, error } = await query;
  if (error) {
    console.error("cohort_wins_list_failed", error.message);
    return json({ error: "read_failed", detail: error.message }, 500);
  }

  // Flatten the joined shape into the contract the SPA expects. Embedded
  // resources can be returned as an array or single object depending on the
  // FK cardinality; we defensively handle both.
  const wins = (data ?? []).map((row: any) => {
    const client = Array.isArray(row.client) ? row.client[0] : row.client;
    const coach = client ? (Array.isArray(client.coach) ? client.coach[0] : client.coach) : null;
    return {
      id: row.id,
      title: row.title,
      detail: row.detail,
      win_kind: row.win_kind,
      posted_at: row.posted_at,
      achievement_id: row.achievement_id ?? null,
      preferred_name: client?.preferred_name ?? client?.name ?? "Athlete",
      tier: client?.tier ?? null,
      coach_handle: coach?.handle ?? null,
    };
  });

  return json({ wins, count: wins.length, limit }, 200);
});
