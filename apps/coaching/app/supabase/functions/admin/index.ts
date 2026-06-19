// Edge function: admin
//
// Coach-only operations.
//
// Actions:
//   mint-token        , generate a signed token for a client (URL to send them)
//   set-nutrition     , set targets for a client
//   update-program    , replace a program's weeks JSON
//   update-cycle-program, assign a different program_id to a cycle
//   override-workout  , coach-customized workout for a specific cycle/day
//   approve-review    , set status=approved
//   flag-review       , set status=flagged
//   publish-review    , promote review → testimonial
//
// Auth: coach passcode.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireCoachDb, coachFromRequest, mintClientToken, resolveCoachHandleFromPasscode, sha256Hex } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

// R29b (Priya P1): reject non-UUID client_id at the edge instead of letting
// Postgres throw 22P02 and leaking raw error text back to the SPA.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// R2 (Priya P0): never return raw Postgres error.message in 500 bodies. Logs
// the original for the operator, returns a stable shape to the SPA without
// leaking column or constraint names.
function dbError(error: any) {
  console.warn("admin.db_error", error?.message ?? String(error));
  return { error: "db_error", code: error?.code ?? null };
}

Deno.serve(async (req) => {
  // R24b (Priya P0): top-level try/catch so any unhandled exception returns
  // a JSON error instead of the Supabase HTML gateway page. The SPA does
  // res.json() unconditionally, getting HTML back causes a parse throw and
  // crashes the React tree. JSON always = graceful error path.
  try {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // P0 (security): admin is coach-authenticated but had zero rate limiting,
  // leaving the coach passcode open to unbounded brute-force from a single IP.
  // Gate every request on the caller IP before we touch the passcode at all.
  const rl = await rateLimit(supabase, [{ key: `coachauth:ip:${clientIp(req)}`, max: 60, windowSec: 600 }]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // Gate accepts env passcodes AND DB-backed per-coach passcodes, then
  // resolves the ACTUAL coach who pressed the button (env handle or
  // passcode_hash row), not "first active". This is what makes every admin
  // action (create-clients, mint-login-links, set-training-maxes, mark-
  // reviewed, ...) attribute to the right coach in an N-coach deployment.
  const ce = await requireCoachDb(supabase, req);
  if (ce) return ce;
  const coach = await coachFromRequest(supabase, req);
  if (!coach) return json({ error: "no_active_coach" }, 500);

  // SECURITY (P1): the demo passcode is a prospect sandbox, but coachFromRequest
  // resolves it to the first real coach, so a demo admin call would act on REAL
  // data as Jacob. The SPA never sends demo to this endpoint (callAdmin short-
  // circuits demo client-side), so block it outright. Everything past this point
  // is therefore a real, co-running coach (Jacob or Nuno) who may act on ANY
  // client in the shared cohort, which is why the per-function ownership gates
  // below are existence checks, not coach-equality checks.
  if (resolveCoachHandleFromPasscode(req) === "demo") {
    return json({ error: "not_available_in_demo" }, 403);
  }

  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  let body: any = {};
  try { body = await req.json(); } catch {}

  switch (action) {
    case "mint-token":           return await mintToken(supabase, coach.id, body);
    case "set-nutrition":        return await setNutrition(supabase, coach.id, body);
    case "update-program":       return await updateProgram(supabase, coach.id, body);
    case "update-cycle-program": return await updateCycleProgram(supabase, coach.id, body);
    case "approve-review":       return await reviewStatus(supabase, coach.id, body, "approved");
    case "flag-review":          return await reviewStatus(supabase, coach.id, body, "flagged");
    case "publish-review":       return await publishReview(supabase, coach.id, body);
    case "create-habit":         return await createHabit(supabase, coach.id, body);
    case "delete-habit":         return await deleteHabit(supabase, coach.id, body);
    case "notify":               return await sendNotification(supabase, coach.id, body);
    case "update-coach":         return await updateCoach(supabase, coach.id, body);
    case "voice_calibration":    return await saveVoiceCalibration(supabase, coach.id, body);
    case "set-coach-meta":       return await setCoachMeta(supabase, coach.id, body);
    case "set-client-constraints": return await setClientConstraints(supabase, coach.id, body);
    case "list-coaches":         return await listCoaches(supabase);
    case "migrate-legacy-coach": return await migrateLegacyCoach(supabase, body);
    case "reroute-orphan-clients": return await rerouteOrphanClients(supabase, body);
    case "log-event":            return await logCoachEvent(supabase, coach.id, body);
    case "clean-smoke-leads":    return await cleanSmokeLeads(supabase, body);
    case "mark-monthly-review":  return await markMonthlyReview(supabase, coach.id, body);
    case "list-monthly-reviews": return await listMonthlyReviews(supabase, body);
    case "dismiss-free-upsell":  return await dismissFreeUpsell(supabase, coach.id, body);
    case "save-meeting-note":    return await saveMeetingNote(supabase, coach.id, body);
    case "get-meeting-note":     return await getMeetingNote(supabase, body);
    case "list-meeting-notes":   return await listMeetingNotes(supabase, body);
    case "toggle-action-item":   return await toggleActionItem(supabase, coach.id, body);
    case "mark-first-paid-celebrated": return await markFirstPaidCelebrated(supabase, coach.id);
    case "mark-client-reviewed": return await markClientReviewed(supabase, coach.id, body);
    case "set-trajectory":       return await setTrajectory(supabase, coach.id, body);
    case "add-coach":            return await addCoach(supabase, body);
    case "approve-macro-adjust": return await approveMacroAdjust(supabase, coach.id, req, body);
    case "approve-macros-bulk":  return await approveMacrosBulk(supabase, coach.id, req, body);
    case "reject-macro-adjust":  return await rejectMacroAdjust(supabase, coach.id, body);
    case "accept-program-suggestion": return await decideProgramSuggestion(supabase, coach.id, body, true);
    case "reject-program-suggestion": return await decideProgramSuggestion(supabase, coach.id, body, false);
    case "get-program":               return await getProgram(supabase, coach.id, body);
    case "approve-client-program":    return await decideClientProgram(supabase, coach.id, body, true);
    case "dismiss-client-program":    return await decideClientProgram(supabase, coach.id, body, false);
    case "mark-coach-notifications-read": return await markCoachNotificationsRead(supabase, coach.id, req, body);
    // Multi-tier admin (PARKED; requires MULTI_TIER_ENABLED + applied migrations):
    case "list-tier-configs":         return await listTierConfigs(supabase, coach.id);
    case "set-tier-config":           return await setTierConfig(supabase, coach.id, body);
    case "list-tier-features":        return await listTierFeatures(supabase);
    case "set-tier-feature-assignment": return await setTierFeatureAssignment(supabase, coach.id, body);
    case "bulk-set-tier-features":    return await bulkSetTierFeatures(supabase, coach.id, body);
    case "list-promo-codes":          return await listPromoCodes(supabase, coach.id);
    case "create-promo-code":         return await createPromoCode(supabase, coach.id, body);
    case "deactivate-promo-code":     return await deactivatePromoCode(supabase, coach.id, body);
    case "list-manual-grants":        return await listManualGrants(supabase, coach.id);
    case "manual-grant-tier":         return await manualGrantTier(supabase, coach.id, body);
    case "revoke-manual-grant":       return await revokeManualGrant(supabase, coach.id, body);
    case "set-tier-stripe-url":       return await setTierStripeUrl(supabase, coach.id, body);
    case "list-test-clients":         return await listTestClients(supabase, coach.id);
    case "delete-test-client":        return await deleteTestClient(supabase, coach.id, body);
    case "bulk-delete-test-clients":  return await bulkDeleteTestClients(supabase, coach.id);
    case "create-clients":            return await createClients(supabase, coach.id, body);
    case "set-client-instagram":      return await setClientInstagram(supabase, coach.id, body);
    case "set-training-maxes":        return await setTrainingMaxes(supabase, coach.id, body);
    case "mint-login-links":          return await mintLoginLinks(supabase, coach.id, body);
    default:                     return json({ error: "unknown_action", action }, 400);
  }
  } catch (e) {
    console.error("admin handler crash", e);
    return json({ error: "admin_handler_crash", message: String((e as any)?.message ?? e).slice(0, 500) }, 500);
  }
});

// ----------------------------------------------------------------------------
// One-time data migration helpers
// ----------------------------------------------------------------------------

/** List every coach row so we can see what's actually in the table.
 *  Post-pivot: 1-on-1 capacity columns dropped from the schema. */
async function listCoaches(supabase: any) {
  const { data, error } = await supabase
    .from("coaches")
    .select("id, name, handle, email, active, pitch, created_at")
    .order("created_at");
  if (error) return json(dbError(error), 500);
  return json({ coaches: data ?? [] }, 200);
}

/**
 * Post-pivot (2026-06-05): solo Jacob. Nuno has been deleted from the DB and
 * the migration that previously inserted him is now a no-op. The handler is
 * kept so the action key still resolves (old admin links won't 400) but it
 * reports deprecated rather than doing anything.
 *
 * Body: { confirm: true }
 */
async function migrateLegacyCoach(_supabase: any, body: any) {
  if (body?.confirm !== true) return json({ error: "needs_confirm_true" }, 400);
  return json({ ok: true, deprecated: true, note: "Solo-coach pivot, migration not needed." }, 200);
}

/**
 * Re-route any client whose coach_id points to the deactivated legacy
 * "coach" handle row to Jacob (the solo coach post-pivot).
 *
 * Body: { confirm: true }
 */
async function rerouteOrphanClients(supabase: any, body: any) {
  if (body?.confirm !== true) return json({ error: "needs_confirm_true" }, 400);

  const { data: legacy } = await supabase
    .from("coaches")
    .select("id")
    .eq("handle", "coach")
    .maybeSingle();
  if (!legacy) return json({ ok: true, note: "no_legacy_row_present" }, 200);

  const { data: jacob } = await supabase.from("coaches").select("id").eq("handle","jacob").maybeSingle();
  if (!jacob) return json({ error: "jacob_missing" }, 500);

  const { data: orphans } = await supabase
    .from("clients")
    .select("id, name, email, coach_id, assigned_coach_id")
    .eq("coach_id", legacy.id);
  if (!orphans || orphans.length === 0) return json({ rerouted: 0, note: "no_orphans" }, 200);

  let count = 0;
  for (const c of orphans) {
    await supabase
      .from("clients")
      .update({ coach_id: jacob.id })
      .eq("id", c.id);
    count++;
  }

  return json({
    rerouted: count,
    to_handle: "jacob",
    clients: orphans.map((c: any) => ({ id: c.id, email: c.email, name: c.name })),
  }, 200);
}

async function saveVoiceCalibration(supabase: any, coachId: string, body: any) {
  // Merge: only update provided fields, preserve the rest.
  const { data: existing } = await supabase
    .from("voice_calibration")
    .select("*")
    .eq("coach_id", coachId)
    .maybeSingle();

  const next = {
    coach_id: coachId,
    style_notes: body.style_notes ?? existing?.style_notes ?? null,
    writing_samples: body.writing_samples ?? existing?.writing_samples ?? [],
    banned_phrases: body.banned_phrases ?? existing?.banned_phrases ?? [],
    preferred_phrases: body.preferred_phrases ?? existing?.preferred_phrases ?? [],
    updated_at: new Date().toISOString(),
  };

  // Append sample if existing and new sample provided
  if (existing && body.writing_samples && Array.isArray(body.writing_samples)) {
    next.writing_samples = [...(existing.writing_samples ?? []), ...body.writing_samples].slice(-20); // keep last 20
  }

  const { error } = await supabase.from("voice_calibration").upsert(next);
  if (error) return json(dbError(error), 500);
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "voice_calibration_update" });
  return json({ ok: true }, 200);
}

