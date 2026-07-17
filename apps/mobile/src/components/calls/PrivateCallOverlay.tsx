import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useScreenTopInset, useScreenBottomInset, FitFoModal } from "../../lib/appInsets";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { PrivateCallSession } from "./PrivateCallSession";
import { F } from "../../lib/fonts";
import type { PrivateCall, PrivateCallJoin } from "../../lib/privateCallTypes";
import { getTheme, type ThemeMode } from "../../theme";

type Theme = ReturnType<typeof getTheme>;

export type PrivateCallRole = "coach" | "client";

export interface PrivateCallOverlayProps {
  role: PrivateCallRole;
  peerLabel: string;
  call: PrivateCall | null;
  join: PrivateCallJoin | null;
  busy?: boolean;
  error?: string | null;
  themeMode?: ThemeMode;
  onCancel?: () => void;
  onDecline?: () => void;
  onAnswer?: () => void;
  onEnd: () => void;
  onDismissTerminal?: () => void;
}

/**
 * Full-screen private call chrome: outbound ringing (coach), incoming
 * (client), active session, and terminal states.
 */
export function PrivateCallOverlay({
  role,
  peerLabel,
  call,
  join,
  busy = false,
  error = null,
  themeMode = "dark",
  onCancel,
  onDecline,
  onAnswer,
  onEnd,
  onDismissTerminal,
}: PrivateCallOverlayProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const topInset = useScreenTopInset(12);
  const bottomInset = useScreenBottomInset(16);
  const status = call?.status || "none";
  const visible = Boolean(call && status !== "none");

  if (!visible || !call) return null;

  const terminal =
    status === "ended" ||
    status === "declined" ||
    status === "missed" ||
    status === "canceled";

  return (
    <FitFoModal animationType="slide" presentationStyle="fullScreen" visible>
      <View style={[styles.root, { paddingTop: topInset, paddingBottom: bottomInset }]}>
        {status === "active" && join ? (
          <PrivateCallSession
            ending={busy}
            join={join}
            mediaMode={call.media_mode || "video"}
            peerLabel={peerLabel}
            themeMode={themeMode}
            onEnd={onEnd}
          />
        ) : (
          <View style={styles.center}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {peerLabel.trim().charAt(0).toUpperCase() || "?"}
              </Text>
            </View>
            <Text style={styles.name}>{peerLabel}</Text>
            <Text style={styles.status}>
              {status === "ringing" && role === "coach"
                ? "Calling…"
                : status === "ringing" && role === "client"
                  ? "Incoming call"
                  : status === "declined"
                    ? "Declined"
                    : status === "missed"
                      ? "No answer"
                      : status === "canceled"
                        ? "Canceled"
                        : status === "ended"
                          ? "Call ended"
                          : status}
            </Text>
            {error ? <Text style={styles.error}>{error}</Text> : null}

            {status === "ringing" && role === "coach" ? (
              <Pressable disabled={busy} onPress={onCancel} style={styles.endBtn}>
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <>
                    <Ionicons color="#fff" name="close" size={20} />
                    <Text style={styles.endBtnText}>Cancel</Text>
                  </>
                )}
              </Pressable>
            ) : null}

            {status === "ringing" && role === "client" ? (
              <View style={styles.row}>
                <Pressable disabled={busy} onPress={onDecline} style={styles.declineBtn}>
                  <Ionicons color="#fff" name="close" size={22} />
                  <Text style={styles.endBtnText}>Decline</Text>
                </Pressable>
                <Pressable disabled={busy} onPress={onAnswer} style={styles.answerBtn}>
                  {busy ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <Ionicons color="#fff" name="call" size={22} />
                      <Text style={styles.endBtnText}>Answer</Text>
                    </>
                  )}
                </Pressable>
              </View>
            ) : null}

            {terminal ? (
              <Pressable onPress={onDismissTerminal || onEnd} style={styles.doneBtn}>
                <Text style={styles.doneBtnText}>Done</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    </FitFoModal>
  );
}

/** Coach-side controller: start → poll → join on active → end/cancel. */
export function useCoachPrivateCall(opts: {
  token: string | null;
  clientId: string;
  peerLabel: string;
  startPrivateCall: (
    token: string,
    clientId: string,
    mediaMode?: "video" | "audio",
  ) => Promise<PrivateCall>;
  getCall: (token: string, callId: string) => Promise<PrivateCall>;
  cancelCall: (token: string, callId: string) => Promise<PrivateCall>;
  endCall: (token: string, callId: string) => Promise<PrivateCall>;
  joinCall: (token: string, callId: string) => Promise<PrivateCall>;
}) {
  const [call, setCall] = useState<PrivateCall | null>(null);
  const [join, setJoin] = useState<PrivateCallJoin | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPoll = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const clear = useCallback(() => {
    stopPoll();
    setCall(null);
    setJoin(null);
    setError(null);
    setBusy(false);
  }, [stopPoll]);

  const start = useCallback(
    async (mediaMode: "video" | "audio" = "video") => {
      if (!opts.token || busy) return;
      setBusy(true);
      setError(null);
      try {
        const started = await opts.startPrivateCall(opts.token, opts.clientId, mediaMode);
        setCall(started);
        stopPoll();
        pollRef.current = setInterval(async () => {
          try {
            const next = await opts.getCall(opts.token!, started.id);
            setCall(next);
            if (next.status === "active") {
              stopPoll();
              const joined = await opts.joinCall(opts.token!, started.id);
              setCall(joined);
              setJoin(joined.join || null);
            } else if (
              next.status === "declined" ||
              next.status === "missed" ||
              next.status === "canceled" ||
              next.status === "ended"
            ) {
              stopPoll();
            }
          } catch {
            // keep polling
          }
        }, 1500);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn’t start the call.");
      } finally {
        setBusy(false);
      }
    },
    [busy, opts, stopPoll],
  );

  const cancel = useCallback(async () => {
    if (!opts.token || !call) return;
    setBusy(true);
    try {
      const next = await opts.cancelCall(opts.token, call.id);
      setCall(next);
      stopPoll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t cancel.");
    } finally {
      setBusy(false);
    }
  }, [call, opts, stopPoll]);

  const end = useCallback(async () => {
    if (!opts.token || !call) {
      clear();
      return;
    }
    setBusy(true);
    try {
      const next = await opts.endCall(opts.token, call.id);
      setCall(next);
      setJoin(null);
      stopPoll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t end the call.");
    } finally {
      setBusy(false);
    }
  }, [call, clear, opts, stopPoll]);

  useEffect(() => () => stopPoll(), [stopPoll]);

  return { call, join, busy, error, peerLabel: opts.peerLabel, start, cancel, end, clear };
}

function createStyles(theme: Theme) {
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: "#0b0b0b",
      paddingHorizontal: 20,
    },
    center: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    avatar: {
      width: 96,
      height: 96,
      borderRadius: 48,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 8,
    },
    avatarText: { fontFamily: F.bold, fontSize: 40, color: "#fff" },
    name: { fontFamily: F.semiBold, fontSize: 24, color: "#fff" },
    status: { fontFamily: F.regular, fontSize: 16, color: "rgba(255,255,255,0.7)" },
    error: { fontFamily: F.regular, fontSize: 14, color: "#fda4af", textAlign: "center" },
    row: { flexDirection: "row", gap: 16, marginTop: 28 },
    endBtn: {
      marginTop: 28,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: "#e11d48",
      paddingHorizontal: 22,
      paddingVertical: 14,
      borderRadius: 999,
    },
    declineBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: "#e11d48",
      paddingHorizontal: 20,
      paddingVertical: 14,
      borderRadius: 999,
    },
    answerBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: "#16a34a",
      paddingHorizontal: 20,
      paddingVertical: 14,
      borderRadius: 999,
    },
    endBtnText: { fontFamily: F.semiBold, fontSize: 16, color: "#fff" },
    doneBtn: {
      marginTop: 28,
      paddingHorizontal: 28,
      paddingVertical: 12,
      borderRadius: 999,
      backgroundColor: "rgba(255,255,255,0.15)",
    },
    doneBtnText: { fontFamily: F.semiBold, fontSize: 16, color: "#fff" },
  });
}
