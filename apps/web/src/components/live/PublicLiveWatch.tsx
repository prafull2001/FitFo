"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  fetchPublicLiveBySlug,
  getOrCreateGuestId,
  guestJoinPublicLive,
  PUBLIC_LIVE_PAGE_COPY,
  type PublicLiveGuestJoin,
  type PublicLiveSlug,
  type PublicLiveSlugStatus,
} from "@/lib/publicLiveApi";
import { APP_STORE_URL, SITE_LOGO_SRC } from "@/lib/siteUrls";

type Phase = "idle" | "joining" | "watching" | "error";

type AgoraClient = import("agora-rtc-sdk-ng").IAgoraRTCClient;
type AgoraRemoteUser = import("agora-rtc-sdk-ng").IAgoraRTCRemoteUser;

const POLL_MS = 12_000;

export function PublicLiveWatch({
  slug,
  initial,
}: {
  slug: PublicLiveSlug;
  initial: PublicLiveSlugStatus;
}) {
  const copy = PUBLIC_LIVE_PAGE_COPY[slug];
  const [status, setStatus] = useState<PublicLiveSlugStatus>(initial);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);

  const videoShellRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<AgoraClient | null>(null);
  const joinRef = useRef<PublicLiveGuestJoin | null>(null);
  const sessionIdRef = useRef<string | null>(initial.session?.id ?? null);

  const isLive = status.status === "live" && Boolean(status.session?.id);
  const liveTitle =
    status.session?.title?.trim() ||
    `${status.coach_name || copy.title} is live`;

  const cleanupAgora = useCallback(async () => {
    const client = clientRef.current;
    clientRef.current = null;
    joinRef.current = null;
    if (!client) return;
    try {
      await client.leave();
    } catch {
      /* ignore */
    }
    if (videoShellRef.current) {
      videoShellRef.current.innerHTML = "";
    }
  }, []);

  const connectViewer = useCallback(
    async (sessionId: string) => {
      if (phase === "joining") return;
      setPhase("joining");
      setError(null);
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
        joinRef.current = payload;

        const playRemote = (user: AgoraRemoteUser, mediaType: "audio" | "video") => {
          if (mediaType === "video" && user.videoTrack && videoShellRef.current) {
            user.videoTrack.play(videoShellRef.current, { fit: "contain" });
          }
          if (mediaType === "audio" && user.audioTrack) {
            void user.audioTrack.play();
          }
        };

        client.on("user-published", async (user, mediaType) => {
          if (mediaType !== "audio" && mediaType !== "video") return;
          await client.subscribe(user, mediaType);
          playRemote(user, mediaType);
        });

        client.on("user-unpublished", (user) => {
          if (user.uid && videoShellRef.current) {
            const node = videoShellRef.current.querySelector(`[id="${user.uid}"]`);
            node?.remove();
          }
        });

        await client.setClientRole("audience");
        await client.join(payload.app_id, payload.channel, payload.token, payload.uid);

        for (const user of client.remoteUsers) {
          if (user.hasVideo) {
            await client.subscribe(user, "video");
            playRemote(user, "video");
          }
          if (user.hasAudio) {
            await client.subscribe(user, "audio");
            playRemote(user, "audio");
          }
        }

        setPhase("watching");
      } catch (err) {
        await cleanupAgora();
        setPhase("error");
        setError(err instanceof Error ? err.message : "Could not join live.");
      }
    },
    [cleanupAgora, phase],
  );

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

      if (nextId !== prevId || phase === "idle" || phase === "error") {
        void connectViewer(nextId);
      }
    } catch {
      /* keep last known state */
    }
  }, [cleanupAgora, connectViewer, phase, slug]);

  useEffect(() => {
    if (initial.status === "live" && initial.session?.id) {
      void connectViewer(initial.session.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      void refreshStatus();
    }, POLL_MS);
    return () => {
      window.clearInterval(id);
      void cleanupAgora();
    };
  }, [cleanupAgora, refreshStatus]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col px-5 pb-10 pt-8">
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Image
            src={SITE_LOGO_SRC}
            alt="FitFo"
            width={40}
            height={40}
            className="rounded-xl"
          />
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
              FitFo Live
            </p>
            <h1 className="text-lg font-bold tracking-tight text-text-primary">
              {copy.title}
            </h1>
          </div>
        </div>
        <div className="flex -space-x-2">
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
      </header>

      <section className="mt-6 overflow-hidden rounded-3xl border border-border-soft bg-surface shadow-[0_24px_80px_rgba(0,0,0,0.45)]">
        <div className="relative aspect-[9/16] w-full bg-black">
          <div ref={videoShellRef} className="absolute inset-0 h-full w-full" />

          {!isLive && phase !== "watching" ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-8 text-center">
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

          {isLive && (phase === "joining" || phase === "idle") ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 px-8 text-center">
              <span className="inline-flex items-center gap-2 rounded-full bg-red-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-red-200">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" />
                Live now
              </span>
              <p className="text-sm text-text-secondary">Connecting you to the stream…</p>
            </div>
          ) : null}

          {isLive ? (
            <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent px-4 pb-10 pt-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-red-300">
                    Live · Free
                  </p>
                  <p className="mt-1 line-clamp-2 text-sm font-semibold text-white">
                    {liveTitle}
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="space-y-4 border-t border-border-soft p-5">
          {error ? (
            <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
              {error}
            </div>
          ) : null}

          {isLive ? (
            <button
              type="button"
              onClick={() => status.session?.id && void connectViewer(status.session.id)}
              disabled={phase === "joining"}
              className="w-full rounded-2xl bg-primary px-5 py-3.5 text-center text-base font-bold text-black transition hover:bg-primary-bright disabled:opacity-60"
            >
              {phase === "watching" ? "Rejoin stream" : "Join live free"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void refreshStatus()}
              className="w-full rounded-2xl border border-border-soft bg-surface-muted px-5 py-3.5 text-center text-base font-semibold text-text-primary transition hover:border-primary/40"
            >
              Check again
            </button>
          )}

          <p className="text-center text-xs leading-relaxed text-text-muted">
            {copy.subtitle}. No account needed to watch from this link.
          </p>

          <a
            href={APP_STORE_URL}
            className="block text-center text-sm font-semibold text-primary-soft-text transition hover:text-primary-bright"
          >
            Get the FitFo app →
          </a>
        </div>
      </section>
    </main>
  );
}