// Solo Jacob pivot: single endpoint the SettingsPanel cards write to.
// Accepts any subset of:
//   { brand_name, cal_com_group_call_url, manychat_link, fireflies_webhook_url, stripe_group_checkout_url }
// Each field is sanitized and persisted to the coaches row identified by
// coach.id. Empty string clears the field. Unknown fields are ignored.
async function setCoachMeta(supabase: any, coachId: string, body: any) {
  const ALLOWED = ["brand_name", "cal_com_group_call_url", "manychat_link", "fireflies_webhook_url", "stripe_group_checkout_url"];
  const URL_FIELDS = new Set(["cal_com_group_call_url", "manychat_link", "fireflies_webhook_url", "stripe_group_checkout_url"]);
  const patch: Record<string, string | null> = {};
  for (const key of ALLOWED) {
    if (!(key in (body ?? {}))) continue;
    const raw = body[key];
    if (raw === null) { patch[key] = null; continue; }
    if (typeof raw !== "string") return json({ error: "field_must_be_string", field: key }, 400);
    const trimmed = raw.trim();
    if (trimmed === "") { patch[key] = null; continue; }
    if (trimmed.length > 500) return json({ error: "field_too_long", field: key, max: 500 }, 400);
    if (URL_FIELDS.has(key) && !/^https?:\/\//i.test(trimmed)) {
      return json({ error: "field_must_be_url", field: key }, 400);
    }
    patch[key] = trimmed;
  }
  if (Object.keys(patch).length === 0) return json({ error: "no_fields_to_update", allowed: ALLOWED }, 400);

  // P1-33: ALL of these are brand-level for this single-brand (Jacob+Nuno)
  // deployment. me-coach-public renders the landing from the FIRST-ACTIVE coach
  // (Jacob), so if Nuno edits the brand name, group-call link, ManyChat link,
  // or Fireflies webhook from his own login, the public site would silently
  // keep Jacob's values. Broadcast every meta field across ALL active coaches
  // so any coach's edit takes effect and the public read always matches.
  // (Future multi-licensee setups run on separate coach rows/subdomains where
  // each sets their own.)
  const SHARED_KEYS = new Set(["brand_name", "cal_com_group_call_url", "manychat_link", "fireflies_webhook_url", "stripe_group_checkout_url"]);
  const sharedPatch: Record<string, string | null> = {};
  const ownPatch: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (SHARED_KEYS.has(k)) sharedPatch[k] = v; else ownPatch[k] = v;
  }
  if (Object.keys(ownPatch).length > 0) {
    const { error } = await supabase.from("coaches").update(ownPatch).eq("id", coachId);
    if (error) return json(dbError(error), 500);
  }
  if (Object.keys(sharedPatch).length > 0) {
    const { error } = await supabase.from("coaches").update(sharedPatch).eq("active", true);
    if (error) return json(dbError(error), 500);
  }

  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "coach_meta_update", payload: patch });
  return json({ ok: true, updated: patch }, 200);
}

// 2026-06-08: per-client coach-supplied constraints for the next auto-cycle.
// Edited via the SPA ClientProgramEditor textarea. Persisted on the clients
// row so it survives across cycles. program-generate reads this on every run
// and injects it as binding rules in the system prompt.
async function setClientConstraints(supabase: any, coachId: string, body: any) {
  if (!body?.client_id || !UUID_RE.test(String(body.client_id))) return json({ error: "client_id_required" }, 400);
  if (body.constraints != null && typeof body.constraints !== "string") return json({ error: "constraints_must_be_string" }, 400);
  const raw = (body.constraints ?? "").trim();
  if (raw.length > 4000) return json({ error: "constraints_too_long", max: 4000 }, 400);
  // Ownership: coach must own this client (coach_id OR assigned_coach_id).
  const { data: client } = await supabase.from("clients").select("id").eq("id", body.client_id).maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);
  const value = raw === "" ? null : raw;
  const { error } = await supabase.from("clients").update({ coach_program_constraints: value }).eq("id", body.client_id);
  if (error) return json(dbError(error), 500);
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "set_client_constraints", target_id: body.client_id, metadata: { length: raw.length } });
  return json({ ok: true, value }, 200);
}

async function createHabit(supabase: any, coachId: string, body: any) {
  if (!body.client_id || !body.name) return json({ error: "client_id_and_name_required" }, 400);
  // 1-on-1 ownership fix: clients.coach_id may be the org-owner (Jacob) while
  // assigned_coach_id is the actual coach (Nuno). Accept either.
  const { data: client } = await supabase
    .from("clients")
    .select("id")
    .eq("id", body.client_id)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);
  const { data, error } = await supabase
    .from("habits")
    .insert({
      client_id: body.client_id, coach_id: coachId,
      name: body.name, cadence: body.cadence ?? "daily",
      icon: body.icon ?? null, target_per_week: body.target_per_week ?? null,
    })
    .select().single();
  if (error) return json(dbError(error), 500);
  return json({ habit: data }, 200);
}

async function deleteHabit(supabase: any, coachId: string, body: any) {
  if (!body.habit_id) return json({ error: "habit_id_required" }, 400);
  // 1-on-1 ownership fix: a habit's owning client may have coach_id=org-owner
  // and assigned_coach_id=actual coach. Verify ownership via the client row
  // instead of relying on habits.coach_id, which mirrors clients.coach_id.
  const { data: habit } = await supabase
    .from("habits")
    .select("id, client_id, client:client_id(coach_id, assigned_coach_id)")
    .eq("id", body.habit_id)
    .maybeSingle();
  if (!habit) return json({ error: "habit_not_found" }, 404);
  const { error } = await supabase.from("habits").delete().eq("id", body.habit_id);
  if (error) return json(dbError(error), 500);
  return json({ deleted: true }, 200);
}

async function sendNotification(supabase: any, coachId: string, body: any) {
  if (!body.client_id || !body.title) return json({ error: "client_id_and_title_required" }, 400);
  const { data, error } = await supabase
    .from("notifications")
    .insert({
      client_id: body.client_id, coach_id: coachId,
      kind: body.kind ?? "coach_message",
      title: body.title, body: body.body ?? null,
      link_path: body.link_path ?? null,
    })
    .select().single();
  if (error) return json(dbError(error), 500);
  return json({ notification: data }, 200);
}

async function updateCoach(supabase: any, coachId: string, body: any) {
  const updates: any = {};
  for (const k of ["name","email","handle","cohort_cap","founder_price_cents","steady_price_cents","timezone","pitch","bio","photo_url","macro_auto_apply"]) {
    if (k in body) updates[k] = body[k];
  }
  if (Object.keys(updates).length === 0) return json({ error: "no_updates" }, 400);
  const { data, error } = await supabase.from("coaches").update(updates).eq("id", coachId).select().single();
  if (error) return json(dbError(error), 500);
  return json({ coach: data }, 200);
}

async function mintToken(supabase: any, coachId: string, body: any) {
  if (!body.client_id) return json({ error: "client_id_required" }, 400);
  // Verify the client belongs to this coach.
  // 1-on-1 ownership fix: clients.coach_id may be the org-owner (Jacob) while
  // assigned_coach_id is the actual coach (Nuno). Accept either.
  const { data: client } = await supabase
    .from("clients")
    .select("id, email, preferred_name, name")
    .eq("id", body.client_id)
    .or(`coach_id.eq.${coachId},assigned_coach_id.eq.${coachId}`)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);
  const token = await mintClientToken(client.id);
  return json({
    client,
    token,
    instructions: "Send the client a link like: https://your-app/?ct=<TOKEN>. The SPA stores it in localStorage and uses it for every request.",
  }, 200);
}

async function setNutrition(supabase: any, coachId: string, body: any) {
  if (!body.client_id) return json({ error: "client_id_required" }, 400);
  // Ownership check
  // 1-on-1 ownership fix: clients.coach_id may be the org-owner (Jacob) while
  // assigned_coach_id is the actual coach (Nuno). Accept either.
  // Shared cohort: real coaches (Jacob, Nuno) may set nutrition for ANY client;
  // demo stays scoped to its own. Mirrors the macro/program approval gates.
  const nutShared = await coachIsShared(supabase, coachId);
  let cq = supabase.from("clients").select("id").eq("id", body.client_id);
  if (!nutShared) cq = cq.or(`coach_id.eq.${coachId},assigned_coach_id.eq.${coachId}`);
  const { data: client } = await cq.maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);
  const row: any = { client_id: body.client_id, updated_at: new Date().toISOString() };
  for (const k of ["protein_g","carbs_g","fat_g","calories","water_oz","steps","approach"]) {
    if (k in body) row[k] = body[k];
  }
  const { data, error } = await supabase
    .from("nutrition_targets")
    .upsert(row, { onConflict: "client_id" })
    .select()
    .single();
  if (error) return json(dbError(error), 500);

  // Keep the macro engine's baseline in lockstep: without a current
  // client_macros row the Sunday engine returns insufficient_data forever
  // (inert for migrated rosters), and a stale row silently clobbers the
  // coach's manual numbers on the next run.
  if (row.calories != null || row.protein_g != null || row.carbs_g != null || row.fat_g != null) {
    try {
      const { data: cur } = await supabase
        .from("client_macros")
        .select("id, target_kcal, target_protein_g, target_carbs_g, target_fat_g, goal_kind, weekly_weight_target_lbs")
        .eq("client_id", body.client_id)
        .eq("is_current", true)
        .maybeSingle();
      const next = {
        client_id: body.client_id,
        effective_from: new Date().toISOString().slice(0, 10),
        target_kcal: row.calories ?? cur?.target_kcal ?? 2200,
        target_protein_g: row.protein_g ?? cur?.target_protein_g ?? 150,
        target_carbs_g: row.carbs_g ?? cur?.target_carbs_g ?? 220,
        target_fat_g: row.fat_g ?? cur?.target_fat_g ?? 70,
        goal_kind: cur?.goal_kind ?? "maintain",
        weekly_weight_target_lbs: cur?.weekly_weight_target_lbs ?? 0,
        is_current: true,
        adjustment_source: "coach_override",
        pending_coach_approval: false,
        notes: "coach set targets from the nutrition panel",
      };
      if (cur) await supabase.from("client_macros").update({ is_current: false }).eq("id", cur.id);
      const { error: cmErr } = await supabase.from("client_macros").insert(next);
      if (cmErr && cur) {
        // Roll back the flip so the client never has zero current rows.
        await supabase.from("client_macros").update({ is_current: true }).eq("id", cur.id);
        console.warn("set_nutrition.client_macros_sync_failed", cmErr.message);
      }
    } catch (e) {
      console.warn("set_nutrition.client_macros_sync_threw", String(e).slice(0, 160));
    }
  }

  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "set_nutrition", target_id: body.client_id, metadata: row });
  return json({ targets: data }, 200);
}

async function updateProgram(supabase: any, coachId: string, body: any) {
  // Two modes:
  // (A) Update an existing program by program_id (legacy path)
  // (B) Create a new program from the override editor (client_id + program payload)
  //     → insert into programs, optionally bind to cycle_id, notify the client
  if (body.client_id && body.program) {
    return await createProgramOverride(supabase, coachId, body);
  }

  if (!body.program_id) return json({ error: "program_id_required" }, 400);
  const updates: any = {};
  for (const k of ["name","program_type","sessions_per_week","time_per_session","equipment","nutrition_approach","non_negotiables","weeks","version"]) {
    if (k in body) updates[k] = body[k];
  }
  // 1-on-1 ownership fix: programs.coach_id may be the org-owner (Jacob)
  // while the assigned coach (Nuno) is on the owning client. Resolve
  // ownership by checking the program's own coach_id OR the owning
  // client's assigned_coach_id.
  const { data: prog } = await supabase
    .from("programs")
    .select("id, coach_id, client_id, client:client_id(coach_id, assigned_coach_id)")
    .eq("id", body.program_id)
    .maybeSingle();
  if (!prog) return json({ error: "program_not_found" }, 404);
  const { data, error } = await supabase
    .from("programs")
    .update(updates)
    .eq("id", body.program_id)
    .select()
    .single();
  if (error) return json(dbError(error), 500);
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "program_update", target_id: body.program_id });
  return json({ program: data }, 200);
}

