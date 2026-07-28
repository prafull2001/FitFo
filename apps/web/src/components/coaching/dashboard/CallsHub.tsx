"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  Link2,
  Loader2,
  Megaphone,
  Plus,
  RotateCcw,
  Users,
  User,
  Video,
  X,
} from "lucide-react";

import { CoachPrivateCallOverlay } from "@/components/calls/CoachPrivateCallOverlay";
import {
  createCoachLiveSession,
  fetchCohort,
  fetchCoachLiveCallNotes,
  fetchCoachLiveSessions,
  processCoachLiveNotes,
  reannounceCoachLiveSession,
  updateCoachLiveSession,
  type CohortClient,
  type CoachLiveCallNotes,
  type CoachLiveSession,
} from "@/lib/coachingApi";
import { DASHBOARD } from "./dashboardTheme";

type AnnounceAudience = "community" | "app";
type Modal = "start" | "pickClient" | "schedule" | null;

/** Shared with CallsPanel studio — keep hub / modals / studio visually one system. */
const cardStyle = {
  borderColor: DASHBOARD.border,
  background: DASHBOARD.card,
} as const;

const inputStyle = {
  borderColor: DASHBOARD.borderStrong,
  background: DASHBOARD.cardAlt,
  color: DASHBOARD.text,
} as const;

const iconChipStyle = {
  background: DASHBOARD.grayBg,
  color: DASHBOARD.textSecondary,
} as const;

const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-[9px] px-5 py-2.5 text-[14px] font-bold text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";
const btnGhost =
  "inline-flex items-center justify-center gap-1.5 rounded-[9px] border px-3.5 py-2 text-[13px] font-bold transition disabled:opacity-50";
const btnIcon =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] transition hover:bg-white/10";
const sectionHeading = "m-0 text-[15px] font-bold tracking-tight";
const fieldLabel =
  "mb-2 block text-[12px] font-bold uppercase tracking-[0.1em]";
const eyebrow =
  "mb-3 text-[12px] font-bold uppercase tracking-[0.1em]";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalInputValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultStartLocal(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  return toLocalInputValue(d);
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatWhenShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function clientDisplayName(c: CohortClient): string {
  return (c.preferred_name || c.name || c.username || "Client").trim() || "Client";
}

function clientFirstName(c: CohortClient): string {
  const full = clientDisplayName(c);
  return full.split(/\s+/)[0] || full;
}

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function isOneOnOneEligible(c: CohortClient): boolean {
  if (!c.profile_id) return false;
  if ((c.client_type || "").toLowerCase() === "community") return false;
  const status = (c.status || "").toLowerCase();
  if (status === "paused" || status === "churned" || status === "inactive") return false;
  return true;
}

function pickUpcomingScheduled(sessions: CoachLiveSession[]): CoachLiveSession[] {
  const now = Date.now();
  return sessions
    .filter((s) => (s.status || "").toLowerCase() === "scheduled")
    .map((s) => {
      const at = s.scheduled_start_at ? new Date(s.scheduled_start_at).getTime() : NaN;
      return { s, at };
    })
    .filter((x) => Number.isFinite(x.at) && x.at >= now - 60_000)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.s);
}

/** Extract a live session UUID from raw paste (UUID or URL containing one). */
export function parseLiveSessionId(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const m = t.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  );
  return m?.[0] ?? null;
}

function notesStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "transcribing":
      return "Transcribing…";
    case "cleaning":
      return "Cleaning notes…";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    default:
      return "No notes yet";
  }
}

type Props = {
  coachId: string;
  notesRefreshKey: number;
  /** Currently live community room the coach can join as co-host. */
  liveRoomId: string | null;
  liveTitle?: string | null;
  joinBusy?: boolean;
  /** Open live studio (title / public / HD) without going live yet. */
  onOpenCommunityStudio: (opts?: { title?: string; isPublic?: boolean }) => void;
  onJoinCurrentLive: () => void;
  onJoinSessionById: (sessionId: string) => void;
};

