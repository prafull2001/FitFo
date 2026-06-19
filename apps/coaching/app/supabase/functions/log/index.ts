// Edge function: log
//
// One endpoint, many actions. Routes by ?action= or path segment.
// All actions require a valid client token.
//
// Actions:
//   checkin           , daily check-in (existing)
//   workout-start     , begin a session (returns session_id)
//   workout-set       , log a single set (creates session if missing)
//   workout-complete  , mark session done (rating, notes, duration)
//   nutrition         , log a meal
//   water             , set today's glass count (full replace)
//   weight            , log today's weight
//   measurements      , log body measurements for a date
//   steps             , set today's steps (full replace)
//   photo-url         , get a signed UPLOAD url + record metadata after upload
//   photo-confirm     , confirm the upload landed (sets storage_path)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireActiveClient } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

// Tranche F: server-to-server calls to streak-tick + pr-check after every
// log action. We fire these as background promises (fire-and-forget) so the
// SPA's set save returns immediately. Failures are logged but never block
// the user's log.
async function tickStreak(clientId: string): Promise<void> {
  try {
    const sr = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/streak-tick`;
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sr}` },
      body: JSON.stringify({ client_id: clientId }),
    });
  } catch (err) {
    console.error("streak_tick_invoke_failed", (err as Error)?.message);
  }
}

// Awaited pr-check call with a 3s abort cap. We need the result to put
// {pr:{is_pr,...}} on the workout-set response so the SPA can celebrate
// inline, but we never let a slow pr-check delay the set save more than 3s.
// Returns the parsed pr-check body or null (timeout / non-PR / error).
async function checkPr(
  clientId: string,
  exerciseName: string,
  weightLbs: number | null,
  reps: number | null,
): Promise<any | null> {
  if (!weightLbs || !reps) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const sr = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/pr-check`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sr}` },
      body: JSON.stringify({ client_id: clientId, exercise_name: exerciseName, weight_lbs: weightLbs, reps }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.error("pr_check_invoke_failed", (err as Error)?.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // P1-13: gate the dominant client-write surface on clients.status so a
  // churned / refunded / revoked client can be locked out (flip status away
  // from 'active'). Tokens are permanent HMACs, so status is the revocation knob.
  const auth = await requireActiveClient(supabase, req);
  if (!auth.ok) return auth.response;
  const clientId = auth.clientId;

  const url = new URL(req.url);
  const action = url.searchParams.get("action");
  let body: any = {};
  try {
    body = await req.json();
  } catch { /* empty body is OK for some actions */ }

  switch (action) {
    case "checkin":         return await checkin(supabase, clientId, body);
    case "workout-start":   return await workoutStart(supabase, clientId, body);
    case "workout-set":     return await workoutSet(supabase, clientId, body);
    case "workout-complete":return await workoutComplete(supabase, clientId, body);
    case "workout-delete":  return await workoutDelete(supabase, clientId, body);
    case "session-detail":  return await sessionDetail(supabase, clientId, body);
    case "cardio-log":
    case "cardio_log":      return await cardioLog(supabase, clientId, body);
    case "cardio-delete":
    case "cardio_delete":   return await cardioDelete(supabase, clientId, body);
    case "nutrition":       return await nutrition(supabase, clientId, body);
    case "nutrition-delete":return await nutritionDelete(supabase, clientId, body);
    case "save-meal":       return await saveMeal(supabase, clientId, body);
    case "delete-meal":     return await deleteMeal(supabase, clientId, body);
    case "log-saved-meal":  return await logSavedMeal(supabase, clientId, body);
    case "copy-yesterday":  return await copyYesterday(supabase, clientId, body);
    case "water":           return await water(supabase, clientId, body);
    case "weight":          return await weight(supabase, clientId, body);
    case "measurements":    return await measurements(supabase, clientId, body);
    case "steps":           return await steps(supabase, clientId, body);
    case "photo-url":       return await photoUrl(supabase, clientId, body);
    case "photo-confirm":   return await photoConfirm(supabase, clientId, body);
    case "habit-toggle":    return await habitToggle(supabase, clientId, body);
    case "habit-add":       return await habitAdd(supabase, clientId, body);
    case "habit-remove":    return await habitRemove(supabase, clientId, body);
    case "set-self-macros": return await setSelfMacros(supabase, clientId, body);
    case "self-program-save": return await selfProgramSave(supabase, clientId, body);
    case "pr-goal-add":     return await prGoalAdd(supabase, clientId, body);
    case "pr-goal-remove":  return await prGoalRemove(supabase, clientId, body);
    case "pr-goal-hit":     return await prGoalHit(supabase, clientId, body);
    case "mark-notifications-read": return await markNotificationsRead(supabase, clientId, body);
    case "swap-exercise":
    case "swap_exercise":   return await swapExercise(supabase, clientId, body);
    case "ping-coach":
    case "ping_coach":      return await pingCoach(supabase, clientId, body);
    default:                return json({ error: "unknown_action", action }, 400);
  }
});