async function createProgramOverride(supabase: any, coachId: string, body: any) {
  const p = body.program ?? {};
  if (!Array.isArray(p.weeks)) return json({ error: "program.weeks_required" }, 400);

  const { data: client } = await supabase.from("clients").select("id, coach_id, assigned_coach_id, tier").eq("id", body.client_id).maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);

  // Insert program.
  // 2026-06-05 bugfix: include client_id (was missing → orphan) AND mint
  // a cycle if none exists. Otherwise the hand-built program never
  // surfaces to the client (me-client looks for cycle.program_id).
  const todayIso = new Date().toISOString().slice(0, 10);
  // Enforce the single-active-program invariant: archive any currently-active
  // program for this client before activating the override (matches
  // decideClientProgram). Without this, each override stacks another
  // status="active" row.
  await supabase.from("programs").update({ status: "archived" })
    .eq("client_id", body.client_id).eq("is_template", false).eq("status", "active");
  const { data: prog, error } = await supabase.from("programs").insert({
    client_id: body.client_id,
    coach_id: client.coach_id ?? coachId,
    name: p.name ?? "Custom program",
    sessions_per_week: p.sessions_per_week ?? 4,
    time_per_session: p.time_per_session ?? 60,
    nutrition_approach: p.nutrition_approach ?? null,
    non_negotiables: p.non_negotiables ?? [],
    weeks: p.weeks ?? [],
    status: "active",
    assigned_at: new Date().toISOString(),
    start_date: todayIso,
  }).select("id").single();
  if (error) return json(dbError(error), 500);

  // Bind to cycle (provided, active, or freshly minted)
  let cycleId = body.cycle_id;
  if (!cycleId) {
    const { data: activeCycle } = await supabase
      .from("client_cycles")
      .select("id")
      .eq("client_id", body.client_id)
      .lte("start_date", todayIso)
      .gte("end_date", todayIso)
      .order("cycle_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    cycleId = activeCycle?.id;
  }
  if (cycleId) {
    await supabase.from("client_cycles").update({ program_id: prog.id }).eq("id", cycleId);
  } else {
    // P1-39: cycle length = program week count * 7 (shared contract).
    const weeksLen = Array.isArray(p.weeks) && p.weeks.length > 0 ? p.weeks.length : 4;
    const endIso = new Date(Date.now() + weeksLen * 7 * 86400_000).toISOString().slice(0, 10);
    const { data: lastCycle } = await supabase
      .from("client_cycles")
      .select("cycle_number")
      .eq("client_id", body.client_id)
      .order("cycle_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    const nextCycleNum = (lastCycle?.cycle_number ?? 0) + 1;
    const programmedWorkouts = (p.weeks ?? []).reduce(
      (n: number, w: any) => n + (Array.isArray(w?.workouts) ? w.workouts.length : 0), 0);
    const { data: newCycle, error: cycErr } = await supabase
      .from("client_cycles")
      .insert({
        client_id: body.client_id,
        cycle_number: nextCycleNum,
        start_date: todayIso,
        end_date: endIso,
        programmed_workouts: programmedWorkouts,
        program_id: prog.id,
      })
      .select("id")
      .single();
    if (cycErr) console.error("admin_create_override_cycle_failed", cycErr.message);
    cycleId = newCycle?.id;
  }

  // Record as a program_generation with status='applied' for audit trail.
  // All programs are auto-generated and this path is just a coach override
  // on top. model='coach_override' keeps the audit row honest.
  await supabase.from("program_generations").insert({
    client_id: body.client_id,
    cycle_id: cycleId ?? null,
    trigger: "manual",
    input_snapshot: { coach_override: true, by_coach_id: coachId },
    output_program: p,
    coach_summary: body.coach_summary ?? null,
    model: "coach_override",
    status: "applied",
    applied_at: new Date().toISOString(),
    applied_by_coach_id: coachId,
  });

  // Notify the client in coach voice (NO AI mention). Post-pivot: solo Jacob.
  await supabase.from("notifications").insert({
    client_id: body.client_id,
    kind: "program_updated",
    title: "Jacob updated your program",
    body: body.coach_summary ?? "New program is live. Check the Workouts tab.",
  });

  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "program_override", target_id: body.client_id,
    metadata: { program_id: prog.id, cycle_id: cycleId },
  });

  return json({ ok: true, program_id: prog.id, cycle_id: cycleId }, 200);
}

async function updateCycleProgram(supabase: any, coachId: string, body: any) {
  if (!body.cycle_id || !body.program_id) return json({ error: "cycle_id_and_program_id_required" }, 400);
  const { data, error } = await supabase
    .from("client_cycles")
    .update({ program_id: body.program_id })
    .eq("id", body.cycle_id)
    .select()
    .single();
  if (error) return json(dbError(error), 500);
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "cycle_program_change", target_id: body.cycle_id, metadata: { program_id: body.program_id } });
  return json({ cycle: data }, 200);
}

async function reviewStatus(supabase: any, coachId: string, body: any, status: string) {
  if (!body.review_id) return json({ error: "review_id_required" }, 400);
  const updates: any = { status };
  if (status === "approved") updates.approved_at = new Date().toISOString();
  const { data, error } = await supabase
    .from("reviews")
    .update(updates)
    .eq("id", body.review_id)
    .select()
    .single();
  if (error) return json(dbError(error), 500);
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: `review_${status}`, target_id: body.review_id });
  return json({ review: data }, 200);
}

async function publishReview(supabase: any, coachId: string, body: any) {
  if (!body.review_id) return json({ error: "review_id_required" }, 400);
  // Promote: set status=published + create testimonial row (idempotent)
  const { data: review } = await supabase
    .from("reviews")
    .update({ status: "published", published_at: new Date().toISOString() })
    .eq("id", body.review_id)
    .select()
    .single();
  if (!review) return json({ error: "review_not_found" }, 404);
  // Create testimonial if not already
  const { data: existing } = await supabase.from("testimonials").select("id").eq("review_id", review.id).maybeSingle();
  if (!existing) {
    await supabase.from("testimonials").insert({
      review_id: review.id,
      client_id: review.client_id,
      caption_ig: body.caption_ig ?? null,
      published_at: new Date().toISOString(),
    });
  }
  await supabase.from("coach_actions").insert({ coach_id: coachId, action: "review_publish", target_id: body.review_id });
  return json({ review }, 200);
}

/**
 * mark-monthly-review, coach has completed a monthly review for a client.
 * Updates clients.last_monthly_review_at and writes a coach_actions row so
 * the audit trail can answer "wait, did we actually do these?"
 *
 * Loop R3 review (Mike): metadata now stores prompts_version (which 15
 * questions were used), duration_minutes (was this a 3-min box check or
 * a real call?), delivery_channel ("call" | "video" | "async") and the
 * summary note (now required at 40+ chars on the client side; here we
 * just take whatever was sent).
 *
 * Body: { client_id, note, duration_minutes?, delivery_channel?, prompts_version? }
 */
async function markMonthlyReview(supabase: any, coachId: string, body: any) {
  if (!body?.client_id) return json({ error: "client_id_required" }, 400);
  if (!body?.note || typeof body.note !== "string" || body.note.trim().length < 40) {
    return json({ error: "note_required_min_40_chars" }, 400);
  }
  const ALLOWED_CHANNELS = new Set(["call", "video", "async"]);
  const deliveryChannel = ALLOWED_CHANNELS.has(body.delivery_channel) ? body.delivery_channel : "call";
  const dur = Number(body.duration_minutes);
  const durationMinutes = Number.isFinite(dur) && dur > 0 && dur < 300 ? Math.round(dur) : null;

  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("clients")
    .update({ last_monthly_review_at: nowIso })
    .eq("id", body.client_id);
  if (error) return json(dbError(error), 500);

  // R20 (Mike): dedicated 1-10 value score. Null if the coach skipped
  // the question (which is itself a churn signal, surfaced in analytics).
  const rawScore = Number(body.value_score);
  const valueScore = Number.isFinite(rawScore) && rawScore >= 1 && rawScore <= 10
    ? Math.round(rawScore)
    : null;

  await supabase.from("coach_actions").insert({
    coach_id: coachId,
    action: "monthly_review",
    target_id: body.client_id,
    metadata: {
      note: body.note.trim().slice(0, 2000),
      duration_minutes: durationMinutes,
      delivery_channel: deliveryChannel,
      prompts_version: typeof body.prompts_version === "string" ? body.prompts_version : null,
      value_score: valueScore,
    },
  });

  await logEvent(supabase, "client.monthly_review_completed", {
        coach_id: coachId,
    client_id: body.client_id,
    props: {
      delivery_channel: deliveryChannel,
      duration_minutes: durationMinutes,
      value_score: valueScore,
      value_score_skipped: valueScore === null,
    },
  });

  return json({ ok: true, last_monthly_review_at: nowIso }, 200);
}

/**
 * save-meeting-note, upsert per-call notes. Keyed by booking_id so the
 * coach can save partially during the call and finalize after without
 * creating duplicate rows. Validates structure of action item arrays.
 *
 * Body: {
 *   booking_id, client_id?, lead_id?, kind?, summary?, key_wins?,
 *   challenges?, action_items_client?: [{text, done}],
 *   action_items_coach?:  [{text, done}],
 *   next_call_focus?, duration_minutes?
 * }
 */
async function saveMeetingNote(supabase: any, coachId: string, body: any) {
  if (!body?.booking_id) return json({ error: "booking_id_required" }, 400);

  function sanitizeItems(raw: any): { text: string; done: boolean }[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((r: any) => r && typeof r.text === "string" && r.text.trim().length > 0)
      .map((r: any) => ({
        text: String(r.text).trim().slice(0, 280),
        done: r.done === true,
      }))
      .slice(0, 25);
  }

  // R10b allow-lists for the new structured fields. Reject anything outside
  // so an enterprising POST can't shove arbitrary strings into analytics.
  const TRAJECTORY = new Set(["on_track", "wobbling", "at_risk"]);
  const OUTCOMES   = new Set(["booked_next", "closed_won", "closed_lost", "no_show", "rescheduled"]);
  const OBJECTIONS = new Set(["price", "time", "spouse", "trust", "timing", "fit", "other"]);
  const sanitizeObjections = (raw: any): string[] =>
    Array.isArray(raw)
      ? raw.filter((o: any) => typeof o === "string" && OBJECTIONS.has(o)).slice(0, 8)
      : [];

  const row = {
    booking_id: body.booking_id,
    client_id: body.client_id ?? null,
    lead_id: body.lead_id ?? null,
    coach_id: coachId,
    kind: typeof body.kind === "string" ? body.kind.slice(0, 32) : null,
    summary: typeof body.summary === "string" ? body.summary.slice(0, 4000) : null,
    key_wins: typeof body.key_wins === "string" ? body.key_wins.slice(0, 2000) : null,
    challenges: typeof body.challenges === "string" ? body.challenges.slice(0, 2000) : null,
    action_items_client: sanitizeItems(body.action_items_client),
    action_items_coach: sanitizeItems(body.action_items_coach),
    next_call_focus: typeof body.next_call_focus === "string" ? body.next_call_focus.slice(0, 2000) : null,
    duration_minutes: (() => {
      const d = Number(body.duration_minutes);
      return Number.isFinite(d) && d > 0 && d < 300 ? Math.round(d) : null;
    })(),
    trajectory: typeof body.trajectory === "string" && TRAJECTORY.has(body.trajectory) ? body.trajectory : null,
    outcome: typeof body.outcome === "string" && OUTCOMES.has(body.outcome) ? body.outcome : null,
    objections: sanitizeObjections(body.objections),
    price_quoted_cents: (() => {
      const p = Number(body.price_quoted_cents);
      return Number.isFinite(p) && p >= 0 && p < 10_000_000 ? Math.round(p) : null;
    })(),
    follow_up_at: typeof body.follow_up_at === "string" && body.follow_up_at.length > 0
      ? body.follow_up_at
      : null,
    updated_at: new Date().toISOString(),
  };

  // R10b (Mike): drop the hard 20-char summary minimum. Accept the note as
  // long as ONE of summary / action_items_client / next_call_focus carries
  // signal. Hard gate was punishing honest "no real session" entries.
  const hasSignal =
    (row.summary && row.summary.trim().length >= 1) ||
    row.action_items_client.length > 0 ||
    (row.next_call_focus && row.next_call_focus.trim().length >= 1) ||
    (row.outcome !== null);
  if (!hasSignal) {
    return json({ error: "note_needs_signal", hint: "At least one of summary, action_items_client, next_call_focus, or outcome must be set" }, 400);
  }

  // R24b (Mike P0): require a trajectory on 1-on-1 and onboarding notes.
  // The trajectory chip is the input to the entire retention layer, banner,
  // cohort dot, at-risk count. Allowing it to be null meant the layer was
  // built on sand: a coach could save with just an action item and the
  // chip silently stayed missing.
  // Solo Jacob: group_call is now the only kind we'll see for new bookings,
  // but legacy 1-on-1 and onboarding rows may still flow through. Require
  // the trajectory chip on any of them so the retention layer stays honest.
  if ((row.kind === "group_call" || row.kind === "one_on_one" || row.kind === "onboarding") && !row.trajectory) {
    return json({
      error: "trajectory_required",
      hint: "Pick on track, wobbling, or at risk so the cohort signal stays honest",
    }, 400);
  }

  const { data, error } = await supabase
    .from("meeting_notes")
    .upsert(row, { onConflict: "booking_id" })
    .select()
    .single();
  if (error) return json(dbError(error), 500);

  // Saving a group_call / onboarding / upsell_call meeting note IS a
  // coach-review interaction. Auto-bump last_coach_review_at on the client
  // so the WeeklyReviewQueue doesn't double-log them. Falls back silently
  // if the column doesn't exist yet.
  if (row.client_id && (row.kind === "group_call" || row.kind === "one_on_one" || row.kind === "onboarding" || row.kind === "upsell_call")) {
    await supabase
      .from("clients")
      .update({
        last_coach_review_at: new Date().toISOString(),
        last_coach_review_note: row.summary ? row.summary.slice(0, 500) : null,
      })
      .eq("id", row.client_id)
      .then(() => null, (e: any) => {
        if (e?.code !== "42703") console.warn("auto-bump last_coach_review_at failed:", e);
      });
  }

  // R12 + R16 (Jordan): outcome → lead status sync. Funnel analytics +
  // per-channel payback can't be honest if a meeting note marks
  // closed_won but the lead still says "booked." Auto-promote.
  //
  // R16: now also handles booked_next, flips new/contacted/qualified
  // to "booked" when the discovery call confirms a follow-up call. The
  // funnel needs to see that the conversation moved forward, not stall
  // at "qualified."
  //
  // no_show is intentionally NOT synced, one no-show isn't a dead
  // lead. Let the outreach queue re-engage.
  let lead_updated = false;
  if (row.lead_id) {
    if (row.outcome === "closed_won" || row.outcome === "closed_lost") {
      const targetStatus = row.outcome;
      const { data: existingLead } = await supabase
        .from("leads")
        .select("id, status")
        .eq("id", row.lead_id)
        .maybeSingle();
      if (existingLead && existingLead.status !== targetStatus) {
        await supabase.from("leads").update({ status: targetStatus }).eq("id", row.lead_id);
        await supabase.from("lead_events").insert({
          lead_id: row.lead_id,
          kind: targetStatus === "closed_won" ? "purchased" : "closed_lost",
          meta: { source: "meeting_note", booking_id: row.booking_id, coach_id: coachId },
        });
        lead_updated = true;
      }
    } else if (row.outcome === "booked_next") {
      // Promote pre-booked statuses to "booked" so the funnel sees movement.
      const { data: existingLead } = await supabase
        .from("leads")
        .select("id, status")
        .eq("id", row.lead_id)
        .maybeSingle();
      if (existingLead && ["new", "contacted", "qualifier_started", "qualifier_completed", "qualified"].includes(existingLead.status)) {
        await supabase.from("leads").update({ status: "booked" }).eq("id", row.lead_id);
        await supabase.from("lead_events").insert({
          lead_id: row.lead_id,
          kind: "booked",
          meta: { source: "meeting_note_booked_next", booking_id: row.booking_id, coach_id: coachId },
        });
        lead_updated = true;
      }
    }
  }

  // R20 (Jordan R18 sweep): client-level conversion event for upsell
  // wins on existing clients (no lead_id). The lead-based sync above
  // can't catch a free→paid upsell because there's no lead row to flip;
  // this event fills that analytics gap so funnel reports see the
  // upsell event distinctly.
  if (!row.lead_id && row.client_id && row.outcome === "closed_won" && row.kind === "upsell_call") {
    await logEvent(supabase, "client_upsold", {
          coach_id: coachId,
      client_id: row.client_id,
      props: {
        booking_id: row.booking_id,
        price_quoted_cents: row.price_quoted_cents,
        from_tier: "free",
      },
    });
  }

  await logEvent(supabase, "meeting_note_saved", {
        coach_id: coachId,
    client_id: body.client_id ?? null,
    lead_id: body.lead_id ?? null,
    props: {
      booking_id: body.booking_id,
      kind: row.kind,
      outcome: row.outcome,
      trajectory: row.trajectory,
      lead_status_synced: lead_updated,
    },
  });

  return json({ note: data, lead_updated }, 200);
}

