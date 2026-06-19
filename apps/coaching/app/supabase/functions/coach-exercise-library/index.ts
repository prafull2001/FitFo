// Edge function: coach-exercise-library
//
// Lets a coach attach a demo video URL to each exercise in the library. The
// client app shows that video as a "Watch" link on the exercise (me-client
// joins exercise_library.video_url by lowercase name).
//
// Auth: X-Coach-Passcode (coachFromRequest). Demo coach is read-only.
//
// Actions (POST ?action=...):
//   list        -> { exercises: [{id, name, video_url, muscle_groups, is_global}] }
//   set-video   -> { id, video_url } updates that library row's video_url
//                  (empty string clears it). Returns { ok, exercise }.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { coachFromRequest } from "../_shared/auth.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const coach = await coachFromRequest(supabase, req);
  if (!coach) return json({ error: "unauthorized" }, 401);

  const url = new URL(req.url);
  const action = url.searchParams.get("action");
  let body: any = {};
  try { body = await req.json(); } catch {}

  if (action === "list") {
    const { data, error } = await supabase
      .from("exercise_library")
      .select("id, name, video_url, muscle_groups, is_global")
      .order("name", { ascending: true });
    if (error) { console.error("coach-exercise-library.list_failed", error.message); return json({ error: "list_failed" }, 500); }
    return json({ exercises: data ?? [] }, 200);
  }

  if (action === "set-video") {
    if (coach.handle === "demo") return json({ error: "demo_read_only" }, 403);
    const id = body.id;
    if (!id) return json({ error: "id_required" }, 400);
    let video = typeof body.video_url === "string" ? body.video_url.trim() : "";
    if (video.length > 500) return json({ error: "url_too_long" }, 400);
    if (video && !/^https?:\/\//i.test(video)) return json({ error: "invalid_url" }, 400);
    const { data, error } = await supabase
      .from("exercise_library")
      .update({ video_url: video || null })
      .eq("id", id)
      .select("id, name, video_url")
      .single();
    if (error) { console.error("coach-exercise-library.set_video_failed", error.message); return json({ error: "update_failed" }, 500); }
    return json({ ok: true, exercise: data }, 200);
  }

  return json({ error: "invalid_action" }, 400);
});