// --- Panel Loop R1 P0 #9: client-initiated exercise swap ------------------
// Records the substitution so the coach can see the swap trail in the deep
// dive. Body: { session_id?, day?, original_name, new_name }
async function swapExercise(supabase: any, clientId: string, body: any) {
  if (!body.original_name || !body.new_name) {
    return json({ error: "original_name_and_new_name_required" }, 400);
  }
  // Optional session ownership check: if a session_id is supplied, it must
  // belong to this client (mirrors workoutSet).
  if (body.session_id) {
    const { data: session } = await supabase
      .from("workout_sessions")
      .select("id")
      .eq("id", body.session_id)
      .eq("client_id", clientId)
      .maybeSingle();
    if (!session) return json({ error: "session_not_found" }, 404);
  }
  const { data, error } = await supabase
    .from("exercise_swap_requests")
    .insert({
      client_id: clientId,
      session_id: body.session_id ?? null,
      day: body.day ?? null,
      original_name: String(body.original_name).slice(0, 120),
      new_name: String(body.new_name).slice(0, 120),
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ swap: data }, 200);
}

// --- Panel Loop R1 P0 #9: client-initiated ping to coach ------------------
// Lightweight "I need a quick word" signal. Lands as an event row the coach
// can subscribe to. Body: { reason }
async function pingCoach(supabase: any, clientId: string, body: any) {
  const reason = (body.reason ?? body.message ?? "").toString().slice(0, 500);
  if (!reason) return json({ error: "reason_required" }, 400);
  await logEvent(supabase, "client.ping_coach", {
    client_id: clientId,
    props: { reason },
  });
  return json({ ok: true }, 200);
}

async function markNotificationsRead(supabase: any, clientId: string, body: any) {
  if (!Array.isArray(body.notification_ids) || body.notification_ids.length === 0) {
    return json({ error: "notification_ids_required" }, 400);
  }
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .in("id", body.notification_ids)
    .eq("client_id", clientId);
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true }, 200);
}

// --- Check-in ---------------------------------------------------------------
// Phase-aware. Body may include `phase: 'morning' | 'nightly' | 'all'`.
// Morning requires sleep/mood/energy. Nightly requires workout_completed.
// Legacy 'all' (or unset) preserves the original single-form behavior.
// Self-serve tiers set their own targets. Previously the SPA called this
// action, got unknown_action, and faked success into localStorage; now the
// numbers persist server-side in nutrition_targets like coach-set ones.
async function setSelfMacros(supabase: any, clientId: string, body: any) {
  const row: any = { client_id: clientId, updated_at: new Date().toISOString() };
  for (const k of ["target_protein_g", "target_carbs_g", "target_fat_g", "target_kcal"]) {
    const v = Number(body?.[k]);
    if (Number.isFinite(v) && v > 0) {
      const col = k === "target_kcal" ? "calories" : k.replace("target_", "");
      row[col] = Math.round(v);
    }
  }
  if (Object.keys(row).length <= 2) return json({ error: "no_targets_provided" }, 400);
  const { data, error } = await supabase
    .from("nutrition_targets")
    .upsert(row, { onConflict: "client_id" })
    .select()
    .single();
  if (error) { console.error("set_self_macros_failed", error.message); return json({ error: "save_failed" }, 500); }
  return json({ ok: true, targets: data }, 200);
}

// P1-24: persist the App / App+Calls self-built program server-side so it
// survives a device switch, PWA reinstall, or storage clear (it used to live
// ONLY in localStorage and vanished, which IS the product for those tiers).
// Stored on clients.self_program (jsonb); me-client returns it; the SPA keeps
// localStorage as a fast cache.
async function selfProgramSave(supabase: any, clientId: string, body: any) {
  // body.program is the cleaned program object (or null to clear).
  const program = body?.program ?? null;
  if (program !== null && (typeof program !== "object" || Array.isArray(program))) {
    return json({ error: "invalid_program" }, 400);
  }
  const { error } = await supabase
    .from("clients")
    .update({ self_program: program })
    .eq("id", clientId);
  if (error) { console.error("self_program_save_failed", error.message); return json({ error: "save_failed" }, 500); }
  return json({ ok: true }, 200);
}

