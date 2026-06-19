// Edge function: notification-prefs
//
// Read + update the caller's notification preferences. Works for BOTH a client
// (X-Client-Token) and a coach (X-Coach-Passcode), keyed into notification_prefs
// by (owner_type, owner_id).
//
// GET  -> { prefs: { push_enabled, email_enabled, muted_categories } }
// POST { push_enabled, email_enabled, muted_categories } -> { ok, prefs }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient, coachByPasscodeHash, coachFromRequest } from "../_shared/auth.js";

const DEFAULTS = { push_enabled: true, email_enabled: true, muted_categories: [] as string[] };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Identify the caller. A coach passcode wins if present, otherwise a client
  // token. This is the same dual-auth pattern push-subscribe uses.
  let ownerType: "client" | "coach";
  let ownerId: string;
  if (req.headers.get("x-coach-passcode")) {
    // Jacob/Nuno authenticate via ENV passcodes (resolved by coachFromRequest);
    // DB-passcode coaches via coachByPasscodeHash. The old code only checked the
    // hash path, so both real coaches' notification prefs silently 401'd and
    // never saved. P1 fix.
    const coach = (await coachFromRequest(supabase, req)) || (await coachByPasscodeHash(supabase, req));
    if (!coach) return json({ error: "unauthorized" }, 401);
    ownerType = "coach";
    ownerId = coach.id;
  } else {
    const auth = await requireClient(req);
    if (!auth.ok) return auth.response;
    ownerType = "client";
    ownerId = auth.clientId;
  }

  if (req.method === "GET") {
    const { data } = await supabase
      .from("notification_prefs")
      .select("push_enabled, email_enabled, muted_categories")
      .eq("owner_type", ownerType)
      .eq("owner_id", ownerId)
      .maybeSingle();
    return json({ prefs: data ?? DEFAULTS }, 200);
  }

  if (req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const row = {
      owner_type: ownerType,
      owner_id: ownerId,
      push_enabled: body.push_enabled !== false,
      email_enabled: body.email_enabled !== false,
      muted_categories: Array.isArray(body.muted_categories)
        ? body.muted_categories.filter((x: unknown) => typeof x === "string").slice(0, 32)
        : [],
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase
      .from("notification_prefs")
      .upsert(row, { onConflict: "owner_type,owner_id" });
    if (error) { console.error("notification_prefs_save_failed", error.message); return json({ error: "save_failed" }, 500); }
    return json({ ok: true, prefs: { push_enabled: row.push_enabled, email_enabled: row.email_enabled, muted_categories: row.muted_categories } }, 200);
  }

  return json({ error: "method_not_allowed" }, 405);
});