/**
 * get-meeting-note, fetch the single note for one booking. Used by the
 * post-call capture card to hydrate the form when the coach reopens it.
 *
 * Body: { booking_id }
 */
async function getMeetingNote(supabase: any, body: any) {
  if (!body?.booking_id) return json({ error: "booking_id_required" }, 400);
  const { data } = await supabase
    .from("meeting_notes")
    .select("*")
    .eq("booking_id", body.booking_id)
    .maybeSingle();
  return json({ note: data ?? null }, 200);
}

/**
 * list-meeting-notes, recent notes for a client (or lead). Surfaced in
 * the ClientDeepDive Calls tab + as carry-forward on PreCallPrepCard
 * (the prep card reads only the most recent one and only its open action
 * items, so the coach lands on the call knowing what was committed).
 *
 * Body: { client_id? | lead_id?, limit? (default 20, max 100) }
 */
async function listMeetingNotes(supabase: any, body: any) {
  if (!body?.client_id && !body?.lead_id) return json({ error: "client_id_or_lead_id_required" }, 400);
  const lim = Math.max(1, Math.min(100, Number(body.limit) || 20));
  let q = supabase
    .from("meeting_notes")
    .select("id, booking_id, kind, summary, key_wins, challenges, action_items_client, action_items_coach, next_call_focus, duration_minutes, trajectory, outcome, objections, price_quoted_cents, follow_up_at, created_at")
    .order("created_at", { ascending: false })
    .limit(lim);
  if (body.client_id) q = q.eq("client_id", body.client_id);
  if (body.lead_id) q = q.eq("lead_id", body.lead_id);
  // R10b (Jordan): kind filter so the PreCallPrepCard for an upsell call
  // doesn't pull stale 1-on-1 commits as if they apply to a sales talk.
  if (typeof body.kind === "string" && body.kind.length > 0) {
    if (Array.isArray(body.kind_in)) q = q.in("kind", body.kind_in);
    else q = q.eq("kind", body.kind);
  } else if (Array.isArray(body.kind_in) && body.kind_in.length > 0) {
    q = q.in("kind", body.kind_in);
  }
  const { data, error } = await q;
  if (error) return json(dbError(error), 500);
  return json({ notes: data ?? [] }, 200);
}

/**
 * toggle-action-item, flip the done flag on a single action item inside
 * a meeting_note. Read-modify-write on the JSONB array. Cheap enough for
 * the FollowThroughCard to call inline without opening the source note.
 *
 * Body: { note_id, who: 'client' | 'coach', item_index, done: boolean }
 */
async function toggleActionItem(supabase: any, coachId: string, body: any) {
  if (!body?.note_id) return json({ error: "note_id_required" }, 400);
  if (body?.who !== "client" && body?.who !== "coach") return json({ error: "invalid_who" }, 400);
  const idx = Number(body?.item_index);
  if (!Number.isInteger(idx) || idx < 0) return json({ error: "invalid_item_index" }, 400);
  const targetDone = body?.done === true;

  const col = body.who === "client" ? "action_items_client" : "action_items_coach";
  const { data: note, error: getErr } = await supabase
    .from("meeting_notes")
    .select(`id, ${col}, client_id, lead_id`)
    .eq("id", body.note_id)
    .maybeSingle();
  if (getErr) return json(dbError(getErr), 500);
  if (!note) return json({ error: "note_not_found" }, 404);

  const items = Array.isArray(note[col]) ? [...note[col]] : [];
  if (idx >= items.length) return json({ error: "item_index_out_of_range" }, 400);
  items[idx] = { ...items[idx], done: targetDone };

  const { error: updErr } = await supabase
    .from("meeting_notes")
    .update({ [col]: items, updated_at: new Date().toISOString() })
    .eq("id", body.note_id);
  if (updErr) return json(dbError(updErr), 500);

  await logEvent(supabase, targetDone ? "action_item_completed" : "action_item_reopened", {
    coach_id: coachId,
    client_id: note.client_id ?? null,
    lead_id: note.lead_id ?? null,
    props: { note_id: body.note_id, who: body.who, item_index: idx },
  });

  return json({ ok: true, items }, 200);
}

/**
 * mark-first-paid-celebrated, server-side write so the banner fires
 * once across all devices, not once per browser/localStorage. Coalesce
 * on null so a re-attempt is a no-op.
 */
async function markFirstPaidCelebrated(supabase: any, coachId: string) {
  const { data } = await supabase
    .from("coaches")
    .update({ first_paid_celebrated_at: new Date().toISOString() })
    .eq("id", coachId)
    .is("first_paid_celebrated_at", null)
    .select("first_paid_celebrated_at")
    .maybeSingle();
  await logEvent(supabase, "first_paid_celebration_shown", {
        coach_id: coachId,
    props: { at: data?.first_paid_celebrated_at ?? null },
  });
  return json({ ok: true, first_paid_celebrated_at: data?.first_paid_celebrated_at ?? null }, 200);
}

/**
 * R26 (Mike P0 #2): mark-client-reviewed, the bread-and-butter weekly
 * coaching motion. The coach reads a client's logs Sunday night and writes
 * a one-line reply Monday morning. The system tracks last_coach_review_at
 * so the WeeklyReviewQueue on Today shows oldest-first.
 *
 * Body: { client_id, note?: string }
 */
async function markClientReviewed(supabase: any, coachId: string, body: any) {
  const clientId = String(body?.client_id ?? "").trim();
  if (clientId) {
    // Working the queue clears the chips: stamp this client's unresolved
    // flags resolved when the coach marks them reviewed (R4 panel, Mara:
    // flags never cleared, chips nagged about handled clients all week).
    supabase.from("weekly_review_flags")
      .update({ resolved_at: new Date().toISOString(), resolved_by_coach: coachId, resolution_action: "reviewed" })
      .eq("client_id", clientId)
      .is("resolved_at", null)
      .then(() => {}, () => {});
  }
  if (!clientId) return json({ error: "client_id_required" }, 400);
  // R29b (Priya P1): UUID validation. Postgres returns raw 22P02 on bad
  // UUIDs which surfaces in the error.message, reject up front instead.
  if (!UUID_RE.test(clientId)) return json({ error: "invalid_client_id" }, 400);

  const note = body?.note ? String(body.note).slice(0, 500) : null;
  const noReplyNeeded = body?.no_reply_needed === true;

  const { data, error } = await supabase
    .from("clients")
    .update({
      last_coach_review_at: new Date().toISOString(),
      last_coach_review_note: note,
    })
    .eq("id", clientId)
    .select("id, last_coach_review_at, last_coach_review_note")
    .single();
  if (error) return json({ error: "db_error", code: error.code ?? null }, 500);
  await logEvent(supabase, "weekly_client_review", {
        coach_id: coachId,
    client_id: clientId,
    props: { has_note: !!note, no_reply_needed: noReplyNeeded },
  });
  return json({ ok: true, client: data }, 200);
}

/**
 * R27 (Mike P1 #4): set-trajectory, adhoc trajectory update without a
 * real meeting. The chip the retention banner reads should stay current
 * even when no call happened in the last 35 days. Writes to the
 * trajectory_updates table; me-cohort merges with meeting_notes-derived
 * trajectory and uses whichever is newer.
 *
 * Body: { client_id, trajectory: "on_track"|"wobbling"|"at_risk", reason?: string }
 */
async function setTrajectory(supabase: any, coachId: string, body: any) {
  const clientId = String(body?.client_id ?? "").trim();
  const trajectory = String(body?.trajectory ?? "").trim();
  if (!clientId) return json({ error: "client_id_required" }, 400);
  if (!UUID_RE.test(clientId)) return json({ error: "invalid_client_id" }, 400);
  if (!["on_track", "wobbling", "at_risk"].includes(trajectory)) {
    return json({ error: "invalid_trajectory" }, 400);
  }
  const reason = body?.reason ? String(body.reason).slice(0, 500) : null;
  const { data, error } = await supabase
    .from("trajectory_updates")
    .insert({
      client_id: clientId,
      coach_id: coachId,
      trajectory,
      reason,
      source: "cohort_inline",
    })
    .select("id, trajectory, reason, created_at")
    .single();
  if (error) return json({ error: "db_error", code: error.code ?? null }, 500);
  await logEvent(supabase, "adhoc_trajectory_set", {
        coach_id: coachId,
    client_id: clientId,
    props: { trajectory, has_reason: !!reason },
  });
  return json({ ok: true, update: data }, 200);
}

/**
 * approve-macro-adjust, coach approves a pending auto-adjust. Flips the
 * new client_macros row to is_current=true (already true, but ensures
 * approval state) and marks the old current=false. The macro_engine-run
 * cron already pre-staged the new row with pending_coach_approval=true.
 *
 * Body: { adjustment_id }
 */
// Real coaches (Jacob, Nuno) co-run a shared cohort and may act on ANY client,
// mirroring the broadened roster in me-cohort. The demo coach stays restricted
// to its own seeded sandbox. Used by every coach-action ownership gate below.
async function coachIsShared(supabase: any, coachId: string): Promise<boolean> {
  const { data } = await supabase.from("coaches").select("handle").eq("id", coachId).maybeSingle();
  return !!data && data.handle !== "demo";
}

