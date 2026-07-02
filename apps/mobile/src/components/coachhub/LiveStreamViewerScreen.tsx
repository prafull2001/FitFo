import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
// Types only — erased at compile time, so this never touches the native module.
import type { IRtcEngine, IRtcEngineEventHandler } from "react-native-agora";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { loadAgoraNative, type AgoraNativeModule } from "../../lib/agoraNative";
import {
  joinCoachLiveSession,
  joinPublicLiveSession,
  type CoachingLiveJoinResponse,
  type CoachingLiveSession,
} from "../../lib/api";
import { getTheme, type ThemeMode } from "../../theme";
import { HubScreenHeader } from "./HubScreenHeader";
import { LiveChatPanel } from "./LiveChatPanel";

interface LiveStreamViewerScreenProps {
  accessToken: string;
  session: CoachingLiveSession;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
  /** Join via the public (no-entitlement) endpoints for a free public live. */
  isPublic?: boolean;
}

export function LiveStreamViewerScreen({
  accessToken,
  session,
  coachName,
  themeMode,
  onBack,
  isPublic = false,
}: LiveStreamViewerScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const [agora, setAgora] = useState<AgoraNativeModule | null>(null);
  const RtcSurfaceView = agora?.RtcSurfaceView;
  const engineRef = useRef<IRtcEngine | null>(null);
  const handlerRef = useRef<IRtcEngineEventHandler | null>(null);

  const [join, setJoin] = useState<CoachingLiveJoinResponse | null>(null);
  const [remoteUids, setRemoteUids] = useState<number[]>([]);
  const [joined, setJoined] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const usePublicEndpoints = isPublic || Boolean(session.is_public);

  useEffect(() => {
    let cancelled = false;

    const cleanup = () => {
      const engine = engineRef.current;
      const handler = handlerRef.current;
      if (!engine) return;
      try {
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
        const payload = usePublicEndpoints
          ? await joinPublicLiveSession(accessToken, session.id)
          : await joinCoachLiveSession(accessToken, session.id);
        if (cancelled) return;
        if (payload.provider !== "agora") {
          throw new Error("This live provider is not supported in this build yet.");
        }

        const agoraModule = await loadAgoraNative();
        if (cancelled) return;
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

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title="Live Stream" onBack={onBack} />
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
        <View style={s.videoShell}>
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
                      renderMode: agora.RenderModeType.RenderModeHidden,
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

          <View style={s.liveBadge}>
            <View style={s.liveDot} />
            <Text style={s.liveText}>LIVE</Text>
          </View>
        </View>

        <View style={s.meta}>
          <View style={{ flex: 1 }}>
            <Text style={s.title} numberOfLines={2}>
              {session.title || join?.title || `${coachName} Live`}
            </Text>
            <Text style={s.subtitle} numberOfLines={1}>
              {coachName}
            </Text>
          </View>
          <Pressable onPress={onBack} style={s.leaveButton}>
            <Ionicons name="exit-outline" size={17} color={theme.colors.textPrimary} />
            <Text style={s.leaveText}>Leave</Text>
          </Pressable>
        </View>

        <LiveChatPanel
          accessToken={accessToken}
          sessionId={session.id}
          themeMode={themeMode}
          compact
          isPublic={usePublicEndpoints}
        />
      </ScrollView>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: { padding: 16, paddingBottom: 44, gap: 14 },
    videoShell: {
      position: "relative",
      overflow: "hidden",
      borderRadius: theme.radii.large,
      backgroundColor: "#050505",
      aspectRatio: 9 / 14,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    video: { width: "100%", height: "100%" },
    videoGrid: { flex: 1, width: "100%", height: "100%" },
    videoGridDuo: { flexDirection: "column", gap: 2 },
    videoTile: { flex: 1 },
    videoTileDuo: { flex: 1, overflow: "hidden" },
    videoWaiting: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      padding: 24,
    },
    waitingTitle: { fontFamily: F.display, fontSize: 18, color: "#fff" },
    waitingBody: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: "rgba(255,255,255,0.70)",
      textAlign: "center",
    },
    liveBadge: {
      position: "absolute",
      top: 12,
      left: 12,
      minHeight: 30,
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.58)",
      paddingHorizontal: 11,
    },
    liveDot: { width: 8, height: 8, borderRadius: 999, backgroundColor: c.error },
    liveText: { fontFamily: F.bold, fontSize: 11, color: "#fff" },
    meta: { flexDirection: "row", alignItems: "center", gap: 12 },
    title: { fontFamily: F.display, fontSize: 22, color: c.textPrimary },
    subtitle: { marginTop: 2, fontFamily: F.medium, fontSize: 13, color: c.textSecondary },
    leaveButton: {
      minHeight: 40,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingHorizontal: 13,
      backgroundColor: c.surface,
    },
    leaveText: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
  });
}
