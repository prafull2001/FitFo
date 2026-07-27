import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useKeepAwake } from "expo-keep-awake";
// Types only — erased at compile time, so this never touches the native module.
import type { IRtcEngine, IRtcEngineEventHandler } from "react-native-agora";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { loadAgoraNative, type AgoraNativeModule } from "../../lib/agoraNative";
import {
  disposeLiveAudiencePip,
  setupLiveAudiencePip,
  startLiveAudiencePip,
} from "../../lib/liveViewerPlayback";
import {
  getCoachLiveSessions,
  joinCoachLiveSession,
  joinPublicLiveSession,
  leaveCoachLiveSession,
  leavePublicLiveSession,
  getPublicLiveSessions,
  type CoachingLiveJoinResponse,
  type CoachingLiveSession,
} from "../../lib/api";
import { getTheme, type ThemeMode } from "../../theme";
import { LiveChatPanel } from "./LiveChatPanel";

function publicCommunityUrl(session: CoachingLiveSession): string | null {
  const path = (session.community_path || "").trim();
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  if (path.startsWith("/")) {
    const base = (process.env.EXPO_PUBLIC_WEB_URL || "https://fitfo.app").replace(/\/$/, "");
    return `${base}${path}`;
  }
  const handle = (session.coach_handle || "").trim().replace(/^@+/, "");
  if (!handle) return null;
  const base = (process.env.EXPO_PUBLIC_WEB_URL || "https://fitfo.app").replace(/\/$/, "");
  return `${base}/${handle}`;
}

interface LiveStreamViewerScreenProps {
  accessToken: string;
  session: CoachingLiveSession;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
  /** Join via the public (no-entitlement) endpoints for a free public live. */
  isPublic?: boolean;
  username?: string | null;
  onSaveUsername?: (username: string) => Promise<void>;
  usernameChangedAt?: string | null;
}

const LIVE_STATUS_POLL_MS = 10_000;
const HOST_OFFLINE_EXIT_MS = 6_000;

function isLiveStatus(status: string | null | undefined): boolean {
  return (status || "").trim().toLowerCase() === "live";
}

async function fetchSessionStillLive(
  accessToken: string,
  session: CoachingLiveSession,
  usePublicEndpoints: boolean,
): Promise<boolean> {
  if (usePublicEndpoints) {
    const sessions = await getPublicLiveSessions(accessToken);
    return sessions.some((row) => row.id === session.id && isLiveStatus(row.status));
  }
  const sessions = await getCoachLiveSessions(accessToken, session.coach_id);
  const current = sessions.find((row) => row.id === session.id);
  return Boolean(current && isLiveStatus(current.status));
}