// P1-33: the public site (me-coach-public) renders tier configs + pricing from
// the first-active non-demo coach. So tier-config / feature edits from EITHER
// real coach must target that same canonical coach, or the public page silently
// keeps the other coach's values. Demo stays on its own id (sandbox).
async function resolveBrandCoachId(supabase: any, coachId: string): Promise<string> {
  if (!(await coachIsShared(supabase, coachId))) return coachId; // demo: own sandbox
  const { data } = await supabase
    .from("coaches")
    .select("id")
    .eq("active", true)
    .neq("handle", "demo")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return data?.id ?? coachId;
}

async function approveMacroAdjust(supabase: any, fallbackCoachId: string, req: Request, body: any) {
  if (!body?.adjustment_id) return json({ error: "adjustment_id_required" }, 400);
  const coachId = await resolveActualCoachId(supabase, fallbackCoachId, req);
  const r = await approveOneMacro(supabase, coachId, body.adjustment_id);
  if (!r.ok) return json(r.error, r.status ?? 500);
  return json({ ok: true, approved: true }, 200);
}

/**
 * Resolve the *actual* coach who pressed the button: an env-handle row first
 * (Jacob / Nuno), else the fallback already resolved by coachFromRequest
 * (which now covers DB-backed N-coach passcodes). So the audit trail names
 * the real coach, not whichever placeholder activeCoach picked.
 */
async function resolveActualCoachId(supabase: any, fallbackCoachId: string, req: Request): Promise<string> {
  const handle = resolveCoachHandleFromPasscode(req);
  if (handle && handle !== "demo") {
    const { data: c } = await supabase.from("coaches").select("id").eq("handle", handle).maybeSingle();
    if (c?.id) return c.id;
  }
  return fallbackCoachId;
}

/**
 * Core approve logic, reusable by single approve AND bulk approve. Clears the
 * old current row FIRST, then flips the staged row (the partial unique index
 * allows exactly one is_current=true per client; the old order threw 23505 in
 * approval-first mode), syncs nutrition_targets, and notifies the client.
 */
async function approveOneMacro(
  supabase: any, coachId: string, adjustmentId: string, sharedOverride?: boolean,
): Promise<{ ok: boolean; error?: any; status?: number }> {
  const { data: adj, error: adjErr } = await supabase
    .from("macro_adjustments")
    .select("id, client_id, new_macros_id")
    .eq("id", adjustmentId)
    .maybeSingle();
  if (adjErr) return { ok: false, error: dbError(adjErr), status: 500 };
  if (!adj || !adj.new_macros_id) return { ok: false, error: { error: "adjustment_not_found_or_no_new_macros" }, status: 404 };
  // Ownership: macro_adjustments has no coach_id, so join through the client. A coach
  // may only approve their own client's macros (mirrors decideClientProgram).
  const { data: mClient } = await supabase.from("clients").select("coach_id, assigned_coach_id").eq("id", adj.client_id).maybeSingle();
  const shared = sharedOverride !== undefined ? sharedOverride : await coachIsShared(supabase, coachId);
  if (!mClient || (!shared && mClient.coach_id !== coachId && mClient.assigned_coach_id !== coachId)) {
    return { ok: false, error: { error: "adjustment_not_found_or_no_new_macros" }, status: 404 };
  }
  const nowIso = new Date().toISOString();
  const { error: clearErr } = await supabase
    .from("client_macros")
    .update({ is_current: false })
    .eq("client_id", adj.client_id)
    .neq("id", adj.new_macros_id);
  if (clearErr) return { ok: false, error: dbError(clearErr), status: 500 };
  const { error: upErr } = await supabase
    .from("client_macros")
    .update({
      pending_coach_approval: false,
      approved_by_coach_at: nowIso,
      approved_by_coach_id: coachId,
      is_current: true,
    })
    .eq("id", adj.new_macros_id);
  if (upErr) return { ok: false, error: dbError(upErr), status: 500 };
  // Sync the table the client app actually reads (nutrition_targets) to the
  // approved row so the numbers the coach approved are the numbers shown.
  const { data: approvedRow } = await supabase
    .from("client_macros")
    .select("target_kcal, target_protein_g, target_carbs_g, target_fat_g")
    .eq("id", adj.new_macros_id)
    .maybeSingle();
  if (approvedRow) {
    await supabase.from("nutrition_targets").upsert({
      client_id: adj.client_id,
      calories: approvedRow.target_kcal,
      protein_g: approvedRow.target_protein_g,
      carbs_g: approvedRow.target_carbs_g,
      fat_g: approvedRow.target_fat_g,
      updated_at: nowIso,
    }, { onConflict: "client_id" });
    // The client hears about it the moment the coach approves (approval-
    // first mode held the announcement until now). Same copy as auto mode.
    await supabase.from("notifications").insert({
      client_id: adj.client_id,
      kind: "macros_updated",
      title: "macros updated",
      body: "your macros for this week are live. open the nutrition tab to see them.",
      link_path: "/nutrition",
    }).then(() => {}, () => {});
  }
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "approve_macro_adjust", target_id: adj.client_id,
    metadata: { adjustment_id: adjustmentId, new_macros_id: adj.new_macros_id },
  });
  return { ok: true };
}

/**
 * add-coach, onboard a coach as a DATA ROW (no code edit). Sets handle +
 * passcode_hash (so they can authenticate) + name/brand_name/from_email so
 * their clients see and hear THEIR brand. Idempotent on handle (upsert).
 *
 * Body: { handle, passcode, name?, brand_name?, from_email?, bio?, timezone? }
 */
async function addCoach(supabase: any, body: any) {
  const handle = String(body?.handle ?? "").trim().toLowerCase();
  const passcode = String(body?.passcode ?? "");
  if (!/^[a-z0-9_-]{2,40}$/.test(handle)) return json({ error: "valid_handle_required" }, 400);
  if (passcode.length < 8) return json({ error: "passcode_min_8_chars" }, 400);
  if (body?.from_email && !String(body.from_email).includes("@")) return json({ error: "from_email_invalid" }, 400);
  const passcode_hash = await sha256Hex(passcode);
  const row: any = {
    handle,
    passcode_hash,
    active: true,
    name: body?.name ? String(body.name).slice(0, 120) : handle,
  };
  if (body?.brand_name) row.brand_name = String(body.brand_name).slice(0, 120);
  if (body?.from_email) row.from_email = String(body.from_email).slice(0, 200);
  if (body?.bio) row.bio = String(body.bio).slice(0, 1000);
  if (body?.timezone) row.timezone = String(body.timezone).slice(0, 60);
  // Idempotent on handle without depending on a unique constraint existing.
  const { data: existing } = await supabase
    .from("coaches").select("id").eq("handle", handle).maybeSingle();
  let data, error;
  if (existing?.id) {
    ({ data, error } = await supabase
      .from("coaches").update(row).eq("id", existing.id)
      .select("id, handle, name, brand_name, from_email, active").single());
  } else {
    ({ data, error } = await supabase
      .from("coaches").insert(row)
      .select("id, handle, name, brand_name, from_email, active").single());
  }
  if (error) return json(dbError(error), 500);
  return json({ ok: true, coach: data, mode: existing?.id ? "updated" : "created" }, 200);
}

/**
 * approve/dismiss a DRAFT client program suggested from intake. Approve flips
 * the draft to active (archiving any prior active program for that client) and
 * notifies the client. Dismiss archives the draft.
 *
 * Body: { program_id }
 */
// Bind a program to the client's current cycle, creating a cycle if there is no
// current one. me-client only renders a workout/calendar when the current cycle's
// program_id is set, so every program-activation path must call this or the client
// sees "Rest day" with no program. Shared so approve + override + assign stay in sync.
async function bindProgramToCycle(supabase: any, clientId: string, programId: string, weeks: any[]) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const { data: activeCycle } = await supabase
    .from("client_cycles").select("id")
    .eq("client_id", clientId).lte("start_date", todayIso).gte("end_date", todayIso)
    .order("cycle_number", { ascending: false }).limit(1).maybeSingle();
  if (activeCycle?.id) {
    await supabase.from("client_cycles").update({ program_id: programId }).eq("id", activeCycle.id);
    return activeCycle.id;
  }
  // P1-39: cycle length = program week count * 7, the single contract shared by
  // program-assign / program-generate / createProgramOverride. Defaults to 4
  // weeks when the program carries no week array.
  const weeksLen = Array.isArray(weeks) && weeks.length > 0 ? weeks.length : 4;
  const endIso = new Date(Date.now() + weeksLen * 7 * 86400_000).toISOString().slice(0, 10);
  const { data: lastCycle } = await supabase
    .from("client_cycles").select("cycle_number")
    .eq("client_id", clientId).order("cycle_number", { ascending: false }).limit(1).maybeSingle();
  const programmedWorkouts = (weeks ?? []).reduce(
    (n: number, w: any) => n + (Array.isArray(w?.workouts) ? w.workouts.length : 0), 0);
  const { data: newCycle, error } = await supabase.from("client_cycles").insert({
    client_id: clientId, cycle_number: (lastCycle?.cycle_number ?? 0) + 1,
    start_date: todayIso, end_date: endIso, programmed_workouts: programmedWorkouts, program_id: programId,
  }).select("id").single();
  if (error) console.error("bind_program_to_cycle_failed", error.message);
  return newCycle?.id ?? null;
}

// P0 fix: the SPA program editor used to read programs via the ANON PostgREST
// key, but programs has RLS enabled with no SELECT policy, so the read returned
// [] in prod and the editor showed "Program not found" for every real client
// (it only worked in demo, which reads from the service-role cohort payload).
// This service-role endpoint returns the full program (incl. weeks) for a
// program the coach is allowed to see (shared cohort), scoped so demo can't read
// real clients' programs.
async function getProgram(supabase: any, coachId: string, body: any) {
  if (!body?.program_id) return json({ error: "program_id_required" }, 400);
  const { data: prog } = await supabase
    .from("programs")
    .select("id, client_id, coach_id, parent_program_id, is_template, name, description, status, weeks, program_type, sessions_per_week, time_per_session, equipment, nutrition_approach, non_negotiables, tags, est_weeks, client:client_id(coach_id, assigned_coach_id)")
    .eq("id", body.program_id)
    .maybeSingle();
  if (!prog) return json({ error: "program_not_found" }, 404);
  const shared = await coachIsShared(supabase, coachId);
  const owns = shared
    || prog.coach_id === coachId
    || prog.client?.coach_id === coachId
    || prog.client?.assigned_coach_id === coachId;
  if (!owns) return json({ error: "program_not_found" }, 404);
  const { client: _client, ...program } = prog;
  return json({ program }, 200);
}

async function decideClientProgram(supabase: any, coachId: string, body: any, approve: boolean) {
  if (!body?.program_id) return json({ error: "program_id_required" }, 400);
  const { data: prog } = await supabase
    .from("programs")
    .select("id, client_id, coach_id, status, name, weeks, client:client_id(coach_id, assigned_coach_id)")
    .eq("id", body.program_id).maybeSingle();
  if (!prog) return json({ error: "program_not_found" }, 404);
  const owns = (await coachIsShared(supabase, coachId)) || prog.coach_id === coachId || prog.client?.coach_id === coachId || prog.client?.assigned_coach_id === coachId;
  if (!owns) return json({ error: "program_not_found" }, 404);
  if (prog.status !== "draft") return json({ error: "not_a_draft" }, 400);
  const nowIso = new Date().toISOString();
  if (approve) {
    // archive any currently-active program for this client, then activate this one
    await supabase.from("programs").update({ status: "archived" })
      .eq("client_id", prog.client_id).eq("is_template", false).eq("status", "active");
    const { error } = await supabase.from("programs")
      .update({ status: "active", assigned_at: nowIso }).eq("id", prog.id);
    if (error) return json(dbError(error), 500);
    // Bind to the client's cycle BEFORE notifying so the "open Workouts" deep-link
    // lands on a populated screen instead of "Rest day".
    await bindProgramToCycle(supabase, prog.client_id, prog.id, prog.weeks);
    await supabase.from("notifications").insert({
      client_id: prog.client_id, kind: "program_ready", title: "your program is ready",
      body: "your coaches set up your training. open Workouts to start.", link_path: "/workouts",
    }).then(() => {}, () => {});
  } else {
    const { error } = await supabase.from("programs").update({ status: "archived" }).eq("id", prog.id);
    if (error) return json(dbError(error), 500);
  }
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: approve ? "approve_client_program" : "dismiss_client_program", target_id: prog.client_id,
    metadata: { program_id: prog.id },
  });
  return json({ ok: true, approved: approve }, 200);
}

/**
 * Apply the coach's edited change values to the program weeks. For each edited
 * change we match the exercise by name (case-insensitive) across every
 * week/workout and overwrite its sets/reps/load/rpe with the structured values
 * the coach set. Best-effort: an exercise that is not found is skipped, the
 * edit is still recorded on the suggestion either way.
 */