async function checkin(supabase: any, clientId: string, body: any) {
  const today = new Date().toISOString().slice(0, 10);
  const phase: "morning" | "nightly" | "all" =
    body.phase === "morning" || body.phase === "nightly" ? body.phase : "all";
  const date = body.date ?? today;
  const nowIso = new Date().toISOString();

  if (phase === "morning") {
    if (body.sleep_hours == null && body.sleep_quality == null && body.mood == null) {
      return json({ error: "morning_fields_required" }, 400);
    }
  } else {
    if (!body.workout_completed) return json({ error: "workout_completed_required" }, 400);
  }

  // Merge with any existing row so a morning submit doesn't blank out a
  // previously-saved nightly value, and vice versa.
  const { data: existing } = await supabase
    .from("daily_checkins")
    .select("*")
    .eq("client_id", clientId)
    .eq("date", date)
    .maybeSingle();

  const merged: Record<string, any> = {
    client_id: clientId,
    date,
    ...(existing ?? {}),
  };

  // P0 fix: the modals initialize unfilled fields to "" and submit them as-is.
  // "" != null is TRUE, so the old guards wrote empty strings into int/numeric
  // columns (and the nutrition_on_plan CHECK), making the upsert 500 and the
  // whole check-in silently fail unless the client filled EVERY field. Treat
  // "" as "not provided" so partial check-ins (the normal case) persist.
  const has = (v: unknown) => v != null && v !== "";
  if (phase === "morning" || phase === "all") {
    if (has(body.sleep_hours)) merged.sleep_hours = body.sleep_hours;
    if (has(body.sleep_quality)) merged.sleep_quality = body.sleep_quality;
    if (has(body.mood)) merged.mood = body.mood;
    if (has(body.energy)) merged.energy = body.energy;
    if (has(body.soreness)) merged.soreness = body.soreness;
    merged.morning_completed_at = nowIso;
  }
  if (phase === "nightly" || phase === "all") {
    if (has(body.workout_completed)) merged.workout_completed = body.workout_completed;
    if (has(body.nutrition_on_plan)) merged.nutrition_on_plan = body.nutrition_on_plan;
    if (has(body.stress)) merged.stress = body.stress;
    if (has(body.journal_tags)) merged.journal_tags = body.journal_tags;
    if (has(body.notes)) merged.notes = body.notes;
    if (has(body.water_oz)) merged.water_oz = body.water_oz;
    if (has(body.daily_steps)) merged.daily_steps = body.daily_steps;
    merged.nightly_completed_at = nowIso;
  }

  delete merged.id;
  delete merged.created_at;

  const { data, error } = await supabase
    .from("daily_checkins")
    .upsert(merged, { onConflict: "client_id,date" })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  // Tranche F: a daily check-in counts as a logged day.
  { const _ts = tickStreak(clientId); try { (globalThis as any).EdgeRuntime?.waitUntil?.(_ts); } catch (_e) { /* best effort */ } }
  return json({ checkin: data }, 200);
}

// --- Workout session lifecycle ---------------------------------------------
async function workoutStart(supabase: any, clientId: string, body: any) {
  if (!body.day || typeof body.day !== "number") return json({ error: "day_required" }, 400);

  const today = new Date().toISOString().slice(0, 10);

  // One history per workout day: if a session for this program day already
  // exists today (started OR completed), return THAT one so the client edits
  // it instead of creating a duplicate. Keyed on (client, scheduled_for=today,
  // day) so a different program day the same calendar day, or the same day
  // number in a later week, still gets its own session. A deliberate second
  // session for the same day is a separate explicit action, not Start.
  const { data: existing } = await supabase
    .from("workout_sessions")
    .select("*")
    .eq("client_id", clientId)
    .eq("scheduled_for", today)
    .eq("day", body.day)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) return json({ session: existing, resumed: true }, 200);

  // Find active cycle
  const { data: cycle } = await supabase
    .from("client_cycles")
    .select("id")
    .eq("client_id", clientId)
    .lte("start_date", today)
    .gte("end_date", today)
    .maybeSingle();

  const { data, error } = await supabase
    .from("workout_sessions")
    .insert({
      client_id: clientId,
      cycle_id: cycle?.id ?? null,
      day: body.day,
      scheduled_for: today,
      started_at: new Date().toISOString(),
    })
    .select()
    .single();
  if (error) { console.error("log.workout_start_failed", error.message); return json({ error: "session_start_failed" }, 500); }
  return json({ session: data }, 200);
}

