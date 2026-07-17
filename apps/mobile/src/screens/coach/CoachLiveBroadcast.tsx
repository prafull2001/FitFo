import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
// Types only — erased at compile time, so this never touches the native module.
import type { IRtcEngine, IRtcEngineEventHandler } from "react-native-agora";

import { Text } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { loadAgoraNative, type AgoraNativeModule } from "../../lib/agoraNative";
import { getLiveSessionStats, type CoachLiveStart } from "../../lib/coachApi";
import { getTheme, type ThemeMode } from "../../theme";

interface CoachLiveBroadcastProps {
  payload: CoachLiveStart;
  sessionId: string;
  coachToken: string;
  ending: boolean;
  onEnd: () => void;
  themeMode?: ThemeMode;
}

/**
 * The coach's broadcaster stage. Takes the Agora host join payload from
 * `/live/start` and publishes the camera/mic as a live-broadcast host, showing
 * a local self-preview. Mirrors the viewer's engine lifecycle in
 * LiveStreamViewerScreen, but with the broadcaster role + camera publish.
 */
export function CoachLiveBroadcast({
  payload,
  sessionId,
  coachToken,
  ending,
  onEnd,
  themeMode = "dark",
}: CoachLiveBroadcastProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [agora, setAgora] = useState<AgoraNativeModule | null>(null);
  const RtcSurfaceView = agora?.RtcSurfaceView;
  const engineRef = useRef<IRtcEngine | null>(null);
  const handlerRef = useRef<IRtcEngineEventHandler | null>(null);

  const [publishing, setPublishing] = useState(false);
  const [viewers, setViewers] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  // The other co-host in a duo community live (max one), so this coach can see
  // their partner's video, not just hear them.
  const [coHostUid, setCoHostUid] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    const cleanup = () => {
      const engine = engineRef.current;
      const handler = handlerRef.current;
      if (!engine) return;
      try {
        if (handler) engine.unregisterEventHandler(handler);
        engine.stopPreview();
        engine.leaveChannel();
        engine.release();
      } catch {
        // Native teardown must never block navigation away from the live.
      } finally {
        engineRef.current = null;
        handlerRef.current = null;
      }
    };

    const start = async () => {
      setError(null);
      try {
        // Best-effort camera prompt; Agora also requests natively on publish.
        await ImagePicker.requestCameraPermissionsAsync().catch(() => undefined);

        if (payload.provider !== "agora") {
          throw new Error("This live provider isn’t supported in this build yet.");
        }
        const mod = await loadAgoraNative();
        if (cancelled) return;
        if (!mod) {
          throw new Error("Live streaming needs the latest FitFo build. Please update.");
        }
        setAgora(mod);

        const engine = mod.createAgoraRtcEngine();
        const subscribeCoHost = (uid: number) => {
          if (cancelled) return;
          try {
            engine.muteRemoteAudioStream(uid, false);
            engine.muteRemoteVideoStream(uid, false);
            engine.setRemoteVideoStreamType(uid, mod.VideoStreamType.VideoStreamHigh);
          } catch {
            // Subscription still works via autoSubscribe; quality hint is best-effort.
          }
          setCoHostUid(uid);
        };
        const handler: IRtcEngineEventHandler = {
          onJoinChannelSuccess: () => {
            if (!cancelled) setPublishing(true);
          },
          onUserJoined: (_connection, uid) => {
            // Duo co-hosts publish as broadcasters; subscribe to the other
            // host's mic and camera so this coach sees and hears their partner.
            subscribeCoHost(uid);
          },
          // Safety net: if the partner was already broadcasting before we
          // joined, their video decoding still surfaces their tile.
          onRemoteVideoStateChanged: (_connection, uid, state) => {
            if (
              state === mod.RemoteVideoState.RemoteVideoStateStarting ||
              state === mod.RemoteVideoState.RemoteVideoStateDecoding
            ) {
              subscribeCoHost(uid);
            }
          },
          onUserOffline: (_connection, uid) => {
            if (!cancelled) {
              setCoHostUid((current) => (current === uid ? null : current));
            }
          },
          onError: (_code, message) => {
            if (!cancelled) setError(message || "Live stream error.");
          },
        };

        engine.initialize({ appId: payload.app_id });
        engine.registerEventHandler(handler);
        engine.enableVideo();
        engine.enableAudio();
        engine.startPreview();
        engine.joinChannel(payload.token, payload.channel, payload.uid, {
          channelProfile: mod.ChannelProfileType.ChannelProfileLiveBroadcasting,
          clientRoleType: mod.ClientRoleType.ClientRoleBroadcaster,
          publishCameraTrack: true,
          publishMicrophoneTrack: true,
          autoSubscribeAudio: true,
          autoSubscribeVideo: true,
        });

        engineRef.current = engine;
        handlerRef.current = handler;
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not go live.");
      }
    };

    void start();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [payload.app_id, payload.channel, payload.token, payload.uid, payload.provider]);

  useEffect(() => {
    let cancelled = false;

    const refreshStats = async () => {
      try {
        const stats = await getLiveSessionStats(coachToken, sessionId);
        if (!cancelled) {
          setViewers(stats.watching_now ?? stats.audience_count ?? 0);
        }
      } catch {
        // Non-fatal — keep the last known count.
      }
    };

    void refreshStats();
    const id = setInterval(() => void refreshStats(), 4000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [coachToken, sessionId]);

  const toggleMute = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = !muted;
    try {
      engine.muteLocalAudioStream(next);
      setMuted(next);
    } catch {
      // ignore — UI stays on the prior state
    }
  };

  const switchCamera = () => {
    try {
      engineRef.current?.switchCamera();
    } catch {
      // ignore
    }
  };

  return (
    <View style={styles.stage}>
      {RtcSurfaceView && agora ? (
        <RtcSurfaceView style={styles.video} canvas={{ uid: 0 }} />
      ) : (
        <View style={styles.waiting}>
          <ActivityIndicator color="#fff" />
          <Text style={styles.waitingText}>Starting camera…</Text>
        </View>
      )}

      {RtcSurfaceView && agora && coHostUid != null ? (
        <View style={styles.coHostTile}>
          <RtcSurfaceView
            style={styles.coHostVideo}
            canvas={{ uid: coHostUid }}
            zOrderMediaOverlay
          />
          <View style={styles.coHostBadge}>
            <Text style={styles.coHostBadgeText}>Co-host</Text>
          </View>
        </View>
      ) : null}

      <View style={styles.topBar}>
        <View style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>{publishing ? "LIVE" : "GOING LIVE"}</Text>
        </View>
        <View style={styles.viewerPill}>
          <Ionicons color="#fff" name="eye" size={13} />
          <Text style={styles.viewerText}>{viewers}</Text>
        </View>
      </View>

      {error ? (
        <View style={styles.errorBar}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.controls}>
        <Pressable onPress={toggleMute} style={styles.ctrlBtn}>
          <Ionicons color="#fff" name={muted ? "mic-off" : "mic"} size={22} />
        </Pressable>
        <Pressable
          disabled={ending}
          onPress={onEnd}
          style={({ pressed }) => [styles.endBtn, pressed ? styles.pressed : null]}
        >
          {ending ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={styles.endText}>End live</Text>
          )}
        </Pressable>
        <Pressable onPress={switchCamera} style={styles.ctrlBtn}>
          <Ionicons color="#fff" name="camera-reverse" size={22} />
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    stage: {
      aspectRatio: 9 / 14,
      backgroundColor: "#050505",
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      overflow: "hidden",
      position: "relative",
    },
    video: { height: "100%", width: "100%" },
    coHostTile: {
      position: "absolute",
      top: 52,
      right: 12,
      width: 108,
      height: 152,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.5)",
      overflow: "hidden",
      backgroundColor: "#0b0b0b",
    },
    coHostVideo: { flex: 1 },
    coHostBadge: {
      position: "absolute",
      bottom: 6,
      left: 6,
      backgroundColor: "rgba(0,0,0,0.6)",
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    coHostBadgeText: { color: "#fff", fontFamily: F.bold, fontSize: 10 },
    waiting: { alignItems: "center", flex: 1, gap: 12, justifyContent: "center" },
    waitingText: { color: "rgba(255,255,255,0.8)", fontFamily: F.medium, fontSize: 14 },
    topBar: {
      flexDirection: "row",
      justifyContent: "space-between",
      left: 12,
      position: "absolute",
      right: 12,
      top: 12,
    },
    liveBadge: {
      alignItems: "center",
      backgroundColor: "rgba(0,0,0,0.55)",
      borderRadius: 999,
      flexDirection: "row",
      gap: 7,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    liveDot: { backgroundColor: theme.colors.error, borderRadius: 999, height: 8, width: 8 },
    liveText: { color: "#fff", fontFamily: F.bold, fontSize: 11 },
    viewerPill: {
      alignItems: "center",
      backgroundColor: "rgba(0,0,0,0.55)",
      borderRadius: 999,
      flexDirection: "row",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    viewerText: { color: "#fff", fontFamily: F.bold, fontSize: 12 },
    errorBar: {
      backgroundColor: "rgba(0,0,0,0.6)",
      borderRadius: 8,
      bottom: 84,
      left: 12,
      padding: 10,
      position: "absolute",
      right: 12,
    },
    errorText: { color: "#fff", fontFamily: F.medium, fontSize: 13 },
    controls: {
      alignItems: "center",
      bottom: 16,
      flexDirection: "row",
      gap: 14,
      justifyContent: "center",
      left: 0,
      position: "absolute",
      right: 0,
    },
    ctrlBtn: {
      alignItems: "center",
      backgroundColor: "rgba(0,0,0,0.55)",
      borderRadius: 26,
      height: 52,
      justifyContent: "center",
      width: 52,
    },
    endBtn: {
      alignItems: "center",
      backgroundColor: theme.colors.error,
      borderRadius: 26,
      justifyContent: "center",
      minWidth: 120,
      paddingHorizontal: 22,
      paddingVertical: 15,
    },
    endText: { color: "#fff", fontFamily: F.black, fontSize: 15 },
    pressed: { opacity: 0.88 },
  });
}