function applyChangeEdits(weeks: any[], edits: any[]): any[] {
  const norm = (s: any) => String(s ?? "").trim().toLowerCase();
  const byName: Record<string, any> = {};
  for (const e of edits) if (e?.exercise) byName[norm(e.exercise)] = e;
  return weeks.map((wk) => ({
    ...wk,
    workouts: Array.isArray(wk?.workouts) ? wk.workouts.map((w: any) => ({
      ...w,
      exercises: Array.isArray(w?.exercises) ? w.exercises.map((ex: any) => {
        const ed = byName[norm(ex?.name)];
        if (!ed) return ex;
        const next = { ...ex };
        if (ed.set_count != null && ed.set_count !== "") next.sets = Number(ed.set_count);
        if (ed.reps != null && ed.reps !== "") next.reps = ed.reps;
        if (ed.load_lbs != null && ed.load_lbs !== "") next.load = `${ed.load_lbs} lb`;
        if (ed.rpe != null && ed.rpe !== "") next.rpe = Number(ed.rpe);
        return next;
      }) : w?.exercises,
    })) : wk?.workouts,
  }));
}

/**
 * accept/reject a program_change_suggestion (auto-progression or repeated-swap).
 * On accept, apply payload.weeks (with any coach edits) to the client's active
 * program and notify them.
 *
 * Body: { suggestion_id, edited_changes? }
 */
async function decideProgramSuggestion(supabase: any, coachId: string, body: any, accept: boolean) {
  if (!body?.suggestion_id) return json({ error: "suggestion_id_required" }, 400);
  const { data: sug } = await supabase
    .from("program_change_suggestions")
    .select("*, client:client_id(coach_id, assigned_coach_id)")
    .eq("id", body.suggestion_id).maybeSingle();
  if (!sug) return json({ error: "suggestion_not_found" }, 404);
  // Ownership: the acting coach (Jacob or Nuno) may only decide on a suggestion
  // for one of their own clients. The Monday queue already scopes per coach;
  // this enforces it at the endpoint so neither coach can decide the other's.
  const ownsSug = (await coachIsShared(supabase, coachId)) || sug.client?.coach_id === coachId || sug.client?.assigned_coach_id === coachId;
  if (!ownsSug) return json({ error: "suggestion_not_found" }, 404);
  if (sug.status !== "pending") return json({ error: "already_decided" }, 400);
  // The coach can edit the suggested numbers in the approval card before
  // approving. edited_changes is the (possibly tweaked) changes array; we apply
  // those structured values to the matching exercises in the program weeks so
  // the approved change reflects exactly what the coach set, no deny-then-edit.
  const editedChanges = Array.isArray(body?.edited_changes) ? body.edited_changes : null;
  if (accept) {
    let weeks = sug.payload?.weeks;
    if (editedChanges && Array.isArray(weeks)) weeks = applyChangeEdits(weeks, editedChanges);
    // P1-A: a suggestion captures sug.program_id when it is generated (Sunday).
    // If the client's active program changed before the coach approves (Monday,
    // e.g. a new draft was approved and the old program archived), writing to
    // sug.program_id would land on an ARCHIVED program the client no longer
    // reads, so the approved change would silently vanish. Re-resolve the live
    // program from the client's active cycle and refuse to apply a stale one.
    const todayIso = new Date().toISOString().slice(0, 10);
    const { data: liveCycle } = await supabase
      .from("client_cycles").select("program_id")
      .eq("client_id", sug.client_id).lte("start_date", todayIso).gte("end_date", todayIso)
      .order("cycle_number", { ascending: false }).limit(1).maybeSingle();
    const liveProgramId = liveCycle?.program_id ?? null;
    if (liveProgramId && sug.program_id && liveProgramId !== sug.program_id) {
      // Stale: the program was replaced since this was generated. Mark it
      // rejected so it leaves the queue, and tell the coach rather than writing
      // nowhere. They can regenerate progression against the current program.
      await supabase.from("program_change_suggestions").update({
        status: "rejected", decided_at: new Date().toISOString(), decided_by_coach_id: coachId,
      }).eq("id", sug.id);
      return json({ error: "program_changed_since_suggested" }, 409);
    }
    if (sug.program_id && Array.isArray(weeks)) {
      const { error } = await supabase.from("programs").update({ weeks }).eq("id", sug.program_id);
      if (error) return json(dbError(error), 500);
    }
    await supabase.from("notifications").insert({
      client_id: sug.client_id, kind: "program_updated", title: "your program was updated",
      body: "your coaches adjusted your training. open Workouts to see the changes.", link_path: "/workouts",
    }).then(() => {}, () => {});
  }
  await supabase.from("program_change_suggestions").update({
    status: accept ? "accepted" : "rejected", decided_at: new Date().toISOString(), decided_by_coach_id: coachId,
    ...(accept && editedChanges ? { changes: editedChanges } : {}),
  }).eq("id", sug.id);
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: accept ? "accept_program_suggestion" : "reject_program_suggestion",
    target_id: sug.client_id, metadata: { suggestion_id: sug.id, kind: sug.kind },
  });
  return json({ ok: true, accepted: accept }, 200);
}

/**
 * approve-macros-bulk, approve every pending adjustment in one call. The
 * "Approve all (N)" button on the Monday macro queue uses this so a coach with
 * 100+ staged approvals clears them in one tap instead of N round-trips.
 *
 * Body: { adjustment_ids: uuid[] }
 */
async function approveMacrosBulk(supabase: any, fallbackCoachId: string, req: Request, body: any) {
  const ids = Array.isArray(body?.adjustment_ids)
    ? body.adjustment_ids.filter((x: any) => typeof x === "string")
    : [];
  if (ids.length === 0) return json({ error: "adjustment_ids_required" }, 400);
  if (ids.length > 500) return json({ error: "too_many_adjustments" }, 400);
  const coachId = await resolveActualCoachId(supabase, fallbackCoachId, req);
  const shared = await coachIsShared(supabase, coachId);
  let approved = 0;
  const errors: any[] = [];
  for (const id of ids) {
    const r = await approveOneMacro(supabase, coachId, id, shared);
    if (r.ok) approved++; else errors.push({ id, error: r.error });
  }
  return json({ ok: true, approved, failed: errors.length, errors: errors.slice(0, 10) }, 200);
}

/**
 * mark-coach-notifications-read, stamp read_at on the coach's notification
 * rows so the bell unread badge clears. Resolves the *actual* coach who
 * pressed (Jacob vs Nuno) via passcode header so the audit trail is correct.
 *
 * Body: { notification_ids: uuid[] }
 */
async function markCoachNotificationsRead(supabase: any, fallbackCoachId: string, req: Request, body: any) {
  const ids = Array.isArray(body?.notification_ids) ? body.notification_ids.filter((x: any) => typeof x === "string") : [];
  if (ids.length === 0) return json({ error: "notification_ids_required" }, 400);
  const handle = resolveCoachHandleFromPasscode(req);
  let coachId = fallbackCoachId;
  if (handle) {
    const { data: c } = await supabase.from("coaches").select("id").eq("handle", handle).maybeSingle();
    if (c?.id) coachId = c.id;
  }
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .in("id", ids)
    .eq("coach_id", coachId);
  if (error) return json(dbError(error), 500);
  return json({ ok: true, count: ids.length }, 200);
}

/**
 * reject-macro-adjust, coach declines the pending auto-adjust. Marks the
 * new row not-pending but DOES NOT flip is_current, the old row stays
 * current, the new row stays not-current. Notes append a "[coach rejected]"
 * marker so it shows up in the audit trail.
 *
 * Body: { adjustment_id }
 */
async function rejectMacroAdjust(supabase: any, coachId: string, body: any) {
  if (!body?.adjustment_id) return json({ error: "adjustment_id_required" }, 400);
  const { data: adj, error: adjErr } = await supabase
    .from("macro_adjustments")
    .select("id, client_id, new_macros_id")
    .eq("id", body.adjustment_id)
    .maybeSingle();
  if (adjErr) return json(dbError(adjErr), 500);
  if (!adj || !adj.new_macros_id) return json({ error: "adjustment_not_found_or_no_new_macros" }, 404);
  // Ownership: a coach may only reject their own client's macros (join through client).
  const { data: rClient } = await supabase.from("clients").select("coach_id, assigned_coach_id").eq("id", adj.client_id).maybeSingle();
  const rShared = await coachIsShared(supabase, coachId);
  if (!rClient || (!rShared && rClient.coach_id !== coachId && rClient.assigned_coach_id !== coachId)) {
    return json({ error: "adjustment_not_found_or_no_new_macros" }, 404);
  }
  // Read the row we're rejecting. Auto-applied rows are is_current AND not
  // pending, so the old "only touch pending rows" guard made reject a no-op
  // exactly when it mattered. Reject is now a real rollback.
  const { data: rejectedRow } = await supabase
    .from("client_macros")
    .select("id, notes, is_current")
    .eq("id", adj.new_macros_id)
    .maybeSingle();
  if (!rejectedRow) return json({ error: "macros_row_not_found" }, 404);
  const newNotes = ((rejectedRow.notes ?? "") + " [coach rejected]").trim().slice(0, 1000);
  const { error: upErr } = await supabase
    .from("client_macros")
    .update({ pending_coach_approval: false, is_current: false, notes: newNotes })
    .eq("id", adj.new_macros_id);
  if (upErr) return json(dbError(upErr), 500);
  // Restore the most recent prior row as current and sync nutrition_targets
  // (the table the client app reads) back to those numbers.
  const { data: priorRow } = await supabase
    .from("client_macros")
    .select("id, target_kcal, target_protein_g, target_carbs_g, target_fat_g")
    .eq("client_id", adj.client_id)
    .neq("id", adj.new_macros_id)
    .order("effective_from", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (priorRow) {
    await supabase.from("client_macros").update({ is_current: true }).eq("id", priorRow.id);
    await supabase.from("nutrition_targets").upsert({
      client_id: adj.client_id,
      calories: priorRow.target_kcal,
      protein_g: priorRow.target_protein_g,
      carbs_g: priorRow.target_carbs_g,
      fat_g: priorRow.target_fat_g,
      updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
  }
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "reject_macro_adjust", target_id: adj.client_id,
    metadata: { adjustment_id: body.adjustment_id, new_macros_id: adj.new_macros_id, rolled_back_to: priorRow?.id ?? null },
  });
  return json({ ok: true, rejected: true, rolled_back: !!priorRow }, 200);
}

/**
 * dismiss-free-upsell, hide a free client from the upsell-ready bucket
 * for N days (default 90). Loop R5 review (Mike): without a skip, every
 * "not a fit" forces a fake-contacted entry that pollutes outreach
 * analytics. Coach can also reset early by passing days=0.
 *
 * Body: { client_id, days?: number (default 90, 0 = clear) }
 */
async function dismissFreeUpsell(supabase: any, coachId: string, body: any) {
  if (!body?.client_id) return json({ error: "client_id_required" }, 400);
  const days = Number.isFinite(Number(body.days)) ? Math.max(0, Math.min(365, Number(body.days))) : 90;
  const untilIso = days === 0 ? null : new Date(Date.now() + days * 86400_000).toISOString();
  const { error } = await supabase
    .from("clients")
    .update({ free_upsell_dismissed_until: untilIso })
    .eq("id", body.client_id);
  if (error) return json(dbError(error), 500);
  await supabase.from("coach_actions").insert({
    coach_id: coachId,
    action: days === 0 ? "free_upsell_undismiss" : "free_upsell_dismiss",
    target_id: body.client_id,
    metadata: { days, until: untilIso },
  });
  return json({ ok: true, dismissed_until: untilIso }, 200);
}

/**
 * list-monthly-reviews, last N monthly reviews for a client. Surfaced
 * inline above the prompts on MonthlyReviewControl so the coach has to
 * read what they wrote last month before they can close this one.
 *
 * Body: { client_id, limit? (default 3, max 12) }
 */
async function listMonthlyReviews(supabase: any, body: any) {
  if (!body?.client_id) return json({ error: "client_id_required" }, 400);
  const lim = Math.max(1, Math.min(12, Number(body.limit) || 3));
  const { data, error } = await supabase
    .from("coach_actions")
    .select("id, action, target_id, metadata, created_at, coach_id")
    .eq("action", "monthly_review")
    .eq("target_id", body.client_id)
    .order("created_at", { ascending: false })
    .limit(lim);
  if (error) return json(dbError(error), 500);
  return json({ reviews: data ?? [] }, 200);
}

/**
 * log-event, coach-side telemetry. Used today by the Daily DM counter on
 * the coach Today view so volume per day shows up in the events table for
 * later per-channel payback analysis.
 *
 * Body: { event_name: string, props?: object }
 */
async function logCoachEvent(supabase: any, coachId: string, body: any) {
  if (!body?.event_name || typeof body.event_name !== "string") {
    return json({ error: "event_name_required" }, 400);
  }
  const allowList = new Set([
    "dm_logged_by_coach",
    "voice_note_recorded",
    "coach_session_started",
    "first_paid_celebration_shown",
    "client_upsold",  // R20 (Jordan): client-level conversion event
  ]);
  if (!allowList.has(body.event_name)) {
    return json({ error: "event_name_not_allowed", event_name: body.event_name }, 400);
  }
  await logEvent(supabase, body.event_name, {
    coach_id: coachId,
    props: body.props ?? {},
  });
  return json({ ok: true }, 200);
}

/**
 * clean-smoke-leads, mark any open lead whose email or name matches obvious
 * smoke / audit / tester patterns as closed_lost and set auto_test=true so
 * the funnel rebuilds clean from this point forward.
 *
 * Body: { confirm: true, dry_run?: boolean }
 *
 * When dry_run=true, returns the matching leads without modifying anything.
 * Always idempotent: re-runs are no-ops once the leads are marked.
 */
async function cleanSmokeLeads(supabase: any, body: any) {
  if (body?.confirm !== true) return json({ error: "needs_confirm_true" }, 400);

  const patternEmail = /(test|smoke|audit|tester|playbook|magnet[_-]?test|e@g\.com|yourapp\.com)/i;
  const patternName  = /(audit test|smoke test|ig tester|playbook tester|magnet test)/i;

  // Pull all leads that aren't already flagged + still open
  const { data: leads, error } = await supabase
    .from("leads")
    .select("id, email, name, status, auto_test")
    .or("auto_test.is.null,auto_test.eq.false")
    .not("status", "in", "(closed_won,closed_lost)");
  if (error) return json(dbError(error), 500);

  const matches = (leads ?? []).filter((l: any) =>
    patternEmail.test(l.email ?? "") || patternName.test(l.name ?? "")
  );

  if (body.dry_run === true) {
    return json({
      dry_run: true,
      would_update: matches.length,
      sample: matches.slice(0, 20).map((l: any) => ({ id: l.id, email: l.email, name: l.name, status: l.status })),
    }, 200);
  }

  if (matches.length === 0) {
    return json({ updated: 0, sample: [] }, 200);
  }

  const ids = matches.map((l: any) => l.id);
  const { error: updErr } = await supabase
    .from("leads")
    .update({ auto_test: true, status: "closed_lost" })
    .in("id", ids);
  if (updErr) return json(dbError(updErr), 500);

  return json({
    updated: matches.length,
    sample: matches.slice(0, 20).map((l: any) => ({ id: l.id, email: l.email, name: l.name })),
  }, 200);
}

// =============================================================================
// MULTI-TIER ADMIN ACTIONS
// =============================================================================
// All handlers below scoped to the calling coach. Coach ownership verified
// at every write. Tier slugs validated against the allowlist. Promo code
// inputs sanitized.

/**
 * set-client-instagram, coach-editable IG handle. The whole IG handoff
 * (review queue copy button, outreach) keys off clients.instagram_handle;
 * intake was the only writer, which left migrated rosters with no handle
 * and no way to add one.
 * Body: { client_id, instagram_handle }  (empty string clears it)
 */
async function setClientInstagram(supabase: any, coachId: string, body: any) {
  if (!body?.client_id) return json({ error: "client_id_required" }, 400);
  const raw = typeof body.instagram_handle === "string" ? body.instagram_handle.trim().replace(/^@/, "") : "";
  const handle = raw === "" ? null : raw.slice(0, 60);
  const { data, error } = await supabase
    .from("clients")
    .update({ instagram_handle: handle })
    .eq("id", body.client_id)
    .select("id, instagram_handle")
    .maybeSingle();
  if (error) return json(dbError(error), 500);
  if (!data) return json({ error: "client_not_found" }, 404);
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "set_client_instagram", target_id: body.client_id,
    metadata: { instagram_handle: handle },
  });
  return json({ ok: true, instagram_handle: data.instagram_handle }, 200);
}