// Return one session + its logged sets so the client can tap a history row
// and view exactly what they did. Ownership verified via client_id.
async function sessionDetail(supabase: any, clientId: string, body: any) {
  const sessionId = body.session_id;
  if (!sessionId) return json({ error: "session_id_required" }, 400);
  const { data: session } = await supabase
    .from("workout_sessions")
    .select("id, day, scheduled_for, started_at, completed_at, duration_min, rating, notes")
    .eq("id", sessionId)
    .eq("client_id", clientId)
    .maybeSingle();
  if (!session) return json({ error: "not_found" }, 404);
  const { data: sets } = await supabase
    .from("workout_logs")
    .select("exercise_name, set_number, weight_lbs, reps, rpe, completed, created_at")
    .eq("session_id", sessionId)
    .order("exercise_name", { ascending: true })
    .order("set_number", { ascending: true });
  return json({ session, sets: sets ?? [] }, 200);
}

async function workoutSet(supabase: any, clientId: string, body: any) {
  if (!body.session_id || !body.exercise_name || body.set_number == null) {
    return json({ error: "session_id, exercise_name, set_number required" }, 400);
  }
  // Verify the session belongs to this client (auth check)
  const { data: session } = await supabase
    .from("workout_sessions")
    .select("id")
    .eq("id", body.session_id)
    .eq("client_id", clientId)
    .maybeSingle();
  if (!session) return json({ error: "session_not_found" }, 404);

  const { data, error } = await supabase
    .from("workout_logs")
    .upsert({
      session_id: body.session_id,
      client_id: clientId,
      exercise_name: body.exercise_name,
      set_number: body.set_number,
      reps: body.reps ?? null,
      weight_lbs: body.weight_lbs ?? null,
      rpe: body.rpe ?? null,
      completed: body.completed ?? true,
      notes: body.notes ?? null,
    }, { onConflict: "session_id,exercise_name,set_number" })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);

  // Tranche F + P0-5: streak tick stays fire-and-forget, but pr-check is
  // now awaited (3s cap via AbortController) so we can return PR detail
  // inline. The SPA needs is_pr/est_1rm/prior_1rm on the set-save response
  // to fire the celebration without a second fetch.
  { const _ts = tickStreak(clientId); try { (globalThis as any).EdgeRuntime?.waitUntil?.(_ts); } catch (_e) { /* best effort */ } }
  const prResult = await checkPr(clientId, body.exercise_name, body.weight_lbs ?? null, body.reps ?? null);
  const pr = prResult && prResult.is_pr
    ? {
        is_pr: true,
        pr_type: prResult.prior_1rm == null ? "first_pr" : "new_pr",
        est_1rm: prResult.est_1rm,
        prior_1rm: prResult.prior_1rm,
      }
    : null;

  return json({ log: data, pr }, 200);
}

// Client-initiated delete of a workout session row. Used by the Calendar
// tab to clean up accidental Start-taps. Verifies the session belongs to
// the client (no cross-client deletes possible). Cascades any set_logs
// rows via the existing FK on set_logs.session_id.
async function workoutDelete(supabase: any, clientId: string, body: any) {
  if (!body.session_id) return json({ error: "session_id_required" }, 400);
  // Verify ownership before touching anything.
  const { data: sess } = await supabase
    .from("workout_sessions")
    .select("id")
    .eq("id", body.session_id)
    .eq("client_id", clientId)
    .maybeSingle();
  if (!sess) return json({ error: "not_found" }, 404);
  // Delete the logged sets too, otherwise a mistyped workout's weights keep
  // counting toward PRs / exercise bests after the session is gone.
  await supabase.from("workout_logs").delete().eq("session_id", body.session_id);
  const { error } = await supabase
    .from("workout_sessions")
    .delete()
    .eq("id", body.session_id)
    .eq("client_id", clientId);
  if (error) { console.error("log.workout_delete_failed", error.message); return json({ error: "delete_failed" }, 500); }
  return json({ ok: true }, 200);
}

