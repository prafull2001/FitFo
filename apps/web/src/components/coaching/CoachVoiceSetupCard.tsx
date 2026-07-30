"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2, Mic, Play, Square, Trash2, Upload } from "lucide-react";

import {
  createCoachVoiceClone,
  deleteCoachVoiceClone,
  fetchCoachVoice,
  previewCoachVoice,
  type CoachVoiceStatus,
} from "@/lib/coachingApi";

import { DASHBOARD } from "./dashboard/dashboardTheme";

/** Script the coach reads so the clone hears varied pitch and pacing. */
const SAMPLE_SCRIPT =
  "Hey, it's your coach. Great work this week. I looked through your logs and " +
  "your squat depth is looking much better. Let's keep the same weights on " +
  "Monday, then push a little heavier on Thursday. If anything feels off in " +
  "your knees, message me and we'll adjust the plan.";

const PREVIEW_TEXT =
  "Hey! This is what your voice messages will sound like to your clients.";

/** Recording longer than this rarely improves an instant clone. */
const MAX_RECORD_SECONDS = 90;
const MIN_RECORD_SECONDS = 5;

const VOICE_ERRORS: Record<string, string> = {
  voice_not_configured:
    "Voice messages aren't enabled on this server yet. Ask an admin to set ELEVENLABS_API_KEY.",
  elevenlabs_unauthorized:
    "The ElevenLabs API key was rejected. Ask an admin to check the key.",
  elevenlabs_rate_limited: "ElevenLabs is rate limiting right now. Try again shortly.",
  no_samples: "Record or upload at least one clip first.",
  too_many_samples: "Use 5 clips or fewer.",
  sample_too_large: "One of those clips is too big. Keep each under 10 MB.",
  samples_too_large: "Those clips are too big together. Keep the total under 25 MB.",
  unsupported_sample_type: "Use an MP3, M4A, WAV, or MP4 file.",
  no_voice_clone: "Set up your voice first.",
  text_too_long: "That message is too long to send as audio.",
};

export function formatVoiceError(error: unknown): string {
  const raw =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "Something went wrong.";
  if (VOICE_ERRORS[raw]) return VOICE_ERRORS[raw];
  if (raw.startsWith("elevenlabs_quota")) {
    return "Your ElevenLabs plan is out of credits, or voice cloning isn't included in it. Instant voice cloning needs a paid ElevenLabs plan.";
  }
  if (raw.startsWith("elevenlabs_")) {
    return "ElevenLabs couldn't process that. Try again in a moment.";
  }
  return raw;
}