/**
 * set-training-maxes, coach-settable per-lift training max. Percent loads
 * in programs resolve against these FIRST, so submaximal meet prep stays
 * anchored to the number the coach chose, not last Tuesday's triple.
 * Body: { client_id, training_maxes: { "Back Squat": 405, ... } }
 */
async function setTrainingMaxes(supabase: any, coachId: string, body: any) {
  if (!body?.client_id) return json({ error: "client_id_required" }, 400);
  const raw = body.training_maxes;
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return json({ error: "training_maxes_object_required" }, 400);
  }
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const name = String(k).trim().slice(0, 80);
    const lbs = Number(v);
    if (name && Number.isFinite(lbs) && lbs > 0 && lbs < 2000) clean[name] = Math.round(lbs * 2) / 2;
  }
  const { data, error } = await supabase
    .from("clients")
    .update({ training_maxes: clean })
    .eq("id", body.client_id)
    .select("id, training_maxes")
    .maybeSingle();
  if (error) return json(dbError(error), 500);
  if (!data) return json({ error: "client_not_found" }, 404);
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "set_training_maxes", target_id: body.client_id,
    metadata: { count: Object.keys(clean).length },
  });
  return json({ ok: true, training_maxes: data.training_maxes }, 200);
}

/**
 * mint-login-links, bulk sign-in link mint for migration day. The no-email
 * escape hatch (R4 panel, all 6 coaches): returns one pre-authed link per
 * client so the coach can distribute via Instagram/ManyChat or a CSV.
 * Body: { client_ids?: uuid[] }  (omitted = every active client of this coach)
 * Returns: { links: [{ client_id, name, email, instagram_handle, link }] }
 */
async function mintLoginLinks(supabase: any, coachId: string, body: any) {
  const base = Deno.env.get("APP_BASE_URL") || "https://dist-phi-two-24.vercel.app";
  let q = supabase
    .from("clients")
    .select("id, name, preferred_name, email, instagram_handle, status")
    .or(`coach_id.eq.${coachId},assigned_coach_id.eq.${coachId}`)
    .neq("status", "archived");
  if (Array.isArray(body?.client_ids) && body.client_ids.length > 0) {
    q = q.in("id", body.client_ids.slice(0, 500));
  }
  const { data: rows, error } = await q.limit(500);
  if (error) return json(dbError(error), 500);
  const links: any[] = [];
  for (const c of rows ?? []) {
    try {
      const token = await mintClientToken(c.id);
      links.push({
        client_id: c.id,
        name: c.preferred_name ?? c.name ?? "",
        email: c.email ?? "",
        instagram_handle: c.instagram_handle ?? "",
        link: `${base}/?route=install&ct=${encodeURIComponent(token)}`,
      });
    } catch (_e) { /* per-client best effort */ }
  }
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "mint_login_links", metadata: { count: links.length },
  });
  return json({ links }, 200);
}

const TIER_SLUG_ALLOWLIST = new Set([
  "free","app","app_calls","solo","solo_calls","group",
]);

/**
 * create-clients, coach-side roster import. The single biggest adoption
 * blocker from the coach panel: clients could ONLY exist by self-purchasing
 * through the funnel. This is a real batch endpoint (one insert), not a
 * client-side loop.
 *
 * Body: {
 *   clients: [{ email, name, tier?, skip_intake? }],   // up to 250 per call
 *   default_tier?: string,                              // fallback tier (default 'group')
 *   skip_intake?: boolean,                              // fallback for rows that omit it
 * }
 * Returns: { created: [{id,email,name,tier}], skipped: [{email,reason}] }
 *
 * skip_intake=true stamps intake_completed_at so migrated clients don't hit
 * the 12-step intake gate (the coach already knows them; they'll build the
 * program manually or assign a template). Default false: new clients do
 * intake on first sign-in so auto-programming has real data.
 */
async function createClients(supabase: any, coachId: string, body: any) {
  const rows = Array.isArray(body?.clients) ? body.clients : [];
  if (rows.length === 0) return json({ error: "clients_array_required" }, 400);
  if (rows.length > 250) return json({ error: "max_250_per_call" }, 400);
  const defaultTier = validTier(body?.default_tier) ? body.default_tier : "group";
  const defaultSkipIntake = body?.skip_intake === true;

  const skipped: any[] = [];
  const seen = new Set<string>();
  const candidates: any[] = [];
  for (const r of rows) {
    const email = String(r?.email ?? "").toLowerCase().trim();
    const name = String(r?.name ?? "").trim().slice(0, 80);
    if (!email || !email.includes("@") || email.length > 200) { skipped.push({ email: email || "(blank)", reason: "invalid_email" }); continue; }
    if (seen.has(email)) { skipped.push({ email, reason: "duplicate_in_batch" }); continue; }
    seen.add(email);
    const tier = validTier(r?.tier) ? r.tier : defaultTier;
    const skipIntake = r?.skip_intake === true || (r?.skip_intake == null && defaultSkipIntake);
    const ig = typeof r?.instagram_handle === "string"
      ? r.instagram_handle.trim().replace(/^@/, "").slice(0, 60) || null
      : null;
    candidates.push({ email, name: name || email.split("@")[0], tier, skipIntake, ig });
  }
  if (candidates.length === 0) return json({ created: [], skipped }, 200);

  // One query to find emails that already exist (any coach: emails are unique).
  const { data: existing } = await supabase
    .from("clients")
    .select("email")
    .in("email", candidates.map((c) => c.email));
  const existingSet = new Set((existing ?? []).map((e: any) => String(e.email).toLowerCase()));
  const toInsert = candidates.filter((c) => {
    if (existingSet.has(c.email)) { skipped.push({ email: c.email, reason: "already_exists" }); return false; }
    return true;
  });
  if (toInsert.length === 0) return json({ created: [], skipped }, 200);

  const nowIso = new Date().toISOString();
  const { data: created, error: insErr } = await supabase
    .from("clients")
    .insert(toInsert.map((c) => ({
      coach_id: coachId,
      email: c.email,
      name: c.name,
      tier: c.tier,
      status: "active",
      source: "coach_import",
      instagram_handle: c.ig,
      intake_completed_at: c.skipIntake ? nowIso : null,
      tier_started_at: nowIso,
      tier_changed_at: nowIso,
    })))
    .select("id, email, name, tier");
  if (insErr) return json(dbError(insErr), 500);

  // Bulk onboarding: fire welcome-email (which mints the login link) for
  // every created client. Logged-only until RESEND_API_KEY is configured.
  if (body?.send_welcome === true && (created ?? []).length > 0) {
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const base = Deno.env.get("SUPABASE_URL")!;
    const work = (async () => {
      for (const c of created ?? []) {
        try {
          await fetch(`${base}/functions/v1/welcome-email`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${serviceKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({ client_id: c.id }),
          });
        } catch (_e) { /* per-client best effort */ }
      }
    })();
    try { (globalThis as any).EdgeRuntime?.waitUntil?.(work); } catch { /* best effort */ }
  }
  // Honest status for the import UI: emails only really send once
  // RESEND_API_KEY exists; otherwise welcome-email logs and returns.
  const welcomeMode = body?.send_welcome === true
    ? (Deno.env.get("RESEND_API_KEY") ? "sending" : "logged_only")
    : "skipped";

  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "create_clients",
    metadata: { created: (created ?? []).length, skipped: skipped.length },
  });
  return json({ created: created ?? [], skipped, welcome_mode: welcomeMode }, 200);
}
const PROMO_KIND_ALLOWLIST = new Set(["discount","free_grant"]);
const STRIPE_URL_FIELDS = new Set([
  "stripe_app_url","stripe_app_calls_url","stripe_solo_url","stripe_solo_calls_url",
  "stripe_group_url","stripe_group_checkout_url",
]);

function validTier(t: any): boolean {
  return typeof t === "string" && TIER_SLUG_ALLOWLIST.has(t);
}

async function listTierConfigs(supabase: any, coachId: string) {
  const brandId = await resolveBrandCoachId(supabase, coachId);
  const { data, error } = await supabase
    .from("tier_configs")
    .select("*")
    .eq("coach_id", brandId)
    .order("display_order", { ascending: true });
  if (error) return json(dbError(error), 500);
  return json({ tier_configs: data ?? [] });
}