async function workoutComplete(supabase: any, clientId: string, body: any) {
  if (!body.session_id) return json({ error: "session_id_required" }, 400);
  const { data: session } = await supabase
    .from("workout_sessions")
    .select("id, started_at")
    .eq("id", body.session_id)
    .eq("client_id", clientId)
    .maybeSingle();
  if (!session) return json({ error: "session_not_found" }, 404);

  const duration_min = session.started_at
    ? Math.round((Date.now() - new Date(session.started_at).getTime()) / 60000)
    : null;

  const { data, error } = await supabase
    .from("workout_sessions")
    .update({
      completed_at: new Date().toISOString(),
      duration_min: body.duration_min ?? duration_min,
      rating: body.rating ?? null,
      notes: body.notes ?? null,
    })
    .eq("id", body.session_id)
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ session: data }, 200);
}

// --- Manual cardio logging -----------------------------------------------
// A client records cardio they actually did, typed in free-text (run, bike,
// row, walk, whatever), separate from any program-prescribed cardio. Kept out
// of workout_sessions on purpose so it never pollutes strength / PR history.
async function cardioLog(supabase: any, clientId: string, body: any) {
  // Free text, the client's own words. Preserve their casing; just trim + cap.
  const modality = typeof body.modality === "string" ? body.modality.trim() : "";
  if (!modality) return json({ error: "modality_required" }, 400);
  if (modality.length > 40) return json({ error: "modality_too_long" }, 400);

  const numOrNull = (v: any) => (v == null || v === "" ? null : Number(v));

  const duration = numOrNull(body.duration_min);
  if (duration != null && (!Number.isFinite(duration) || duration <= 0 || duration > 1440))
    return json({ error: "invalid_duration" }, 400);

  const distance = numOrNull(body.distance);
  if (distance != null && (!Number.isFinite(distance) || distance < 0 || distance > 1000))
    return json({ error: "invalid_distance" }, 400);
  const unit = distance != null ? (body.distance_unit === "km" ? "km" : "mi") : null;

  const avgHr = numOrNull(body.avg_hr);
  if (avgHr != null && (!Number.isFinite(avgHr) || avgHr < 30 || avgHr > 240))
    return json({ error: "invalid_hr" }, 400);

  const calories = numOrNull(body.calories);
  if (calories != null && (!Number.isFinite(calories) || calories < 0 || calories > 20000))
    return json({ error: "invalid_calories" }, 400);

  const intensity = typeof body.intensity === "string" && body.intensity.trim()
    ? body.intensity.trim().slice(0, 40) : null;
  const notes = typeof body.notes === "string" && body.notes.trim()
    ? body.notes.trim().slice(0, 500) : null;

  // Default to today; accept an explicit past (or today) YYYY-MM-DD. Never future.
  let date = new Date().toISOString().slice(0, 10);
  if (typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) && body.date <= date) {
    date = body.date;
  }

  const { data, error } = await supabase
    .from("cardio_logs")
    .insert({
      client_id: clientId,
      date,
      modality,
      duration_min: duration == null ? null : Math.round(duration),
      distance,
      distance_unit: unit,
      intensity,
      avg_hr: avgHr == null ? null : Math.round(avgHr),
      calories: calories == null ? null : Math.round(calories),
      notes,
    })
    .select()
    .single();
  if (error) { console.error("log.cardio_log_failed", error.message); return json({ error: "save_failed" }, 500); }

  // Cardio counts as activity: keep the streak warm, same fire-and-forget
  // pattern as a logged set.
  { const _ts = tickStreak(clientId); try { (globalThis as any).EdgeRuntime?.waitUntil?.(_ts); } catch (_e) { /* best effort */ } }

  return json({ cardio: data }, 200);
}

async function cardioDelete(supabase: any, clientId: string, body: any) {
  if (!body.id) return json({ error: "id_required" }, 400);
  const { data: row } = await supabase
    .from("cardio_logs")
    .select("id")
    .eq("id", body.id)
    .eq("client_id", clientId)
    .maybeSingle();
  if (!row) return json({ error: "not_found" }, 404);
  const { error } = await supabase
    .from("cardio_logs")
    .delete()
    .eq("id", body.id)
    .eq("client_id", clientId);
  if (error) { console.error("log.cardio_delete_failed", error.message); return json({ error: "delete_failed" }, 500); }
  return json({ ok: true }, 200);
}