export function CallsHub({
  coachId: _coachId,
  notesRefreshKey,
  liveRoomId,
  liveTitle,
  joinBusy = false,
  onOpenCommunityStudio,
  onJoinCurrentLive,
  onJoinSessionById,
}: Props) {
  const [modal, setModal] = useState<Modal>(null);
  const [joinCode, setJoinCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const [scheduled, setScheduled] = useState<CoachLiveSession[]>([]);
  const [scheduledLoading, setScheduledLoading] = useState(true);
  const [schedActionId, setSchedActionId] = useState<string | null>(null);
  const [reannounceNote, setReannounceNote] = useState<string | null>(null);

  const [recent, setRecent] = useState<CoachLiveCallNotes[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);
  const [notesBusyId, setNotesBusyId] = useState<string | null>(null);

  const [people, setPeople] = useState<CohortClient[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(true);
  const [pickQuery, setPickQuery] = useState("");

  const [privateClient, setPrivateClient] = useState<CohortClient | null>(null);

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [schedTitle, setSchedTitle] = useState("Community call");
  const [schedWhen, setSchedWhen] = useState(defaultStartLocal);
  const [schedAudience, setSchedAudience] = useState<AnnounceAudience>("community");
  const [schedSaving, setSchedSaving] = useState(false);
  const [schedError, setSchedError] = useState<string | null>(null);

  const loadScheduled = useCallback(async () => {
    try {
      const payload = await fetchCoachLiveSessions();
      setScheduled(pickUpcomingScheduled(payload.sessions ?? []));
    } catch {
      setScheduled([]);
    } finally {
      setScheduledLoading(false);
    }
  }, []);

  const loadRecent = useCallback(async () => {
    setRecentError(null);
    try {
      const data = await fetchCoachLiveCallNotes(12);
      setRecent(data.sessions || []);
    } catch (err) {
      setRecentError(err instanceof Error ? err.message : "Could not load recent calls.");
    } finally {
      setRecentLoading(false);
    }
  }, []);

  const loadPeople = useCallback(async () => {
    try {
      const page = await fetchCohort({ limit: 100, offset: 0, with_leads: false });
      setPeople((page.clients ?? []).filter(isOneOnOneEligible));
    } catch {
      setPeople([]);
    } finally {
      setPeopleLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadScheduled();
    void loadRecent();
    void loadPeople();
  }, [loadScheduled, loadRecent, loadPeople]);

  useEffect(() => {
    void loadRecent();
  }, [notesRefreshKey, loadRecent]);

  useEffect(() => {
    const pending = recent.some((s) =>
      ["queued", "transcribing", "cleaning"].includes(String(s.transcript_status || "")),
    );
    if (!pending) return;
    const id = window.setInterval(() => void loadRecent(), 8000);
    return () => window.clearInterval(id);
  }, [recent, loadRecent]);

  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal]);

  const filteredPeople = useMemo(() => {
    const q = pickQuery.trim().toLowerCase();
    if (!q) return people;
    return people.filter((c) => {
      const hay = [
        c.name,
        c.preferred_name,
        c.username,
        c.email,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [people, pickQuery]);

  const peoplePreview = useMemo(() => people.slice(0, 9), [people]);

  const closeModal = () => setModal(null);

  const openPrivateCall = (client: CohortClient) => {
    setPrivateClient(client);
    setModal(null);
    setPickQuery("");
  };

  const handleJoinSubmit = () => {
    setJoinError(null);
    if (liveRoomId) {
      onJoinCurrentLive();
      return;
    }
    const id = parseLiveSessionId(joinCode);
    if (!id) {
      setJoinError("Paste a live session link or ID.");
      return;
    }
    onJoinSessionById(id);
  };

  const openScheduleCreate = () => {
    setEditingSessionId(null);
    setSchedTitle("Community call");
    setSchedWhen(defaultStartLocal());
    setSchedAudience("community");
    setSchedError(null);
    setModal("schedule");
  };

  const openScheduleEdit = (item: CoachLiveSession) => {
    setEditingSessionId(item.id);
    setSchedTitle(item.title?.trim() || "Community call");
    setSchedWhen(
      item.scheduled_start_at
        ? toLocalInputValue(new Date(item.scheduled_start_at))
        : defaultStartLocal(),
    );
    setSchedAudience(item.is_public ? "app" : "community");
    setSchedError(null);
    setModal("schedule");
  };

  const scheduleCall = async () => {
    const start = new Date(schedWhen);
    if (Number.isNaN(start.getTime())) {
      setSchedError("Pick a valid date and time.");
      return;
    }
    if (start.getTime() < Date.now() - 60_000) {
      setSchedError("Pick a time in the future.");
      return;
    }
    const cleanTitle = schedTitle.trim() || "Community call";
    const isPublic = schedAudience === "app";
    setSchedSaving(true);
    setSchedError(null);
    try {
      if (editingSessionId) {
        await updateCoachLiveSession(editingSessionId, {
          title: cleanTitle,
          scheduled_start_at: start.toISOString(),
          status: "scheduled",
          is_public: isPublic,
        });
      } else {
        await createCoachLiveSession({
          title: cleanTitle,
          scheduled_start_at: start.toISOString(),
          is_public: isPublic,
        });
      }
      setModal(null);
      setEditingSessionId(null);
      setSchedTitle("Community call");
      setSchedWhen(defaultStartLocal());
      setSchedAudience("community");
      setScheduledLoading(true);
      await loadScheduled();
    } catch (err) {
      setSchedError(err instanceof Error ? err.message : "Could not schedule the call.");
    } finally {
      setSchedSaving(false);
    }
  };

  const cancelScheduled = async (item: CoachLiveSession) => {
    if (
      !window.confirm(
        "Cancel this upcoming call? It will no longer show for the selected audience.",
      )
    ) {
      return;
    }
    setSchedActionId(item.id);
    try {
      await updateCoachLiveSession(item.id, { status: "cancelled" });
      await loadScheduled();
    } catch (err) {
      setSchedError(err instanceof Error ? err.message : "Could not cancel the call.");
    } finally {
      setSchedActionId(null);
    }
  };

  const reannounceScheduled = async (item: CoachLiveSession) => {
    setSchedActionId(item.id);
    setReannounceNote(null);
    try {
      const result = await reannounceCoachLiveSession(item.id);
      const n = result.recipients ?? result.tokens ?? 0;
      const scope = result.is_public ? "FitFo users" : "community clients";
      setReannounceNote(`Sent to ${n} ${scope}`);
      window.setTimeout(() => setReannounceNote(null), 4000);
    } catch (err) {
      setSchedError(err instanceof Error ? err.message : "Could not reannounce the call.");
    } finally {
      setSchedActionId(null);
    }
  };

  const retryNotes = async (sessionId: string) => {
    setNotesBusyId(sessionId);
    try {
      await processCoachLiveNotes(sessionId);
      await loadRecent();
    } catch (err) {
      setRecentError(err instanceof Error ? err.message : "Could not reprocess notes.");
    } finally {
      setNotesBusyId(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1180px] pb-16">
      {privateClient ? (
        <CoachPrivateCallOverlay
          clientId={privateClient.id}
          open
          peerLabel={clientDisplayName(privateClient)}
          cohortClient={privateClient}
          onClose={() => setPrivateClient(null)}
        />
      ) : null}

      {/* Hero + Join */}
      <div className="mb-8 flex flex-wrap gap-5">
        <div
          className="relative min-w-[280px] flex-1 overflow-hidden rounded-2xl border p-7 sm:p-8"
          style={{
            ...cardStyle,
            backgroundImage:
              "radial-gradient(115% 120% at 100% 0%, rgba(255,90,20,0.16) 0%, rgba(255,90,20,0) 48%)",
          }}
        >
          <p className={eyebrow} style={{ color: DASHBOARD.textFaint }}>
            Ready when you are
          </p>
          <h1
            className="m-0 mb-2.5 text-[28px] font-bold leading-tight tracking-tight sm:text-[32px]"
            style={{ color: DASHBOARD.text }}
          >
            Start a call
          </h1>
          <p
            className="mb-6 max-w-[340px] text-[14px] leading-relaxed"
            style={{ color: DASHBOARD.textSecondary }}
          >
            One-on-one with a client, or live with your whole community.
          </p>
          <button
            type="button"
            onClick={() => setModal("start")}
            className={btnPrimary}
            style={{ background: DASHBOARD.accent }}
          >
            <Video size={16} />
            Start a call
          </button>
        </div>

        <div
          className="flex min-w-[260px] flex-1 flex-col rounded-2xl border p-6 sm:p-7"
          style={cardStyle}
        >
          <div
            className="mb-auto flex h-10 w-10 items-center justify-center rounded-xl"
            style={iconChipStyle}
          >
            <Link2 size={18} />
          </div>
          <h2 className="mt-5 mb-1 text-[18px] font-bold tracking-tight" style={{ color: DASHBOARD.text }}>
            Join a call
          </h2>
          <p className="mb-4 text-[13.5px] leading-snug" style={{ color: DASHBOARD.textSecondary }}>
            {liveRoomId
              ? liveTitle
                ? `“${liveTitle}” is live — join as co-host.`
                : "A community live is in progress — join as co-host."
              : "Have a session link or ID?"}
          </p>
          {liveRoomId ? (
            <button
              type="button"
              disabled={joinBusy}
              onClick={() => onJoinCurrentLive()}
              className={`${btnPrimary} self-start`}
              style={{ background: DASHBOARD.accent }}
            >
              {joinBusy ? <Loader2 size={16} className="animate-spin" /> : <Video size={16} />}
              Join live
            </button>
          ) : (
            <div className="flex gap-2.5">
              <input
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value);
                  setJoinError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleJoinSubmit();
                }}
                placeholder="Enter code"
                className="h-11 min-w-0 flex-1 rounded-[9px] border px-3.5 text-[14px] outline-none placeholder:text-[#71717a]"
                style={inputStyle}
              />
              <button
                type="button"
                disabled={joinBusy || !joinCode.trim()}
                onClick={handleJoinSubmit}
                className={`${btnPrimary} shrink-0`}
                style={{ background: DASHBOARD.accent }}
              >
                {joinBusy ? <Loader2 size={16} className="animate-spin" /> : "Join"}
              </button>
            </div>
          )}
          {joinError ? <p className="mt-2 text-[13px] text-red-300">{joinError}</p> : null}
        </div>
      </div>

      {/* Up next */}
      <section className="mb-8">
        <div className="mb-3.5 flex items-center justify-between gap-3">
          <h3 className={sectionHeading} style={{ color: DASHBOARD.text }}>
            Up next
          </h3>
          <button
            type="button"
            onClick={openScheduleCreate}
            className={btnGhost}
            style={{
              borderColor: DASHBOARD.borderStrong,
              background: DASHBOARD.elevated,
              color: DASHBOARD.textSecondary,
            }}
          >
            <Plus size={15} />
            Schedule
          </button>
        </div>

        {schedError && !modal ? (
          <p className="mb-3 text-sm text-red-300">{schedError}</p>
        ) : null}
        {reannounceNote ? (
          <p className="mb-3 text-sm font-semibold" style={{ color: DASHBOARD.green }}>
            {reannounceNote}
          </p>
        ) : null}

        {scheduledLoading ? (
          <p className="text-sm" style={{ color: DASHBOARD.textMuted }}>
            Loading upcoming…
          </p>
        ) : scheduled.length === 0 ? (
          <div
            className="rounded-2xl border px-5 py-6 text-sm"
            style={{ ...cardStyle, color: DASHBOARD.textMuted }}
          >
            Nothing scheduled. Announce a community call so clients know when you&apos;re live.
          </div>
        ) : (
          <div className="flex flex-wrap gap-3.5">
            {scheduled.map((item) => {
              const busy = schedActionId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex min-w-[230px] flex-1 flex-col gap-3.5 rounded-2xl border p-5"
                  style={cardStyle}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl"
                      style={iconChipStyle}
                    >
                      <Users size={17} />
                    </span>
                    <span className="text-[13px] font-medium" style={{ color: DASHBOARD.textSecondary }}>
                      {formatWhen(item.scheduled_start_at)}
                    </span>
                  </div>
                  <div>
                    <div className="mb-0.5 text-[15px] font-bold tracking-tight" style={{ color: DASHBOARD.text }}>
                      {item.title?.trim() || "Community call"}
                    </div>
                    <div className="text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
                      {item.is_public ? "Whole app" : "Community"} · Live session
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCommunityStudio({
                          title: item.title?.trim() || "Community call",
                          isPublic: Boolean(item.is_public),
                        })
                      }
                      className={btnPrimary}
                      style={{ background: DASHBOARD.accent }}
                    >
                      <Video size={14} />
                      Start
                    </button>
                    <button
                      type="button"
                      onClick={() => openScheduleEdit(item)}
                      className={btnGhost}
                      style={{
                        borderColor: DASHBOARD.borderStrong,
                        background: DASHBOARD.elevated,
                        color: DASHBOARD.text,
                      }}
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void reannounceScheduled(item)}
                      className={btnGhost}
                      style={{
                        borderColor: "rgba(255,90,20,0.45)",
                        background: DASHBOARD.accentMutedBg,
                        color: DASHBOARD.accentSoft,
                      }}
                    >
                      {busy ? <Loader2 size={14} className="animate-spin" /> : <Megaphone size={14} />}
                      Reannounce
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void cancelScheduled(item)}
                      className={btnGhost}
                      style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.red }}
                    >
                      <X size={14} />
                      Cancel
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent + People */}
      <div className="flex flex-wrap gap-5">
        <section
          className="min-w-[280px] flex-[1_1_470px] rounded-2xl border px-5 pb-2 pt-5 sm:px-6 sm:pt-6"
          style={cardStyle}
        >
          <div className="mb-1 flex items-center justify-between gap-2">
            <h3 className={sectionHeading} style={{ color: DASHBOARD.text }}>
              Recent
            </h3>
            <button
              type="button"
              onClick={() => {
                setRecentLoading(true);
                void loadRecent();
              }}
              className="rounded-[9px] border px-2.5 py-1 text-[11px] font-bold"
              style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
            >
              Refresh
            </button>
          </div>
          <p className="mb-3 text-[12.5px] leading-relaxed" style={{ color: DASHBOARD.textMuted }}>
            Mic recording from live is transcribed and cleaned for a quick summary.
          </p>
          {recentLoading && recent.length === 0 ? (
            <p className="py-6 text-sm" style={{ color: DASHBOARD.textMuted }}>
              Loading…
            </p>
          ) : null}
          {recentError ? <p className="mb-2 text-sm text-red-300">{recentError}</p> : null}
          {!recentLoading && recent.length === 0 ? (
            <p className="py-6 text-sm" style={{ color: DASHBOARD.textMuted }}>
              Ended lives show up here with summaries.
            </p>
          ) : null}
          <div>
            {recent.map((session) => {
              const open = expandedNoteId === session.id;
              const status = String(session.transcript_status || "none");
              const when = session.ended_at || session.started_at || session.created_at;
              return (
                <div
                  key={session.id}
                  className="border-b py-3.5"
                  style={{ borderColor: DASHBOARD.borderSubtle }}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={iconChipStyle}
                    >
                      <Video size={17} />
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpandedNoteId(open ? null : session.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-[14px] font-bold" style={{ color: DASHBOARD.text }}>
                        {session.title || "Live coaching"}
                      </p>
                      <p className="mt-0.5 text-[12px]" style={{ color: DASHBOARD.textFaint }}>
                        {formatWhenShort(when)} · {notesStatusLabel(status)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCommunityStudio({
                          title: session.title?.trim() || "Live coaching",
                          isPublic: Boolean(session.is_public),
                        })
                      }
                      className={btnGhost}
                      style={{
                        borderColor: DASHBOARD.borderStrong,
                        background: DASHBOARD.elevated,
                        color: DASHBOARD.textSecondary,
                      }}
                    >
                      <RotateCcw size={13} />
                      Again
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 pl-[52px]">
                    {session.replay_url ? (
                      <a
                        href={session.replay_url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-[9px] border px-2.5 py-1 text-[11px] font-bold"
                        style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.accentSoft }}
                      >
                        Video library
                      </a>
                    ) : null}
                    {session.recording_url ? (
                      <a
                        href={session.recording_url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-[9px] border px-2.5 py-1 text-[11px] font-bold"
                        style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
                      >
                        Audio
                      </a>
                    ) : null}
                    {(status === "failed" || status === "none") &&
                    (session.recording_url || session.replay_url) ? (
                      <button
                        type="button"
                        disabled={notesBusyId === session.id}
                        onClick={() => void retryNotes(session.id)}
                        className="rounded-[9px] px-2.5 py-1 text-[11px] font-bold text-black disabled:opacity-50"
                        style={{ background: DASHBOARD.accent }}
                      >
                        {notesBusyId === session.id ? "…" : "Generate notes"}
                      </button>
                    ) : null}
                  </div>
                  {session.transcript_summary && !open ? (
                    <p
                      className="mt-2 line-clamp-2 pl-[52px] text-[12px] leading-relaxed"
                      style={{ color: DASHBOARD.textSecondary }}
                    >
                      {session.transcript_summary}
                    </p>
                  ) : null}
                  {open ? (
                    <div
                      className="mt-3 space-y-3 border-t pt-3 pl-[52px]"
                      style={{ borderColor: DASHBOARD.borderSubtle }}
                    >
                      {session.transcript_error ? (
                        <p className="text-xs text-red-300">{session.transcript_error}</p>
                      ) : null}
                      {session.transcript_summary ? (
                        <div>
                          <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                            Summary
                          </p>
                          <p className="text-sm leading-relaxed" style={{ color: DASHBOARD.text }}>
                            {session.transcript_summary}
                          </p>
                        </div>
                      ) : null}
                      {(session.transcript_key_points || []).length ? (
                        <div>
                          <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                            Key points
                          </p>
                          <ul
                            className="list-disc space-y-1 pl-4 text-sm"
                            style={{ color: DASHBOARD.textSecondary }}
                          >
                            {(session.transcript_key_points || []).map((point) => (
                              <li key={point}>{point}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {(session.transcript_action_items || []).length ? (
                        <div>
                          <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                            Action items
                          </p>
                          <ul
                            className="list-disc space-y-1 pl-4 text-sm"
                            style={{ color: DASHBOARD.textSecondary }}
                          >
                            {(session.transcript_action_items || []).map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {session.transcript_clean ? (
                        <div>
                          <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                            Cleaned transcript
                          </p>
                          <p
                            className="max-h-56 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed"
                            style={{ color: DASHBOARD.textSecondary }}
                          >
                            {session.transcript_clean}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>

        <section
          className="min-w-[240px] flex-[1_1_300px] rounded-2xl border p-5 sm:p-6"
          style={cardStyle}
        >
          <h3 className={sectionHeading} style={{ color: DASHBOARD.text }}>
            People
          </h3>
          {peopleLoading ? (
            <p className="mt-5 text-sm" style={{ color: DASHBOARD.textMuted }}>
              Loading…
            </p>
          ) : peoplePreview.length === 0 ? (
            <p className="mt-5 text-sm" style={{ color: DASHBOARD.textMuted }}>
              Linked 1:1 clients appear here for a quick call.
            </p>
          ) : (
            <>
              <div className="mt-5 grid grid-cols-3 gap-x-1.5 gap-y-4">
                {peoplePreview.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => openPrivateCall(c)}
                    className="flex flex-col items-center gap-2 rounded-xl px-1 py-2 transition hover:bg-white/[0.04]"
                  >
                    <span
                      className="flex h-11 w-11 items-center justify-center rounded-full text-[13px] font-bold"
                      style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                    >
                      {initialsFrom(clientDisplayName(c))}
                    </span>
                    <span
                      className="max-w-[76px] truncate text-[13px] font-semibold"
                      style={{ color: DASHBOARD.textSecondary }}
                    >
                      {clientFirstName(c)}
                    </span>
                  </button>
                ))}
              </div>
              {people.length > 9 ? (
                <button
                  type="button"
                  onClick={() => {
                    setPickQuery("");
                    setModal("pickClient");
                  }}
                  className={`${btnGhost} mt-5 w-full`}
                  style={{
                    borderColor: DASHBOARD.borderStrong,
                    background: DASHBOARD.elevated,
                    color: DASHBOARD.textSecondary,
                  }}
                >
                  See all ({people.length})
                </button>
              ) : null}
            </>
          )}
        </section>
      </div>

      {/* Modals */}
      {modal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-[440px] rounded-2xl border p-6 shadow-2xl"
            style={{ ...cardStyle, color: DASHBOARD.text }}
          >
            {modal === "start" ? (
              <>
                <div className="mb-5 flex items-start justify-between gap-3">
                  <div>
                    <h2 className="m-0 text-[18px] font-bold tracking-tight">Start a call</h2>
                    <p className="mt-1 text-[13.5px]" style={{ color: DASHBOARD.textSecondary }}>
                      How do you want to connect?
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    className={btnIcon}
                    style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPickQuery("");
                      setModal("pickClient");
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left transition hover:bg-white/[0.03]"
                    style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
                  >
                    <span
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
                      style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                    >
                      <User size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-bold">1-on-1</span>
                      <span className="mt-0.5 block text-[12.5px]" style={{ color: DASHBOARD.textSecondary }}>
                        Call one client privately
                      </span>
                    </span>
                    <ChevronRight size={18} style={{ color: DASHBOARD.textFaint }} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeModal();
                      onOpenCommunityStudio();
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left transition hover:bg-white/[0.03]"
                    style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
                  >
                    <span
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
                      style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                    >
                      <Users size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-bold">Community call</span>
                      <span className="mt-0.5 block text-[12.5px]" style={{ color: DASHBOARD.textSecondary }}>
                        Go live with your whole group
                      </span>
                    </span>
                    <ChevronRight size={18} style={{ color: DASHBOARD.textFaint }} />
                  </button>
                </div>
              </>
            ) : null}

            {modal === "pickClient" ? (
              <>
                <div className="mb-4 flex items-start justify-between gap-3">
                  <div>
                    <h2 className="m-0 text-[18px] font-bold tracking-tight">Choose a client</h2>
                    <p className="mt-1 text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
                      Start a 1-on-1 call now
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    className={btnIcon}
                    style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
                <input
                  value={pickQuery}
                  onChange={(e) => setPickQuery(e.target.value)}
                  placeholder="Search clients"
                  autoFocus
                  className="mb-3 h-11 w-full rounded-[9px] border px-3.5 text-[14px] outline-none placeholder:text-[#71717a]"
                  style={inputStyle}
                />
                <div className="flex max-h-[352px] flex-col gap-0.5 overflow-auto">
                  {filteredPeople.length === 0 ? (
                    <p className="px-3 py-8 text-center text-sm" style={{ color: DASHBOARD.textMuted }}>
                      No matching clients.
                    </p>
                  ) : (
                    filteredPeople.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => openPrivateCall(c)}
                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.04]"
                      >
                        <span
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[12px] font-bold"
                          style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                        >
                          {initialsFrom(clientDisplayName(c))}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-bold">
                            {clientDisplayName(c)}
                          </span>
                          {c.username ? (
                            <span className="block text-[12px]" style={{ color: DASHBOARD.textFaint }}>
                              @{c.username}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </>
            ) : null}

            {modal === "schedule" ? (
              <>
                <div className="mb-5 flex items-start justify-between gap-3">
                  <h2 className="m-0 text-[18px] font-bold tracking-tight">
                    {editingSessionId ? "Change call" : "Schedule a call"}
                  </h2>
                  <button
                    type="button"
                    onClick={closeModal}
                    className={btnIcon}
                    style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
                {schedError ? <p className="mb-3 text-sm text-red-300">{schedError}</p> : null}
                <label className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                  Title
                </label>
                <input
                  value={schedTitle}
                  onChange={(e) => setSchedTitle(e.target.value)}
                  placeholder="e.g. Sunday reset"
                  maxLength={200}
                  className="mb-4 h-11 w-full rounded-[9px] border px-3.5 text-[14px] outline-none placeholder:text-[#71717a]"
                  style={inputStyle}
                />
                <label className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                  When
                </label>
                <input
                  type="datetime-local"
                  value={schedWhen}
                  onChange={(e) => setSchedWhen(e.target.value)}
                  className="mb-4 h-11 w-full rounded-[9px] border px-3.5 text-[14px] outline-none"
                  style={{ ...inputStyle, colorScheme: "dark" }}
                />
                <p className={fieldLabel} style={{ color: DASHBOARD.textFaint }}>
                  Announce to
                </p>
                <div className="mb-5 grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "community" as const, label: "Community", hint: "Your clients only" },
                      { id: "app" as const, label: "Whole app", hint: "Everyone on FitFo" },
                    ] as const
                  ).map((opt) => {
                    const active = schedAudience === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSchedAudience(opt.id)}
                        className="rounded-xl border px-3.5 py-3 text-left transition"
                        style={{
                          borderColor: active ? "rgba(255,90,20,0.55)" : DASHBOARD.borderStrong,
                          background: active ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
                          color: DASHBOARD.text,
                        }}
                      >
                        <span className="block text-[14px] font-bold">{opt.label}</span>
                        <span className="mt-0.5 block text-[11.5px]" style={{ color: DASHBOARD.textMuted }}>
                          {opt.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={schedSaving}
                  onClick={() => void scheduleCall()}
                  className={`${btnPrimary} w-full`}
                  style={{ background: DASHBOARD.accent }}
                >
                  {schedSaving ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Check size={16} />
                  )}
                  {editingSessionId ? "Update call" : "Schedule call"}
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );

}