function formatSeconds(total: number): string {
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

type Sample = { file: File; label: string; seconds: number | null };

/**
 * One-time voice-clone setup: record (or upload) a couple of clips, send them
 * to ElevenLabs, then preview the result before using it with clients.
 */
export function CoachVoiceSetupCard() {
  const [status, setStatus] = useState<CoachVoiceStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState<"clone" | "preview" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await fetchCoachVoice());
    } catch (err) {
      setError(formatVoiceError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const stopTimer = useCallback(() => {
    if (timerRef.current != null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopTimer();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      recorder?.stream.getTracks().forEach((track) => track.stop());
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, [stopTimer]);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }, []);

  const startRecording = useCallback(async () => {
    setError(null);
    setNotice(null);
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("This browser can't record audio. Upload a clip instead.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError("Microphone access was blocked. Allow it, or upload a clip instead.");
      return;
    }

    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;
    chunksRef.current = [];
    startedAtRef.current = Date.now();

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      stopTimer();
      setRecording(false);
      stream.getTracks().forEach((track) => track.stop());
      const seconds = Math.round((Date.now() - startedAtRef.current) / 1000);
      const blob = new Blob(chunksRef.current, {
        type: recorder.mimeType || "audio/webm",
      });
      chunksRef.current = [];
      if (seconds < MIN_RECORD_SECONDS) {
        setError(`That clip was too short. Read for at least ${MIN_RECORD_SECONDS} seconds.`);
        return;
      }
      const extension = blob.type.includes("mp4") ? "mp4" : "webm";
      const file = new File([blob], `voice-sample-${Date.now()}.${extension}`, {
        type: blob.type,
      });
      setSamples((prev) => [
        ...prev,
        { file, label: `Recording ${prev.length + 1}`, seconds },
      ]);
    };

    recorder.start();
    setRecording(true);
    setElapsed(0);
    timerRef.current = window.setInterval(() => {
      const seconds = Math.round((Date.now() - startedAtRef.current) / 1000);
      setElapsed(seconds);
      if (seconds >= MAX_RECORD_SECONDS) stopRecording();
    }, 250);
  }, [stopRecording, stopTimer]);

  const addFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList?.length) {
        setError("No files were selected. Pick an MP3, M4A, WAV, or MP4 clip.");
        return;
      }
      setError(null);
      setNotice(null);
      const max = status?.max_samples ?? 5;
      const picked = Array.from(fileList);
      setSamples((prev) => {
        const next = [...prev];
        const room = Math.max(0, max - next.length);
        const accepted: Sample[] = [];
        let skippedUnsupported = 0;
        let skippedOversize = 0;
        for (const file of picked) {
          if (accepted.length >= room) break;
          const name = (file.name || "").toLowerCase();
          const type = (file.type || "").toLowerCase();
          const looksAudio =
            type.startsWith("audio/") ||
            type === "video/mp4" ||
            type === "video/quicktime" ||
            type === "application/octet-stream" ||
            type === "" ||
            /\.(mp3|m4a|mp4|wav|webm|ogg|mov)$/i.test(name);
          if (!looksAudio) {
            skippedUnsupported += 1;
            continue;
          }
          if (file.size > 10 * 1024 * 1024) {
            skippedOversize += 1;
            continue;
          }
          accepted.push({
            file,
            label: file.name || `Clip ${next.length + accepted.length + 1}`,
            seconds: null,
          });
        }
        const added = accepted.length;
        if (added === 0 && skippedUnsupported > 0) {
          setError("Those files weren't audio. Use MP3, M4A, WAV, or MP4.");
        } else if (added === 0 && skippedOversize > 0) {
          setError("Those clips were over 10 MB. Keep each under 10 MB.");
        } else if (skippedUnsupported > 0 || skippedOversize > 0) {
          setError("Some clips were skipped (wrong type or over 10 MB).");
          setNotice(added === 1 ? "1 clip added." : `${added} clips added.`);
        } else if (added > 0) {
          setNotice(
            added === 1
              ? "Clip added. Create your voice when you're ready."
              : `${added} clips added. Create your voice when you're ready.`,
          );
        }
        return added > 0 ? [...next, ...accepted] : next;
      });
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    [status?.max_samples],
  );

  const submitClone = useCallback(async () => {
    if (!samples.length) {
      setError("Record or upload at least one clip first.");
      return;
    }
    setBusy("clone");
    setError(null);
    setNotice(null);
    try {
      const next = await createCoachVoiceClone(samples.map((s) => s.file));
      setStatus(next);
      setSamples([]);
      setNotice(
        next.needs_verification
          ? "Voice created. ElevenLabs still needs to verify it before you can send messages."
          : "Your voice is ready. Preview it below, then start sending voice messages.",
      );
    } catch (err) {
      setError(formatVoiceError(err));
    } finally {
      setBusy(null);
    }
  }, [samples]);

  const playPreview = useCallback(async () => {
    setBusy("preview");
    setError(null);
    try {
      const blob = await previewCoachVoice(PREVIEW_TEXT);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      const audio = previewAudioRef.current ?? new Audio();
      previewAudioRef.current = audio;
      audio.src = url;
      await audio.play();
    } catch (err) {
      setError(formatVoiceError(err));
    } finally {
      setBusy(null);
    }
  }, []);

  const removeVoice = useCallback(async () => {
    if (!window.confirm("Delete your cloned voice? You can record a new one anytime.")) {
      return;
    }
    setBusy("delete");
    setError(null);
    setNotice(null);
    try {
      setStatus(await deleteCoachVoiceClone());
      setNotice("Voice deleted.");
    } catch (err) {
      setError(formatVoiceError(err));
    } finally {
      setBusy(null);
    }
  }, []);

  if (loading) {
    return (
      <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
        Loading voice settings…
      </p>
    );
  }

  if (status && !status.configured) {
    const providerOk = status.provider_configured === true;
    const schemaOk = status.schema_ready !== false;
    const knowsProvider =
      typeof status.provider_configured === "boolean" ||
      typeof status.schema_ready === "boolean";
    let message: ReactNode;
    if (knowsProvider && providerOk && !schemaOk) {
      message = (
        <>
          Your ElevenLabs key is set, but the database still needs migration{" "}
          <code className="rounded bg-white/10 px-1 py-0.5">
            sql/209_coaching_coach_voice.sql
          </code>
          . Apply that on the coaching Supabase, then refresh this page.
        </>
      );
    } else if (knowsProvider && !providerOk && schemaOk) {
      message = (
        <>
          Voice messages aren&apos;t enabled on this server yet. An admin needs to set{" "}
          <code className="rounded bg-white/10 px-1 py-0.5">ELEVENLABS_API_KEY</code>{" "}
          on the API host before you can clone your voice.
        </>
      );
    } else {
      message = (
        <>
          Voice messages aren&apos;t ready yet. An admin needs to set{" "}
          <code className="rounded bg-white/10 px-1 py-0.5">ELEVENLABS_API_KEY</code>{" "}
          and apply{" "}
          <code className="rounded bg-white/10 px-1 py-0.5">
            sql/209_coaching_coach_voice.sql
          </code>
          .
        </>
      );
    }
    return (
      <p className="text-[13px] leading-snug" style={{ color: DASHBOARD.textMuted }}>
        {message}
      </p>
    );
  }

  const maxSamples = status?.max_samples ?? 5;
  const atSampleLimit = samples.length >= maxSamples;
  const canCreate = samples.length > 0 && busy === null && !recording;

  const body = (
    <div className="space-y-5">
      {status?.has_voice ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3.5"
          style={{ background: DASHBOARD.elevated }}
        >
          <div className="min-w-0">
            <p className="text-[14px] font-bold" style={{ color: DASHBOARD.text }}>
              {status.voice_name || "Your voice"}
            </p>
            <p className="mt-0.5 text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
              {status.needs_verification
                ? "Pending verification at ElevenLabs"
                : "Ready. Use the mic in any client thread."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={playPreview}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
              style={{ background: DASHBOARD.accent }}
            >
              {busy === "preview" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Play size={14} />
              )}
              Preview
            </button>
            <button
              type="button"
              onClick={removeVoice}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-semibold transition hover:bg-white/5 disabled:opacity-50"
              style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textMuted }}
            >
              {busy === "delete" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Trash2 size={14} />
              )}
              Delete
            </button>
          </div>
        </div>
      ) : null}

      <div className="space-y-3">
        <div>
          <p className="text-[14px] font-bold" style={{ color: DASHBOARD.text }}>
            {status?.has_voice ? "Replace your voice" : "Record your voice"}
          </p>
          <p className="mt-1 text-[13px] leading-snug" style={{ color: DASHBOARD.textMuted }}>
            Read the script in a quiet room, in the tone you&apos;d use with a client.
            About 30 to 90 seconds is plenty.
          </p>
        </div>

        <p
          className="rounded-xl px-4 py-3.5 text-[13px] leading-relaxed"
          style={{
            background: DASHBOARD.elevated,
            color: DASHBOARD.textSecondary,
          }}
        >
          {SAMPLE_SCRIPT}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={recording ? stopRecording : startRecording}
            disabled={busy !== null || (atSampleLimit && !recording)}
            className="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-[13px] font-bold transition disabled:opacity-50"
            style={{
              background: recording ? DASHBOARD.red : DASHBOARD.accent,
              color: recording ? "#fff" : "#000",
            }}
          >
            {recording ? <Square size={15} /> : <Mic size={15} />}
            {recording ? `Stop (${formatSeconds(elapsed)})` : "Record"}
          </button>

          <label
            className={`relative inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-[13px] font-semibold transition ${
              busy !== null || recording || atSampleLimit
                ? "cursor-not-allowed opacity-50"
                : "cursor-pointer hover:bg-white/5"
            }`}
            style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.text }}
          >
            <Upload size={15} />
            Upload clip
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,audio/mpeg,audio/mp4,audio/m4a,audio/wav,audio/webm,video/mp4,video/quicktime,.mp3,.m4a,.mp4,.wav,.webm,.ogg,.mov"
              multiple
              disabled={busy !== null || recording || atSampleLimit}
              className="absolute inset-0 cursor-pointer opacity-0"
              onChange={(event) => addFiles(event.target.files)}
            />
          </label>

          <span className="ml-auto text-[12px]" style={{ color: DASHBOARD.textMuted }}>
            {samples.length}/{maxSamples}
          </span>
        </div>

        {samples.length > 0 ? (
          <ul className="space-y-1.5">
            {samples.map((sample, index) => (
              <li
                key={`${sample.label}-${index}`}
                className="flex items-center justify-between gap-3 rounded-lg px-3 py-2"
                style={{ background: DASHBOARD.elevated }}
              >
                <span
                  className="min-w-0 truncate text-[12.5px]"
                  style={{ color: DASHBOARD.textSecondary }}
                >
                  {sample.label}
                  {sample.seconds != null ? ` · ${formatSeconds(sample.seconds)}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSamples((prev) => prev.filter((_, i) => i !== index))
                  }
                  disabled={busy !== null}
                  className="shrink-0 text-[12px] font-semibold transition hover:underline disabled:opacity-50"
                  style={{ color: DASHBOARD.accentSoft }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <button
          type="button"
          onClick={submitClone}
          disabled={!canCreate}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-[13px] font-bold transition disabled:opacity-40"
          style={{
            background: canCreate ? DASHBOARD.accent : DASHBOARD.elevated,
            color: canCreate ? "#000" : DASHBOARD.textMuted,
          }}
        >
          {busy === "clone" ? <Loader2 size={15} className="animate-spin" /> : null}
          {busy === "clone"
            ? "Cloning your voice…"
            : status?.has_voice
              ? "Replace my voice"
              : "Create my voice"}
        </button>
      </div>

      {error ? <p className="text-[12.5px] leading-snug text-red-400">{error}</p> : null}
      {notice ? (
        <p className="text-[12.5px] leading-snug" style={{ color: DASHBOARD.accentSoft }}>
          {notice}
        </p>
      ) : null}

      <p className="text-[11.5px] leading-snug" style={{ color: DASHBOARD.textMuted }}>
        Only clone your own voice. Clips go to ElevenLabs to build the model and aren&apos;t
        stored by FitFo.
      </p>
    </div>
  );

  return body;
}