// --- Nutrition --------------------------------------------------------------
// Accepts EITHER:
//   { food_id, portion_g, meal_type }  , food-database driven (preferred)
//   { food_name, protein_g, carbs_g, fat_g, calories, ... }, free-form (legacy)
async function nutrition(supabase: any, clientId: string, body: any) {
  const today = new Date().toISOString().slice(0, 10);
  const hasFood = body.food_id || body.food_name;
  const hasMacros = ["protein_g","carbs_g","fat_g","calories"].some((k) => body[k] != null);
  if (!hasFood && !hasMacros) return json({ error: "empty_nutrition_log" }, 400);

  const { data, error } = await supabase
    .from("nutrition_logs")
    .insert({
      client_id: clientId,
      date: body.date ?? today,
      meal_name: body.meal_name ?? body.food_name ?? null,
      food_id: body.food_id ?? null,
      food_name: body.food_name ?? null,
      portion_g: body.portion_g ?? null,
      portion_label: body.portion_label ?? null,
      meal_type: body.meal_type ?? null,
      protein_g: body.protein_g != null ? Math.round(body.protein_g) : null,
      carbs_g: body.carbs_g != null ? Math.round(body.carbs_g) : null,
      fat_g: body.fat_g != null ? Math.round(body.fat_g) : null,
      calories: body.calories != null ? Math.round(body.calories) : null,
      notes: body.notes ?? null,
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  // Tranche F: nutrition logging counts toward the daily streak.
  { const _ts = tickStreak(clientId); try { (globalThis as any).EdgeRuntime?.waitUntil?.(_ts); } catch (_e) { /* best effort */ } }
  return json({ log: data }, 200);
}

async function nutritionDelete(supabase: any, clientId: string, body: any) {
  if (!body.id) return json({ error: "id_required" }, 400);
  const { error } = await supabase
    .from("nutrition_logs")
    .delete()
    .eq("id", body.id)
    .eq("client_id", clientId);
  if (error) return json({ error: error.message }, 500);
  return json({ deleted: true }, 200);
}

// --- Saved meals -----------------------------------------------------------
async function saveMeal(supabase: any, clientId: string, body: any) {
  if (!body.name || !body.items || body.items.length === 0) {
    return json({ error: "name_and_items_required" }, 400);
  }
  // Compute totals
  let cal = 0, p = 0, c = 0, f = 0;
  for (const item of body.items) {
    cal += item.calories ?? 0;
    p   += item.protein_g ?? 0;
    c   += item.carbs_g ?? 0;
    f   += item.fat_g ?? 0;
  }
  const { data, error } = await supabase
    .from("saved_meals")
    .insert({
      client_id: clientId,
      name: body.name,
      meal_type: body.meal_type ?? null,
      items: body.items,
      total_calories: Math.round(cal),
      total_protein_g: Math.round(p),
      total_carbs_g: Math.round(c),
      total_fat_g: Math.round(f),
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ meal: data }, 200);
}

async function deleteMeal(supabase: any, clientId: string, body: any) {
  if (!body.id) return json({ error: "id_required" }, 400);
  const { error } = await supabase.from("saved_meals").delete()
    .eq("id", body.id).eq("client_id", clientId);
  if (error) return json({ error: error.message }, 500);
  return json({ deleted: true }, 200);
}

async function logSavedMeal(supabase: any, clientId: string, body: any) {
  if (!body.meal_id) return json({ error: "meal_id_required" }, 400);
  const { data: meal } = await supabase
    .from("saved_meals").select("*")
    .eq("id", body.meal_id).eq("client_id", clientId).maybeSingle();
  if (!meal) return json({ error: "meal_not_found" }, 404);

  const today = new Date().toISOString().slice(0, 10);
  const inserts = (meal.items as any[]).map((item) => ({
    client_id: clientId,
    date: body.date ?? today,
    meal_name: item.food_name ?? meal.name,
    food_id: item.food_id ?? null,
    food_name: item.food_name ?? null,
    portion_g: item.portion_g ?? null,
    portion_label: item.portion_label ?? null,
    meal_type: body.meal_type ?? meal.meal_type ?? null,
    protein_g: item.protein_g != null ? Math.round(item.protein_g) : null,
    carbs_g: item.carbs_g != null ? Math.round(item.carbs_g) : null,
    fat_g: item.fat_g != null ? Math.round(item.fat_g) : null,
    calories: item.calories != null ? Math.round(item.calories) : null,
  }));
  const { error } = await supabase.from("nutrition_logs").insert(inserts);
  if (error) return json({ error: error.message }, 500);

  // Bump use_count + last_used_at
  await supabase.from("saved_meals")
    .update({ use_count: (meal.use_count || 0) + 1, last_used_at: new Date().toISOString() })
    .eq("id", meal.id);

  return json({ logged: inserts.length }, 200);
}

async function copyYesterday(supabase: any, clientId: string, body: any) {
  const today = body.date ?? new Date().toISOString().slice(0, 10);
  const yesterday = new Date(new Date(today).getTime() - 86400_000).toISOString().slice(0, 10);
  const { data: prior } = await supabase
    .from("nutrition_logs")
    .select("meal_name, food_id, food_name, portion_g, portion_label, meal_type, protein_g, carbs_g, fat_g, calories, notes")
    .eq("client_id", clientId)
    .eq("date", yesterday);
  if (!prior || prior.length === 0) return json({ error: "no_logs_yesterday" }, 404);
  const inserts = prior.map((r: any) => ({ ...r, client_id: clientId, date: today }));
  const { error } = await supabase.from("nutrition_logs").insert(inserts);
  if (error) return json({ error: error.message }, 500);
  return json({ copied: inserts.length }, 200);
}

// --- Habits ---------------------------------------------------------------
async function habitToggle(supabase: any, clientId: string, body: any) {
  if (!body.habit_id) return json({ error: "habit_id_required" }, 400);
  const date = body.date ?? new Date().toISOString().slice(0, 10);

  // Verify habit belongs to this client
  const { data: habit } = await supabase
    .from("habits").select("id").eq("id", body.habit_id).eq("client_id", clientId).maybeSingle();
  if (!habit) return json({ error: "habit_not_found" }, 404);

  // Toggle by checking existing row
  const { data: existing } = await supabase
    .from("habit_logs").select("id, completed")
    .eq("habit_id", body.habit_id).eq("date", date).maybeSingle();
  if (existing) {
    if (body.completed === false) {
      await supabase.from("habit_logs").delete().eq("id", existing.id);
      return json({ removed: true }, 200);
    }
    return json({ already: true }, 200);
  }
  const { data, error } = await supabase
    .from("habit_logs")
    .insert({ habit_id: body.habit_id, client_id: clientId, date, completed: true })
    .select().single();
  if (error) return json({ error: error.message }, 500);
  return json({ log: data }, 200);
}

// --- Habit add / remove ----------------------------------------------------
// Client-created custom habits. name required. Optional icon, cadence (default
// 'daily'), target_per_week. coach_id null for client-self-added habits.
async function habitAdd(supabase: any, clientId: string, body: any) {
  const name = String(body.name ?? "").trim();
  if (!name) return json({ error: "name_required" }, 400);
  if (name.length > 60) return json({ error: "name_too_long" }, 400);
  const cadence = ["daily", "weekly"].includes(body.cadence) ? body.cadence : "daily";
  const icon = String(body.icon ?? "").trim().slice(0, 4) || null;
  const target = Number.isFinite(+body.target_per_week) ? Math.max(1, Math.min(7, +body.target_per_week)) : null;

  const { data, error } = await supabase
    .from("habits")
    .insert({ client_id: clientId, name, cadence, icon, target_per_week: target, is_active: true })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ habit: data }, 200);
}

