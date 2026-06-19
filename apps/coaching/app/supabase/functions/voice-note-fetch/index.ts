// Edge function: voice-note-fetch
//
// Client requests a signed playback URL for a specific voice note. We:
//   1. Verify the client token
//   2. Confirm a delivery row exists for (voice_note_id, client_id)
//   3. Mint a 5-minute signed URL for the audio_path in the voice-notes bucket
//   4. Mark listened_at on first fetch (so the coach can see open rates later)
//
// Body: { voice_note_id }   OR   GET ?voice_note_id=...
//
// Returns: { audio_url, expires_in, caption, duration_sec, coach_name, delivered_at }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient } from "../_shared/auth.js";
import { logEvent } from "../_shared/events.js";

const SIGNED_URL_TTL_SEC = 300; // 5 min

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;
  const clientId = auth.clientId;

  let voiceNoteId: string | null = null;
  if (req.method === "POST") {
    try {
      const body = await req.json();
      voiceNoteId = body?.voice_note_id ?? null;
    } catch { /* fall through */ }
  } else {
    voiceNoteId = new URL(req.url).searchParams.get("voice_note_id");
  }
  if (!voiceNoteId) return json({ error: "voice_note_id_required" }, 400);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Verify delivery row exists for this client.
  const { data: delivery } = await supabase
    .from("voice_note_deliveries")
    .select("voice_note_id, delivered_at, listened_at")
    .eq("voice_note_id", voiceNoteId)
    .eq("client_id", clientId)
    .maybeSingle();
  if (!delivery) return json({ error: "not_found_or_not_yours" }, 404);

  // Fetch the voice note row for audio_path + metadata.
  const { data: vn } = await supabase
    .from("coach_voice_notes")
    .select(`id, audio_path, audio_mime, duration_sec, caption, coach_id,
             coach:coach_id(id, name, handle)`)
    .eq("id", voiceNoteId)
    .maybeSingle();
  if (!vn || !vn.audio_path) return json({ error: "audio_missing" }, 500);

  // Sign the URL.
  const { data: signed, error: sigErr } = await supabase.storage
    .from("voice-notes")
    .createSignedUrl(vn.audio_path, SIGNED_URL_TTL_SEC);
  if (sigErr || !signed) return json({ error: "sign_failed", detail: sigErr?.message }, 500);

  // First listen, stamp listened_at.
  if (!delivery.listened_at) {
    await supabase
      .from("voice_note_deliveries")
      .update({ listened_at: new Date().toISOString() })
      .eq("voice_note_id", voiceNoteId)
      .eq("client_id", clientId);
    await logEvent(supabase, "voice_note.listened", {
      client_id: clientId,
      coach_id: (vn as any).coach_id ?? null,
      props: { voice_note_id: voiceNoteId, first_listen: true },
    });
  }

  return json({
    audio_url: signed.signedUrl,
    expires_in: SIGNED_URL_TTL_SEC,
    caption: vn.caption,
    duration_sec: vn.duration_sec,
    coach_name: (vn as any).coach?.name ?? "Your coach",
    delivered_at: delivery.delivered_at,
  }, 200);
});