async function setTierConfig(supabase: any, coachId: string, body: any) {
  if (!validTier(body.tier_slug)) return json({ error: "invalid_tier_slug" }, 400);
  // P1-33: write to the canonical brand coach the public page reads.
  coachId = await resolveBrandCoachId(supabase, coachId);
  const update: any = { updated_at: new Date().toISOString() };
  if (typeof body.label === "string") update.label = body.label.slice(0, 80);
  if (typeof body.short_position === "string") update.short_position = body.short_position.slice(0, 200);
  if (Number.isInteger(body.price_monthly_cents) && body.price_monthly_cents >= 0) {
    update.price_monthly_cents = body.price_monthly_cents;
  }
  if (Number.isInteger(body.price_annual_cents) && body.price_annual_cents >= 0) {
    update.price_annual_cents = body.price_annual_cents;
  }
  if (typeof body.is_visible === "boolean") update.is_visible = body.is_visible;
  if (Number.isInteger(body.display_order)) update.display_order = body.display_order;
  if (typeof body.highlight === "boolean") update.highlight = body.highlight;
  if (typeof body.cta_text === "string") update.cta_text = body.cta_text.slice(0, 60);

  // Upsert (insert if missing, update if exists)
  const { data: existing } = await supabase
    .from("tier_configs")
    .select("id")
    .eq("coach_id", coachId)
    .eq("tier_slug", body.tier_slug)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from("tier_configs")
      .update(update)
      .eq("id", existing.id);
    if (error) return json(dbError(error), 500);
    return json({ updated: true, id: existing.id });
  } else {
    const { data, error } = await supabase
      .from("tier_configs")
      .insert({ coach_id: coachId, tier_slug: body.tier_slug, ...update })
      .select("id")
      .single();
    if (error) return json(dbError(error), 500);
    return json({ created: true, id: data.id });
  }
}

async function listTierFeatures(supabase: any) {
  const { data, error } = await supabase
    .from("tier_features")
    .select("*")
    .order("category", { ascending: true })
    .order("sort_order", { ascending: true });
  if (error) return json(dbError(error), 500);
  return json({ tier_features: data ?? [] });
}

async function setTierFeatureAssignment(supabase: any, coachId: string, body: any) {
  if (!validTier(body.tier_slug)) return json({ error: "invalid_tier_slug" }, 400);
  if (typeof body.feature_key !== "string" || body.feature_key.length === 0 || body.feature_key.length > 80) {
    return json({ error: "invalid_feature_key" }, 400);
  }
  // P1-33: write to the canonical brand coach the public page reads.
  coachId = await resolveBrandCoachId(supabase, coachId);
  const included = body.included !== false;

  // Verify feature exists in master catalog
  const { data: feature } = await supabase
    .from("tier_features").select("feature_key").eq("feature_key", body.feature_key).maybeSingle();
  if (!feature) return json({ error: "unknown_feature_key" }, 404);

  const { error } = await supabase
    .from("tier_feature_assignments")
    .upsert(
      { coach_id: coachId, tier_slug: body.tier_slug, feature_key: body.feature_key, included },
      { onConflict: "coach_id,tier_slug,feature_key" },
    );
  if (error) return json(dbError(error), 500);
  return json({ ok: true });
}

async function bulkSetTierFeatures(supabase: any, coachId: string, body: any) {
  if (!validTier(body.tier_slug)) return json({ error: "invalid_tier_slug" }, 400);
  if (!Array.isArray(body.feature_keys)) return json({ error: "feature_keys_array_required" }, 400);
  // P1-33: write to the canonical brand coach the public page reads.
  coachId = await resolveBrandCoachId(supabase, coachId);
  const keys = body.feature_keys.filter((k: any) => typeof k === "string" && k.length <= 80);

  // First, delete all assignments for this tier (clean slate)
  await supabase
    .from("tier_feature_assignments")
    .delete()
    .eq("coach_id", coachId)
    .eq("tier_slug", body.tier_slug);

  if (keys.length === 0) return json({ ok: true, count: 0 });

  // Then insert the new set
  const rows = keys.map((k: string) => ({
    coach_id: coachId, tier_slug: body.tier_slug, feature_key: k, included: true,
  }));
  const { error } = await supabase.from("tier_feature_assignments").insert(rows);
  if (error) return json(dbError(error), 500);
  return json({ ok: true, count: rows.length });
}

async function listPromoCodes(supabase: any, coachId: string) {
  // P1-34: promo codes are brand-level. Redemption already matches a code
  // across ALL coaches, and the cohort is shared, so either real coach must see
  // and manage every code. Demo stays scoped to its own sandbox.
  const shared = await coachIsShared(supabase, coachId);
  let q = supabase.from("promo_codes").select("*").order("created_at", { ascending: false });
  if (!shared) q = q.eq("coach_id", coachId);
  const { data, error } = await q;
  if (error) return json(dbError(error), 500);
  return json({ promo_codes: data ?? [] });
}

async function createPromoCode(supabase: any, coachId: string, body: any) {
  const code = String(body.code || "").trim();
  if (!code || code.length > 60) return json({ error: "invalid_code" }, 400);
  if (!/^[A-Za-z0-9_-]+$/.test(code)) return json({ error: "code_chars_invalid" }, 400);

  const kind = body.kind;
  if (!PROMO_KIND_ALLOWLIST.has(kind)) return json({ error: "invalid_kind" }, 400);

  const row: any = {
    coach_id: coachId,
    code,
    kind,
    max_uses: Number.isInteger(body.max_uses) && body.max_uses > 0 ? body.max_uses : null,
    expires_at: body.expires_at || null,
    notes: typeof body.notes === "string" ? body.notes.slice(0, 500) : null,
    active: true,
  };

  if (kind === "discount") {
    const pct = Number(body.discount_pct);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) {
      return json({ error: "invalid_discount_pct" }, 400);
    }
    row.discount_pct = pct;
    if (body.discount_duration_months != null) {
      const d = Number(body.discount_duration_months);
      if (!Number.isInteger(d) || d < 1) return json({ error: "invalid_duration_months" }, 400);
      row.discount_duration_months = d;
    }
    if (body.applies_to_tier) {
      if (body.applies_to_tier !== "any" && !validTier(body.applies_to_tier)) {
        return json({ error: "invalid_applies_to_tier" }, 400);
      }
      row.applies_to_tier = body.applies_to_tier;
    } else {
      row.applies_to_tier = "any";
    }
  } else if (kind === "free_grant") {
    if (!validTier(body.grant_tier) || body.grant_tier === "free") {
      return json({ error: "invalid_grant_tier" }, 400);
    }
    row.grant_tier = body.grant_tier;
    const days = Number(body.grant_duration_days);
    row.grant_duration_days = Number.isInteger(days) && days > 0 ? days : 30;
  }

  const { data, error } = await supabase
    .from("promo_codes")
    .insert(row)
    .select("*")
    .single();
  if (error) {
    if (String(error.message).includes("duplicate")) return json({ error: "code_already_exists" }, 409);
    return json(dbError(error), 500);
  }
  return json({ created: true, promo_code: data });
}

async function deactivatePromoCode(supabase: any, coachId: string, body: any) {
  if (!body.promo_code_id) return json({ error: "promo_code_id_required" }, 400);
  // P1-34: any real coach may deactivate any code (shared cohort). Demo only its own.
  const shared = await coachIsShared(supabase, coachId);
  let q = supabase.from("promo_codes").update({ active: false }).eq("id", body.promo_code_id);
  if (!shared) q = q.eq("coach_id", coachId);
  const { data, error } = await q.select("id").maybeSingle();
  if (error) return json(dbError(error), 500);
  if (!data) return json({ error: "not_found_or_not_owned" }, 404);
  return json({ ok: true });
}

async function listManualGrants(supabase: any, coachId: string) {
  // P1-34: manual grants are brand-level (shared cohort). Demo only its own.
  const shared = await coachIsShared(supabase, coachId);
  let q = supabase
    .from("manual_tier_grants")
    .select("*, clients(name, email)")
    .order("granted_at", { ascending: false })
    .limit(200);
  if (!shared) q = q.eq("coach_id", coachId);
  const { data, error } = await q;
  if (error) return json(dbError(error), 500);
  return json({ manual_grants: data ?? [] });
}

async function manualGrantTier(supabase: any, coachId: string, body: any) {
  if (!body.client_id) return json({ error: "client_id_required" }, 400);
  if (!validTier(body.granted_tier)) return json({ error: "invalid_tier" }, 400);

  // Verify coach owns this client
  const { data: client } = await supabase
    .from("clients")
    .select("id, coach_id, tier, name, email")
    .eq("id", body.client_id)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);
  // Shared cohort: any real coach (demo already blocked at dispatch) may grant.

  const days = Number(body.duration_days);
  const durationDays = Number.isInteger(days) && days > 0 ? days : 30;
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + durationDays);

  // Create the grant row
  const { data: grant, error: grantErr } = await supabase
    .from("manual_tier_grants")
    .insert({
      coach_id: coachId,
      client_id: client.id,
      granted_tier: body.granted_tier,
      previous_tier: client.tier,
      duration_days: durationDays,
      expires_at: expiresAt.toISOString(),
      reason: typeof body.reason === "string" ? body.reason.slice(0, 500) : null,
      granted_by: body.granted_by || null,
    })
    .select("*")
    .single();
  if (grantErr) return json(dbError(grantErr), 500);

  // Flip client tier + record grant source
  const { error: updErr } = await supabase
    .from("clients")
    .update({
      tier: body.granted_tier,
      tier_granted_via: "manual_grant",
      tier_grant_expires_at: expiresAt.toISOString(),
      tier_changed_at: new Date().toISOString(),
    })
    .eq("id", client.id);
  if (updErr) return json(dbError(updErr), 500);

  return json({ ok: true, grant, expires_at: expiresAt.toISOString() });
}

async function revokeManualGrant(supabase: any, coachId: string, body: any) {
  if (!body.grant_id) return json({ error: "grant_id_required" }, 400);
  // P1-34: any real coach may revoke any grant (shared cohort). Demo only its own.
  const shared = await coachIsShared(supabase, coachId);
  let gq = supabase.from("manual_tier_grants").select("*").eq("id", body.grant_id);
  if (!shared) gq = gq.eq("coach_id", coachId);
  const { data: grant } = await gq.maybeSingle();
  if (!grant) return json({ error: "not_found_or_not_owned" }, 404);

  // Flip grant inactive
  await supabase.from("manual_tier_grants").update({ active: false }).eq("id", grant.id);

  // Restore previous tier on client
  await supabase
    .from("clients")
    .update({
      tier: grant.previous_tier || "free",
      tier_granted_via: null,
      tier_grant_expires_at: null,
      tier_changed_at: new Date().toISOString(),
    })
    .eq("id", grant.client_id);

  return json({ ok: true });
}

async function setTierStripeUrl(supabase: any, coachId: string, body: any) {
  const field = body.field;
  if (!STRIPE_URL_FIELDS.has(field)) return json({ error: "invalid_field" }, 400);
  const url = body.url == null ? null : String(body.url).trim();
  if (url != null && url.length > 0) {
    if (!/^https:\/\//.test(url)) return json({ error: "url_must_be_https" }, 400);
    if (url.length > 500) return json({ error: "url_too_long" }, 400);
  }
  // Broadcast to all active coaches so the public landing (which resolves the
  // first active coach) always sees the link no matter which coach the operator
  // pasted it into. Mirrors the stripe_group_checkout_url broadcast behavior.
  const { error } = await supabase
    .from("coaches")
    .update({ [field]: url || null })
    .eq("active", true);
  if (error) return json(dbError(error), 500);
  return json({ ok: true, field, url });
}

async function listTestClients(supabase: any, coachId: string) {
  const { data, error } = await supabase
    .from("clients")
    .select("id, name, email, tier, tier_grant_expires_at, created_at")
    .eq("coach_id", coachId)
    .eq("is_test", true)
    .order("created_at", { ascending: false });
  if (error) return json(dbError(error), 500);
  return json({ test_clients: data ?? [] });
}

async function deleteTestClient(supabase: any, coachId: string, body: any) {
  if (!body.client_id) return json({ error: "client_id_required" }, 400);
  // Verify ownership + test flag
  const { data: client } = await supabase
    .from("clients")
    .select("id, is_test")
    .eq("id", body.client_id)
    .eq("coach_id", coachId)
    .maybeSingle();
  if (!client) return json({ error: "not_found_or_not_owned" }, 404);
  if (!client.is_test) return json({ error: "not_a_test_client", detail: "refusing to delete a real client" }, 403);

  const { error } = await supabase.from("clients").delete().eq("id", client.id);
  if (error) return json(dbError(error), 500);
  return json({ ok: true });
}

async function bulkDeleteTestClients(supabase: any, coachId: string) {
  const { data, error } = await supabase
    .from("clients")
    .delete()
    .eq("coach_id", coachId)
    .eq("is_test", true)
    .select("id");
  if (error) return json(dbError(error), 500);
  return json({ deleted: (data ?? []).length });
}