async function habitRemove(supabase: any, clientId: string, body: any) {
  if (!body.habit_id) return json({ error: "habit_id_required" }, 400);
  // Soft-delete: flip is_active so historical logs survive for trends.
  const { error } = await supabase
    .from("habits")
    .update({ is_active: false })
    .eq("id", body.habit_id)
    .eq("client_id", clientId);
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true }, 200);
}

// --- PR goals -------------------------------------------------------------
async function prGoalAdd(supabase: any, clientId: string, body: any) {
  const exercise = String(body.exercise_name ?? "").trim();
  const targetDate = String(body.target_date ?? "").trim();
  if (!exercise) return json({ error: "exercise_name_required" }, 400);
  if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return json({ error: "target_date_required" }, 400);
  const weight = body.target_weight_lbs != null ? Number(body.target_weight_lbs) : null;
  const reps = body.target_reps != null ? parseInt(body.target_reps, 10) : null;
  if (weight == null && reps == null) return json({ error: "weight_or_reps_required" }, 400);
  const notes = body.notes ? String(body.notes).slice(0, 500) : null;

  const { data, error } = await supabase
    .from("pr_goals")
    .insert({
      client_id: clientId,
      exercise_name: exercise,
      target_weight_lbs: weight,
      target_reps: reps,
      target_date: targetDate,
      notes,
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ pr_goal: data }, 200);
}

async function prGoalRemove(supabase: any, clientId: string, body: any) {
  if (!body.id) return json({ error: "id_required" }, 400);
  const { error } = await supabase
    .from("pr_goals")
    .delete()
    .eq("id", body.id)
    .eq("client_id", clientId);
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true }, 200);
}

