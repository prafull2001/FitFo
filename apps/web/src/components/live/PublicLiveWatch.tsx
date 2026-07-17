"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PublicLiveCommunityAd } from "@/components/live/PublicLiveCommunityAd";
import { PublicLiveLaunchCountdown } from "@/components/live/PublicLiveLaunchCountdown";
import {
  fetchPublicLiveBySlug,
  getFirstPublicCallAt,
  getOrCreateGuestId,
  guestJoinPublicLive,
  guestLeavePublicLive,
  PUBLIC_LIVE_PAGE_COPY,
  type PublicLiveSlug,
  type PublicLiveSlugStatus,
} from "@/lib/publicLiveApi";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

const DEFAULT_COMMUNITY_PATH: Record<PublicLiveSlug, string> = {
  jacob: "/coaching/jacob-and-nuno",
  nuno: "/coaching/jacob-and-nuno",
  "jacob-and-nuno": "/coaching/jacob-and-nuno",
};

type Phase = "idle" | "joining" | "watching" | "error";

type AgoraClient = import("agora-rtc-sdk-ng").IAgoraRTCClient;
type AgoraRemoteUser = import("agora-rtc-sdk-ng").IAgoraRTCRemoteUser;

const POLL_MS = 12_000;

export function PublicLiveWatch({
  slug,
  initial,
  initialMemberCount = null,
}: {
  slug: PublicLiveSlug;
  initial: PublicLiveSlugStatus;
  initialMemberCount?: number | null;
}) {
  const copy = PUBLIC_LIVE_PAGE_COPY[slug];
  const [status, setStatus] = useState<PublicLiveSlugStatus>(initial);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [remoteVideoUids, setRemoteVideoUids] = useState<number[]>([]);

  const videoCellRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const clientRef = useRef<AgoraClient | null>(null);
  const sessionIdRef = useRef<string | null>(initial.session?.id ?? null);
  const phaseRef = useRef<Phase>("idle");
  const joiningRef = useRef(false);

  phaseRef.current = phase;

  const isLive = status.status === "live" && Boolean(status.session?.id);
  const firstCallAt = useMemo(() => getFirstPublicCallAt(), []);
  const showLaunchCountdown = !isLive && phase !== "watching" && Boolean(firstCallAt);
  const liveTitle =
    status.session?.title?.trim() ||
    `${status.coach_name || copy.title} is live`;
  const communityPath =
    status.community_path ||
    status.session?.community_path ||
    DEFAULT_COMMUNITY_PATH[slug];

  const reportGuestLeave = useCallback(() => {
    const sessionId = sessionIdRef.current;
    if (!sessionId) return;
    guestLeavePublicLive(sessionId, getOrCreateGuestId());
  }, []);

  const cleanupAgora = useCallback(async () => {
    const client = clientRef.current;
    clientRef.current = null;
    if (client) {
      reportGuestLeave();
      try {
        client.removeAllListeners();
        await client.leave();
      } catch {
        /* ignore */
      }
    }
    if (videoCellRefs.current.size) {
      for (const cell of videoCellRefs.current.values()) {
        cell.innerHTML = "";
      }
    }
    videoCellRefs.current.clear();
    setRemoteVideoUids([]);
    setHasRemoteVideo(false);
  }, [reportGuestLeave]);

  const syncRemoteVideoLayout = useCallback(async (client: AgoraClient) => {
    const users = client.remoteUsers
      .filter((user) => user.hasVideo && user.videoTrack)
      .sort((a, b) => Number(a.uid) - Number(b.uid));
    const uids = users.map((user) => Number(user.uid));
    setRemoteVideoUids(uids);
    setHasRemoteVideo(uids.length > 0);

    const fit = users.length > 1 ? "contain" : "contain";
    for (const user of users) {
      const cell = videoCellRefs.current.get(Number(user.uid));
      if (!cell || !user.videoTrack) continue;
      try {
        cell.innerHTML = "";
        await user.videoTrack.play(cell, { fit });
      } catch {
        setNeedsTapToPlay(true);
      }
    }
  }, []);

  const playRemote = useCallback(
    async (user: AgoraRemoteUser, mediaType: "audio" | "video") => {
      const client = clientRef.current;
      if (mediaType === "video" && client) {
        await syncRemoteVideoLayout(client);
        setNeedsTapToPlay(false);
      }
      if (mediaType === "audio" && user.audioTrack) {
        try {
          user.audioTrack.play();
        } catch {
          setNeedsTapToPlay(true);
        }
      }
    },
    [syncRemoteVideoLayout],
  );

  const subscribeRemoteUsers = useCallback(
    async (client: AgoraClient) => {
      for (const user of client.remoteUsers) {
        if (user.hasVideo) {
          await client.subscribe(user, "video");
        }
        if (user.hasAudio) {
          await client.subscribe(user, "audio");
        }
      }
      await syncRemoteVideoLayout(client);
      for (const user of client.remoteUsers) {
        if (user.hasAudio && user.audioTrack) {
          try {
            user.audioTrack.play();
          } catch {
            setNeedsTapToPlay(true);
          }
        }
      }
    },
    [syncRemoteVideoLayout],
  );

  const connectViewer = useCallback(
    async (sessionId: string) => {
      if (joiningRef.current) return;
      joiningRef.current = true;
      setPhase("joining");
      setError(null);
      setHasRemoteVideo(false);

      try {
        await cleanupAgora();
        const guestId = getOrCreateGuestId();
        const payload = await guestJoinPublicLive(sessionId, guestId);
        if (payload.provider !== "agora") {
          throw new Error("This live is not supported in the browser yet.");
        }

        const AgoraRTC = (await import("agora-rtc-sdk-ng")).default;
        if (!AgoraRTC.checkSystemRequirements()) {
          throw new Error("This browser does not support live video.");
        }

        const client = AgoraRTC.createClient({ mode: "live", codec: "h264" });
        clientRef.current = client;

        client.on("user-published", async (user, mediaType) => {
          if (mediaType !== "audio" && mediaType !== "video") return;
          await client.subscribe(user, mediaType);
          await playRemote(user, mediaType);
        });

        client.on("user-unpublished", async () => {
          if (clientRef.current) {
            await syncRemoteVideoLayout(clientRef.current);
          }
        });

        client.on("user-left", async () => {
          if (clientRef.current) {
            await syncRemoteVideoLayout(clientRef.current);
          }
        });

        await client.setClientRole("audience");
        await client.join(payload.app_id, payload.channel, payload.token, payload.uid);
        await subscribeRemoteUsers(client);
        setPhase("watching");
      } catch (err) {
        await cleanupAgora();
        setPhase("error");
        setError(err instanceof Error ? err.message : "Could not join live.");
      } finally {
        joiningRef.current = false;
      }
    },
    [cleanupAgora, playRemote, subscribeRemoteUsers, syncRemoteVideoLayout],
  );

  const connectViewerRef = useRef(connectViewer);
  connectViewerRef.current = connectViewer;

  const refreshStatus = useCallback(async () => {
    try {
      const next = await fetchPublicLiveBySlug(slug);
      setStatus(next);
      const nextId = next.session?.id ?? null;
      const prevId = sessionIdRef.current;
      sessionIdRef.current = nextId;

      if (next.status !== "live" || !nextId) {
        await cleanupAgora();
        setPhase("idle");
        return;
      }

      const currentPhase = phaseRef.current;
      if (nextId !== prevId || currentPhase === "idle" || currentPhase === "error") {
        await connectViewerRef.current(nextId);
      }
    } catch {
      /* keep last known state */
    }
  }, [cleanupAgora, slug]);

  useEffect(() => {
    if (initial.status === "live" && initial.session?.id) {
      void connectViewerRef.current(initial.session.id);
    }
  }, [initial.session?.id, initial.status]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void refreshStatus();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [refreshStatus]);

  useEffect(() => {
    const onPageHide = () => {
      reportGuestLeave();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      void cleanupAgora();
    };
  }, [cleanupAgora, reportGuestLeave]);

  useEffect(() => {
    const client = clientRef.current;
    if (!client || phase !== "watching" || remoteVideoUids.length === 0) return;
    void syncRemoteVideoLayout(client);
  }, [phase, remoteVideoUids, syncRemoteVideoLayout]);

  const handleTapToPlay = () => {
    const client = clientRef.current;
    if (!client) return;
    void subscribeRemoteUsers(client).then(() => setNeedsTapToPlay(false));
  };

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 pb-10 pt-8">
      <header className="flex flex-wrap items-center gap-3 sm:gap-4">
        <Image
          src={SITE_LOGO_SRC}
          alt="FitFo"
          width={40}
          height={40}
          className="shrink-0 rounded-xl"
        />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
            FitFo Live
          </p>
          <span aria-hidden className="hidden text-text-muted sm:inline">
            ·
          </span>
          <h1 className="text-lg font-bold tracking-tight text-text-primary">
            {copy.title}
          </h1>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <div className="hidden -space-x-2 sm:flex">
            {copy.photos.map((photo) => (
              <Image
                key={photo}
                src={photo}
                alt=""
                width={40}
                height={40}
                className="h-10 w-10 rounded-full border-2 border-black object-cover"
              />
            ))}
          </div>
          {communityPath ? (
            <a
              href={communityPath}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-black transition hover:bg-primary-bright"
            >
              Join now
            </a>
          ) : null}
        </div>
      </header>

      <div className="mt-6 grid grid-cols-1 items-start gap-6 md:grid-cols-2 md:gap-8">
        <section className="overflow-hidden rounded-3xl border border-border-soft bg-surface shadow-[0_24px_80px_rgba(0,0,0,0.45)]">
          <div className="relative aspect-[9/16] max-h-[72vh] w-full overflow-hidden bg-black md:max-h-none">
            {remoteVideoUids.length > 0 ? (
              remoteVideoUids.map((uid, index) => (
                <div
                  key={uid}
                  ref={(el) => {
                    if (el) videoCellRefs.current.set(uid, el);
                    else videoCellRefs.current.delete(uid);
                  }}
                  className="absolute inset-x-0 overflow-hidden bg-black"
                  style={{
                    top: `${(index / remoteVideoUids.length) * 100}%`,
                    height: `${100 / remoteVideoUids.length}%`,
                  }}
                />
              ))
            ) : (
              <div className="absolute inset-0 h-full w-full bg-black" />
            )}

            {showLaunchCountdown ? (
              <PublicLiveLaunchCountdown slug={slug} coachTitle={copy.title} />
            ) : null}

            {!isLive && phase !== "watching" && !showLaunchCountdown ? (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 px-8 text-center">
                <span className="rounded-full border border-border-soft bg-surface-muted px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-text-muted">
                  Offline
                </span>
                <p className="text-lg font-semibold text-text-primary">
                  Not live right now
                </p>
                <p className="text-sm leading-relaxed text-text-secondary">
                  When {copy.title} goes live, this page updates automatically.
                  Keep this tab open or come back when you get the story ping.
                </p>
              </div>
            ) : null}

            {isLive && phase === "joining" ? (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/70 px-8 text-center">
                <span className="inline-flex items-center gap-2 rounded-full bg-red-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-red-200">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" />
                  Live now
                </span>
                <p className="text-sm text-text-secondary">Connecting you to the stream…</p>
              </div>
            ) : null}

            {isLive && phase === "watching" && !hasRemoteVideo ? (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/75 px-8 text-center">
                <span className="inline-flex items-center gap-2 rounded-full bg-red-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-red-200">
                  Live now
                </span>
                <p className="text-sm text-text-secondary">
                  Waiting for the coach video feed…
                </p>
              </div>
            ) : null}

            {needsTapToPlay ? (
              <button
                type="button"
                onClick={handleTapToPlay}
                className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 px-8 text-center text-sm font-semibold text-white"
              >
                Tap to start video &amp; audio
              </button>
            ) : null}

            {error ? (
              <div className="absolute inset-x-4 bottom-4 z-20 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                {error}
              </div>
            ) : null}

            {isLive ? (
              <div className="pointer-events-none absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/70 to-transparent px-4 pb-10 pt-4">
                <p className="text-[11px] font-bold uppercase tracking-wide text-red-300">
                  Live · Free
                </p>
                <p className="mt-1 line-clamp-2 text-sm font-semibold text-white">
                  {liveTitle}
                </p>
              </div>
            ) : null}

            {isLive && communityPath ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pb-4 pt-12">
                <a
                  href={communityPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="pointer-events-auto flex w-full items-center justify-center rounded-lg bg-primary px-5 py-3.5 text-center text-base font-bold text-black shadow-lg transition hover:bg-primary-bright"
                >
                  Join now
                </a>
                <p className="pointer-events-none mt-2 text-center text-[11px] text-white/70">
                  Opens checkout — stream keeps playing here
                </p>
              </div>
            ) : null}
          </div>

          <div className="space-y-3 border-t border-border-soft p-5">
            {isLive && communityPath ? (
              <a
                href={communityPath}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center rounded-lg bg-primary px-5 py-3.5 text-center text-base font-bold text-black transition hover:bg-primary-bright"
              >
                Join now — buy community
              </a>
            ) : null}
            {isLive ? (
              <button
                type="button"
                onClick={() => status.session?.id && void connectViewer(status.session.id)}
                disabled={phase === "joining"}
                className="w-full rounded-lg border border-border-soft bg-surface-muted px-5 py-3 text-center text-sm font-semibold text-text-primary transition hover:border-primary/40 disabled:opacity-60"
              >
                {phase === "watching" ? "Rejoin stream" : "Watch live free"}
              </button>
            ) : showLaunchCountdown ? (
              <p className="text-center text-xs leading-relaxed text-text-muted">
                Countdown to the first call. This page connects automatically when the
                room goes live.
              </p>
            ) : (
              <button
                type="button"
                onClick={() => void refreshStatus()}
                className="w-full rounded-lg border border-border-soft bg-surface-muted px-5 py-3.5 text-center text-base font-semibold text-text-primary transition hover:border-primary/40"
              >
                Check again
              </button>
            )}

            <p className="text-center text-xs leading-relaxed text-text-muted">
              {copy.subtitle}. No account needed to watch from this link.
            </p>
          </div>
        </section>

        <PublicLiveCommunityAd
          communityPath={communityPath}
          initialMemberCount={initialMemberCount}
        />
      </div>
    </main>
  );
}
