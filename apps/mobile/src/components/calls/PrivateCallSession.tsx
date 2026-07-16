import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import type { IRtcEngine, IRtcEngineEventHandler } from "react-native-agora";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { loadAgoraNative, type AgoraNativeModule } from "../../lib/agoraNative";
import type { PrivateCallJoin, PrivateCallMediaMode } from "../../lib/privateCallTypes";
import { getTheme, type ThemeMode } from "../../theme";

type Theme = ReturnType<typeof getTheme>;

interface PrivateCallSessionProps {
  join: PrivateCallJoin;
  peerLabel: string;
  mediaMode: PrivateCallMediaMode | string;
  ending?: boolean;
  onEnd: () => void;
  themeMode?: ThemeMode;
}

/**
 * Agora Communication-profile 1:1 call stage. Both sides publish as peers
 * (not livestream host/audience).
 */
export function PrivateCallSession({
  join,
  peerLabel,
  mediaMode,
  ending = false,
  onEnd,
  themeMode = "dark",
}: PrivateCallSessionProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const videoPreferred = mediaMode !== "audio";

  const [agora, setAgora] = useState<AgoraNativeModule | null>(null);
  const RtcSurfaceView = agora?.RtcSurfaceView;
  const engineRef = useRef<IRtcEngine | null>(null);
  const handlerRef = useRef<IRtcEngineEventHandler | null>(null);

  const [connected, setConnected] = useState(false);
  const [remoteUid, setRemoteUid] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(!videoPreferred);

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
        // Teardown must never block hangup.
      } finally {
        engineRef.current = null;
        handlerRef.current = null;
      }
    };

    const start = async () => {
      setError(null);
      try {
        if (videoPreferred) {
          await ImagePicker.requestCameraPermissionsAsync().catch(() => undefined);
        }
        if (join.provider !== "agora") {
          throw new Error("This call provider isn’t supported yet.");
        }
        const mod = await loadAgoraNative();
        if (cancelled) return;
        if (!mod) {
          throw new Error("Calling needs the latest FitFo build. Please update.");
        }
        setAgora(mod);

        const engine = mod.createAgoraRtcEngine();
        const handler: IRtcEngineEventHandler = {
          onJoinChannelSuccess: () => {
            if (!cancelled) setConnected(true);
          },
          onUserJoined: (_connection, uid) => {
            if (!cancelled) setRemoteUid(uid);
          },
          onUserOffline: (_connection, uid) => {
            if (!cancelled) {
              setRemoteUid((current) => (current === uid ? null : current));
            }
          },
          onError: (_code, message) => {
            if (!cancelled) setError(message || "Call error.");
          },
        };

        engine.initialize({ appId: join.app_id });
        engine.registerEventHandler(handler);
        engine.enableAudio();
        if (videoPreferred) {
          engine.enableVideo();
          engine.startPreview();
        } else {
          engine.disableVideo();
        }
        engine.joinChannel(join.token, join.channel, join.uid, {
          channelProfile: mod.ChannelProfileType.ChannelProfileCommunication,
          clientRoleType: mod.ClientRoleType.ClientRoleBroadcaster,
          publishCameraTrack: videoPreferred && !camOff,
          publishMicrophoneTrack: true,
          autoSubscribeAudio: true,
          autoSubscribeVideo: true,
        });

        engineRef.current = engine;
        handlerRef.current = handler;
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not join the call.");
        }
      }
    };

    void start();
    return () => {
      cancelled = true;
      cleanup();
    };
    // camOff intentionally omitted — toggled after join via muteLocalVideoStream
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [join.app_id, join.channel, join.token, join.uid, join.provider, videoPreferred]);

  const toggleMute = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = !muted;
    try {
      engine.muteLocalAudioStream(next);
      setMuted(next);
    } catch {
      // keep prior state
    }
  };

  const toggleCam = () => {
    const engine = engineRef.current;
    if (!engine || !videoPreferred) return;
    const next = !camOff;
    try {
      engine.muteLocalVideoStream(next);
      setCamOff(next);
    } catch {
      // keep prior state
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
      {remoteUid != null && RtcSurfaceView && agora && videoPreferred ? (
        <RtcSurfaceView
          style={styles.remote}
          canvas={{
            uid: remoteUid,
            renderMode: agora.RenderModeType.RenderModeHidden,
          }}
        />
      ) : (
        <View style={styles.placeholder}>
          <Text style={styles.peerInitial}>
            {peerLabel.trim().charAt(0).toUpperCase() || "?"}
          </Text>
          <Text style={styles.peerName}>{peerLabel}</Text>
          {!connected ? <Text style={styles.hint}>Connecting…</Text> : null}
          {connected && remoteUid == null ? (
            <Text style={styles.hint}>Waiting for the other person…</Text>
          ) : null}
        </View>
      )}

      {!camOff && RtcSurfaceView && agora && videoPreferred ? (
        <View style={styles.localWrap}>
          <RtcSurfaceView
            style={styles.local}
            canvas={{
              uid: 0,
              renderMode: agora.RenderModeType.RenderModeHidden,
            }}
          />
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.controls}>
        <Pressable onPress={toggleMute} style={[styles.ctrl, muted && styles.ctrlActive]}>
          <Ionicons
            color="#fff"
            name={muted ? "mic-off" : "mic"}
            size={22}
          />
        </Pressable>
        {videoPreferred ? (
          <>
            <Pressable onPress={toggleCam} style={[styles.ctrl, camOff && styles.ctrlActive]}>
              <Ionicons color="#fff" name={camOff ? "videocam-off" : "videocam"} size={22} />
            </Pressable>
            <Pressable onPress={switchCamera} style={styles.ctrl}>
              <Ionicons color="#fff" name="camera-reverse-outline" size={22} />
            </Pressable>
          </>
        ) : null}
        <Pressable
          disabled={ending}
          onPress={onEnd}
          style={[styles.ctrl, styles.endCtrl]}
        >
          {ending ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Ionicons color="#fff" name="call" size={22} style={{ transform: [{ rotate: "135deg" }] }} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(theme: Theme) {
  return StyleSheet.create({
    stage: {
      flex: 1,
      backgroundColor: "#0a0a0a",
      borderRadius: 16,
      overflow: "hidden",
      minHeight: 420,
    },
    remote: { ...StyleSheet.absoluteFillObject },
    placeholder: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      padding: 24,
    },
    peerInitial: {
      fontFamily: F.bold,
      fontSize: 48,
      color: "#fff",
      width: 88,
      height: 88,
      borderRadius: 44,
      overflow: "hidden",
      textAlign: "center",
      lineHeight: 88,
      backgroundColor: theme.colors.primary,
    },
    peerName: {
      fontFamily: F.semiBold,
      fontSize: 20,
      color: "#fff",
      marginTop: 8,
    },
    hint: {
      fontFamily: F.regular,
      fontSize: 14,
      color: "rgba(255,255,255,0.65)",
    },
    localWrap: {
      position: "absolute",
      top: 16,
      right: 16,
      width: 100,
      height: 140,
      borderRadius: 12,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.25)",
    },
    local: { flex: 1 },
    errorBanner: {
      position: "absolute",
      top: 16,
      left: 16,
      right: 130,
      backgroundColor: "rgba(180,40,40,0.9)",
      padding: 10,
      borderRadius: 10,
    },
    errorText: { fontFamily: F.regular, fontSize: 13, color: "#fff" },
    controls: {
      position: "absolute",
      bottom: 20,
      left: 0,
      right: 0,
      flexDirection: "row",
      justifyContent: "center",
      gap: 14,
    },
    ctrl: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: "rgba(255,255,255,0.18)",
      alignItems: "center",
      justifyContent: "center",
    },
    ctrlActive: { backgroundColor: "rgba(255,255,255,0.4)" },
    endCtrl: { backgroundColor: "#e11d48" },
  });
}