async function prGoalHit(supabase: any, clientId: string, body: any) {
  if (!body.id) return json({ error: "id_required" }, 400);
  const weight = body.achieved_weight_lbs != null ? Number(body.achieved_weight_lbs) : null;
  const reps = body.achieved_reps != null ? parseInt(body.achieved_reps, 10) : null;
  const { error } = await supabase
    .from("pr_goals")
    .update({
      achieved_at: new Date().toISOString(),
      achieved_weight_lbs: weight,
      achieved_reps: reps,
    })
    .eq("id", body.id)
    .eq("client_id", clientId);
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true }, 200);
}

// --- Water -----------------------------------------------------------------
async function water(supabase: any, clientId: string, body: any) {
  const today = new Date().toISOString().slice(0, 10);
  const glasses = Math.max(0, Math.min(20, parseInt(body.glasses, 10) || 0));
  const { data, error } = await supabase
    .from("water_logs")
    .upsert({ client_id: clientId, date: body.date ?? today, glasses, updated_at: new Date().toISOString() },
      { onConflict: "client_id,date" })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ log: data }, 200);
}

// --- Weight ----------------------------------------------------------------
async function weight(supabase: any, clientId: string, body: any) {
  const today = new Date().toISOString().slice(0, 10);
  const lbs = parseFloat(body.weight_lbs);
  if (!isFinite(lbs) || lbs < 30 || lbs > 800) return json({ error: "invalid_weight" }, 400);
  const { data, error } = await supabase
    .from("weight_logs")
    .upsert({ client_id: clientId, date: body.date ?? today, weight_lbs: lbs, notes: body.notes ?? null },
      { onConflict: "client_id,date" })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ log: data }, 200);
}

// --- Measurements -----------------------------------------------------------
async function measurements(supabase: any, clientId: string, body: any) {
  const today = new Date().toISOString().slice(0, 10);
  const fields = ["waist_in","hips_in","chest_in","arm_in","thigh_in","neck_in","bf_pct"];
  if (!fields.some((f) => body[f] != null)) return json({ error: "empty_measurements" }, 400);
  const row: any = { client_id: clientId, date: body.date ?? today, notes: body.notes ?? null };
  fields.forEach((f) => { if (body[f] != null) row[f] = body[f]; });
  const { data, error } = await supabase
    .from("body_measurements")
    .upsert(row, { onConflict: "client_id,date" })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ measurement: data }, 200);
}

// --- Steps ------------------------------------------------------------------
async function steps(supabase: any, clientId: string, body: any) {
  const today = new Date().toISOString().slice(0, 10);
  const stepCount = Math.max(0, Math.min(100000, parseInt(body.steps, 10) || 0));
  const { data, error } = await supabase
    .from("steps_logs")
    .upsert({
      client_id: clientId,
      date: body.date ?? today,
      steps: stepCount,
      source: body.source ?? "manual",
      updated_at: new Date().toISOString(),
    }, { onConflict: "client_id,date" })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ log: data }, 200);
}

// --- Progress photos --------------------------------------------------------
// Two-step: get signed upload URL, client uploads directly to Storage, then
// confirm so we record the storage_path.
async function photoUrl(supabase: any, clientId: string, body: any) {
  const angle = ["front","side_left","side_right","back","other"].includes(body.angle) ? body.angle : "front";
  const ext = (body.ext ?? "jpg").toLowerCase().replace(/[^a-z]/g, "").slice(0, 4) || "jpg";
  const path = `${clientId}/${angle}-${Date.now()}.${ext}`;
  const { data, error } = await supabase.storage
    .from("progress-photos")
    .createSignedUploadUrl(path);
  if (error) return json({ error: error.message }, 500);
  return json({ upload_url: data.signedUrl, storage_path: path, token: data.token }, 200);
}

async function photoConfirm(supabase: any, clientId: string, body: any) {
  if (!body.storage_path) return json({ error: "storage_path_required" }, 400);
  // Sanity: the path must start with this client's UUID
  if (!body.storage_path.startsWith(`${clientId}/`)) return json({ error: "path_mismatch" }, 403);
  const angle = ["front","side_left","side_right","back","other"].includes(body.angle) ? body.angle : "front";
  const { data, error } = await supabase
    .from("progress_photos")
    .insert({
      client_id: clientId,
      taken_at: body.taken_at ?? new Date().toISOString(),
      storage_path: body.storage_path,
      angle,
      shareable: !!body.shareable,
      notes: body.notes ?? null,
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ photo: data }, 200);
}