export function LiveStreamViewerScreen({
  accessToken,
  session,
  coachName,
  themeMode,
  onBack,
  isPublic = false,
  username = null,
  onSaveUsername,
  usernameChangedAt = null,
}: LiveStreamViewerScreenProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const s = createStyles(themeMode);
  // Michael's feedback: phone was sleeping ~50s into a live — keep the screen on.
  useKeepAwake("fitfo-live-viewer");
  const [agora, setAgora] = useState<AgoraNativeModule | null>(null);
  const RtcSurfaceView = agora?.RtcSurfaceView;
  const engineRef = useRef<IRtcEngine | null>(null);
  const handlerRef = useRef<IRtcEngineEventHandler | null>(null);

  const [join, setJoin] = useState<CoachingLiveJoinResponse | null>(null);
  const [remoteUids, setRemoteUids] = useState<number[]>([]);
  const [joined, setJoined] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveEnded, setLiveEnded] = useState(false);
  const [pipReady, setPipReady] = useState(false);

  const onBackRef = useRef(onBack);
  const hadRemoteVideoRef = useRef(false);
  const exitedRef = useRef(false);
  onBackRef.current = onBack;

  const usePublicEndpoints = isPublic || Boolean(session.is_public);

  // Warm Agora native module as soon as the viewer opens (parallel with join API).
  useEffect(() => {
    let cancelled = false;
    void loadAgoraNative().then((mod) => {
      if (!cancelled && mod) setAgora(mod);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const exitViewer = useCallback((reason?: "ended" | "offline") => {
    if (exitedRef.current) return;
    exitedRef.current = true;
    if (reason === "ended") setLiveEnded(true);
    setTimeout(() => onBackRef.current(), reason ? 1200 : 0);
  }, []);

  useEffect(() => {
    if (remoteUids.length > 0) {
      hadRemoteVideoRef.current = true;
    }
  }, [remoteUids.length]);

  // Poll server — when the coach ends the live, leave automatically.
  useEffect(() => {
    let cancelled = false;

    const tick = async () => {
      try {
        const stillLive = await fetchSessionStillLive(
          accessToken,
          session,
          usePublicEndpoints,
        );
        if (!cancelled && !stillLive) {
          exitViewer("ended");
        }
      } catch {
        // Ignore transient poll failures.
      }
    };

    void tick();
    const id = setInterval(tick, LIVE_STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [accessToken, exitViewer, session, usePublicEndpoints]);

  // If every host drops off Agora, exit once the server also says the live is over.
  useEffect(() => {
    if (!joined || remoteUids.length > 0 || !hadRemoteVideoRef.current) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const stillLive = await fetchSessionStillLive(
            accessToken,
            session,
            usePublicEndpoints,
          );
          if (!cancelled && !stillLive) {
            exitViewer("offline");
          }
        } catch {
          if (!cancelled) exitViewer("offline");
        }
      })();
    }, HOST_OFFLINE_EXIT_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [accessToken, exitViewer, joined, remoteUids.length, session, usePublicEndpoints]);

  useEffect(() => {
    let cancelled = false;

    const cleanup = () => {
      const leavePromise = usePublicEndpoints
        ? leavePublicLiveSession(accessToken, session.id)
        : leaveCoachLiveSession(accessToken, session.id);
      void leavePromise;
      const engine = engineRef.current;
      const handler = handlerRef.current;
      if (!engine) return;
      try {
        disposeLiveAudiencePip(engine);
        if (handler) engine.unregisterEventHandler(handler);
        engine.leaveChannel();
        engine.release();
      } catch {
        // Native cleanup should never block navigation away from the live.
      } finally {
        engineRef.current = null;
        handlerRef.current = null;
      }
    };

    const start = async () => {
      setLoading(true);
      setError(null);
      try {
        const joinPromise = usePublicEndpoints
          ? joinPublicLiveSession(accessToken, session.id)
          : joinCoachLiveSession(accessToken, session.id);
        const [payload, agoraModule] = await Promise.all([
          joinPromise,
          agora ? Promise.resolve(agora) : loadAgoraNative(),
        ]);
        if (cancelled) return;
        if (payload.provider !== "agora") {
          throw new Error("This live provider is not supported in this build yet.");
        }
        if (!agoraModule) {
          throw new Error(
            "Live streaming requires an updated app build. Please install the latest FitFo build.",
          );
        }
        setAgora(agoraModule);

        const engine = agoraModule.createAgoraRtcEngine();
        const requestHighStream = (uid: number) => {
          try {
            engine.setRemoteVideoStreamType(uid, agoraModule.VideoStreamType.VideoStreamHigh);
          } catch {
            // Quality hint should not block playback.
          }
        };
        const addRemoteUid = (uid: number) => {
          if (cancelled) return;
          setRemoteUids((current) => (current.includes(uid) ? current : [...current, uid]));
        };
        const handler: IRtcEngineEventHandler = {
          onJoinChannelSuccess: () => {
            if (!cancelled) setJoined(true);
          },
          onUserJoined: (_connection, uid) => {
            requestHighStream(uid);
            addRemoteUid(uid);
          },
          // Safety net for co-host lives: if a host's join event was missed
          // (e.g. they were already broadcasting before we joined), their video
          // starting to decode still gets them a tile in the split view.
          onRemoteVideoStateChanged: (_connection, uid, state) => {
            if (
              state === agoraModule.RemoteVideoState.RemoteVideoStateStarting ||
              state === agoraModule.RemoteVideoState.RemoteVideoStateDecoding
            ) {
              requestHighStream(uid);
              addRemoteUid(uid);
            }
          },
          onUserOffline: (_connection, uid) => {
            if (!cancelled) {
              setRemoteUids((current) => current.filter((value) => value !== uid));
            }
          },
          onError: (_err, message) => {
            if (!cancelled) setError(message || "Live stream error.");
          },
        };

        engine.initialize({ appId: payload.app_id });
        engine.registerEventHandler(handler);
        engine.enableAudio();
        engine.enableVideo();
        try {
          engine.setRemoteDefaultVideoStreamType(
            agoraModule.VideoStreamType.VideoStreamHigh,
          );
        } catch {
          // Quality hint should not block joining.
        }
        engine.joinChannel(payload.token, payload.channel, payload.uid, {
          channelProfile: agoraModule.ChannelProfileType.ChannelProfileLiveBroadcasting,
          clientRoleType: agoraModule.ClientRoleType.ClientRoleAudience,
          autoSubscribeAudio: true,
          autoSubscribeVideo: true,
          publishCameraTrack: false,
          publishMicrophoneTrack: false,
        });

        engineRef.current = engine;
        handlerRef.current = handler;
        setJoin(payload);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not join live.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void start();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [accessToken, session.id, usePublicEndpoints]);

  // Configure PiP whenever the host video set changes so leaving the app
  // keeps the live in a floating window (auto-enter when supported).
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !agora || !join || remoteUids.length === 0 || liveEnded) {
      setPipReady(false);
      return;
    }
    const timer = setTimeout(() => {
      const ok = setupLiveAudiencePip({
        engine,
        agora,
        channel: join.channel,
        localUid: join.uid,
        remoteUids,
      });
      setPipReady(ok);
    }, 0);
    return () => clearTimeout(timer);
  }, [agora, join, liveEnded, remoteUids]);

  const onPopOut = useCallback(() => {
    if (!startLiveAudiencePip(engineRef.current)) {
      setError("Picture-in-Picture isn’t available on this device yet.");
    }
  }, []);

  const communityUrl = useMemo(
    () => (isPublic ? publicCommunityUrl(session) : null),
    [isPublic, session.community_path, session.coach_handle],
  );

  const openJoinNow = useCallback(() => {
    if (!communityUrl) return;
    // Opens checkout outside the app so Agora stays connected to the live.
    void Linking.openURL(communityUrl);
  }, [communityUrl]);

  const streamTitle = session.title || join?.title || `${coachName} Live`;

  return (
    <View style={s.container}>
      {/* Full-screen video fills the whole screen, TikTok-style. */}
      <View style={s.videoLayer}>
        {remoteUids.length > 0 && RtcSurfaceView && agora ? (
          <View style={[s.videoGrid, remoteUids.length > 1 ? s.videoGridDuo : null]}>
            {remoteUids.map((uid, index) => (
              <View
                key={uid}
                style={remoteUids.length > 1 ? s.videoTileDuo : s.videoTile}
              >
                <RtcSurfaceView
                  style={s.video}
                  // Android renders sibling video surfaces into one z-plane;
                  // overlay every tile after the first so both stay visible.
                  zOrderMediaOverlay={index > 0}
                  canvas={{
                    uid,
                    // Single host: crop-to-fill so the portrait stream covers the
                    // whole screen. Co-hosts: fit so both fit side by side.
                    renderMode:
                      remoteUids.length > 1
                        ? agora.RenderModeType.RenderModeFit
                        : agora.RenderModeType.RenderModeHidden,
                  }}
                />
              </View>
            ))}
          </View>
        ) : (
          <View style={s.videoWaiting}>
            {loading ? (
              <ActivityIndicator color={theme.colors.primary} />
            ) : (
              <Ionicons name="videocam-outline" size={34} color={theme.colors.textMuted} />
            )}
            <Text style={s.waitingTitle}>
              {error ? "Could not load live" : joined ? "Waiting for video" : "Joining live"}
            </Text>
            <Text style={s.waitingBody} numberOfLines={2}>
              {error || `${coachName} is getting the stream ready.`}
            </Text>
          </View>
        )}
        {liveEnded ? (
          <View style={s.endedOverlay}>
            <Text style={s.endedTitle}>Live ended</Text>
            <Text style={s.endedBody}>Thanks for watching.</Text>
          </View>
        ) : null}
      </View>

      {/* Scrims keep the overlaid controls and chat legible over any frame. */}
      <LinearGradient
        pointerEvents="none"
        colors={["rgba(0,0,0,0.62)", "transparent"]}
        style={[s.topScrim, { height: insets.top + 132 }]}
      />
      <LinearGradient
        pointerEvents="none"
        colors={["transparent", "rgba(0,0,0,0.72)"]}
        style={s.bottomScrim}
      />

      {/* Bottom controls + chat float over the video (keyboard-aware). */}
      <KeyboardAvoidingView
        style={s.bottomArea}
        pointerEvents="box-none"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 8 : 0}
      >
        <View style={[s.bottomInner, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={s.meta}>
            <View style={s.metaCopy}>
              <View style={s.liveRow}>
                <View style={[s.liveDotInline, liveEnded ? s.liveDotEnded : null]} />
                <Text style={s.liveRowText}>{liveEnded ? "Ended" : "Live now"}</Text>
              </View>
              <Text style={s.title} numberOfLines={1}>
                {streamTitle}
              </Text>
              {pipReady && !liveEnded ? (
                <Text style={s.pipHint}>
                  Leave FitFo — the live keeps playing in a floating window.
                </Text>
              ) : null}
            </View>
            <Pressable onPress={onBack} style={s.leaveButton}>
              <Ionicons name="close" size={18} color="#fff" />
            </Pressable>
          </View>

          {communityUrl && !liveEnded ? (
            <Pressable
              onPress={openJoinNow}
              style={s.joinNowButton}
              accessibilityRole="button"
              accessibilityLabel="Join now — buy community"
            >
              <Text style={s.joinNowButtonText}>Join now</Text>
            </Pressable>
          ) : null}

          {joined && !liveEnded ? (
            <LiveChatPanel
              accessToken={accessToken}
              sessionId={session.id}
              themeMode={themeMode}
              compact
              overlay
              isPublic={usePublicEndpoints}
              onSaveUsername={onSaveUsername}
              username={username}
              usernameChangedAt={usernameChangedAt}
            />
          ) : null}
        </View>
      </KeyboardAvoidingView>

      {/* Top bar: back, title, Join now — transparent over the video. */}
      <View style={[s.topBar, { paddingTop: insets.top + 4 }]}>
        <Pressable
          onPress={onBack}
          style={s.topIconBtn}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={26} color="#fff" />
        </Pressable>
        <Text style={s.topTitle} numberOfLines={1}>
          {streamTitle}
        </Text>
        {communityUrl ? (
          <Pressable
            onPress={openJoinNow}
            style={s.topJoinBtn}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Join now — buy community"
          >
            <Text style={s.topJoinText}>Join now</Text>
          </Pressable>
        ) : (
          <View style={s.topIconBtn} />
        )}
      </View>

      {/* LIVE badge + Pop out sit just under the top bar. */}
      <View
        style={[s.badgeRow, { top: insets.top + 52 }]}
        pointerEvents="box-none"
      >
        <View style={s.liveBadge}>
          <View style={[s.liveDot, liveEnded ? s.liveDotEnded : null]} />
          <Text style={s.liveText}>{liveEnded ? "ENDED" : "LIVE"}</Text>
        </View>
        {pipReady && !liveEnded ? (
          <Pressable
            onPress={onPopOut}
            style={s.pipButton}
            accessibilityRole="button"
            accessibilityLabel="Watch outside the app"
          >
            <Ionicons name="tablet-landscape-outline" size={15} color="#fff" />
            <Text style={s.pipButtonText}>Pop out</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: "#000" },
    // Video covers the entire screen; every control floats on top of it.
    videoLayer: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "#050505",
      overflow: "hidden",
    },
    video: { width: "100%", height: "100%" },
    videoGrid: { flex: 1, width: "100%", height: "100%" },
    videoGridDuo: { flexDirection: "row", gap: 2 },
    videoTile: { flex: 1 },
    videoTileDuo: { flex: 1, overflow: "hidden" },
    videoWaiting: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      padding: 24,
    },
    topScrim: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
    },
    bottomScrim: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      height: "58%",
    },
    bottomArea: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "flex-end",
    },
    bottomInner: {
      paddingHorizontal: 12,
      gap: 10,
    },
    topBar: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 8,
      paddingBottom: 6,
    },
    topIconBtn: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    topTitle: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.3,
      color: "#fff",
      textShadowColor: "rgba(0,0,0,0.6)",
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 4,
    },
    topJoinBtn: {
      minHeight: 40,
      maxWidth: 140,
      alignItems: "flex-end",
      justifyContent: "center",
      paddingHorizontal: 8,
    },
    topJoinText: {
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: -0.2,
      color: c.primary,
    },
    badgeRow: {
      position: "absolute",
      left: 12,
      right: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    waitingTitle: {
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.3,
      color: "#fff",
    },
    waitingBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: "rgba(255,255,255,0.72)",
      textAlign: "center",
    },
    liveBadge: {
      minHeight: 28,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.55)",
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    pipButton: {
      minHeight: 28,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 8,
      backgroundColor: "rgba(0,0,0,0.55)",
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    pipButtonText: {
      color: "#fff",
      fontFamily: F.semiBold,
      fontSize: 12,
    },
    joinNowButton: {
      minHeight: 46,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 12,
      backgroundColor: c.primary,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    joinNowButtonText: {
      color: "#000",
      fontFamily: F.bold,
      fontSize: 15,
      letterSpacing: -0.2,
    },
    pipHint: {
      marginTop: 4,
      color: "rgba(255,255,255,0.75)",
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
    },
    liveDot: { width: 7, height: 7, borderRadius: 999, backgroundColor: c.error },
    liveDotEnded: { backgroundColor: c.textMuted },
    liveText: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: "#fff",
    },
    endedOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: "rgba(0,0,0,0.76)",
      padding: 24,
    },
    endedTitle: {
      fontFamily: F.bold,
      fontSize: 20,
      letterSpacing: -0.4,
      color: "#fff",
    },
    endedBody: {
      fontFamily: F.medium,
      fontSize: 14,
      color: "rgba(255,255,255,0.78)",
      textAlign: "center",
    },
    meta: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 2,
    },
    metaCopy: { flex: 1, gap: 2 },
    liveRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    liveDotInline: {
      width: 7,
      height: 7,
      borderRadius: 999,
      backgroundColor: c.error,
    },
    liveRowText: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: c.primary,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 17,
      lineHeight: 22,
      letterSpacing: -0.35,
      color: "#fff",
      textShadowColor: "rgba(0,0,0,0.6)",
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 4,
    },
    leaveButton: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 999,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.25)",
      backgroundColor: "rgba(0,0,0,0.45)",
    },
  });
}
