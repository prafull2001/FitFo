import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  endLive,
  getCurrentLive,
  joinLiveAsHost,
  startLive,
  type CoachLiveCurrent,
  type CoachLiveStart,
  type CoachSession,
} from "../../lib/coachApi";
import { CoachLiveBroadcast } from "./CoachLiveBroadcast";
import { CoachLiveChatPanel } from "./CoachLiveChatPanel";
import { CoachNextCallCard } from "./CoachNextCallCard";
import { CoachOneOnOneCallCard } from "./CoachOneOnOneCallCard";

type Theme = ReturnType<typeof getTheme>;

interface CoachCallsScreenProps {
  session: CoachSession;
  themeMode?: ThemeMode;
}

/**
 * Calls — the coach live-session control (web CoachLiveControl). Starts/ends an
 * Agora-backed live room via `/live/start` + `/live-sessions/{id}/end`. The host
 * payload (app_id/channel/token) is surfaced so the broadcaster stage can attach
 * to it; this screen owns the session lifecycle.
 */
export function CoachCallsScreen({ session, themeMode = "dark" }: CoachCallsScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();

  const [current, setCurrent] = useState<CoachLiveCurrent | null>(null);
  const [live, setLive] = useState<CoachLiveStart | null>(null);
  const [title, setTitle] = useState("Live coaching");
  const [isPublic, setIsPublic] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isLive = (current?.status && current.status !== "none") || Boolean(live);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCurrent(await getCurrentLive(session.token));
    } catch {
      // non-fatal — treat as offline
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useEffect(() => {
    void load();
  }, [load]);

  const goLive = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload =
        current?.id && current.status === "live"
          ? await joinLiveAsHost(session.token, current.id)
          : await startLive(session.token, title.trim() || "Live coaching", isPublic);
      setLive(payload);
      await load();
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t start your live.");
    } finally {
      setBusy(false);
    }
  };

  const stopLive = async () => {
    const sessionId = live?.session_id || current?.id;
    if (!sessionId) {
      setLive(null);
      await load();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await endLive(session.token, sessionId);
      setLive(null);
      await load();
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t end your live.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: 8 }]}>
        <Text style={styles.title}>Calls</Text>
        <Text style={styles.sub}>
          Call one client 1:1, or go live with your community.
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: tabBarScrollPad }]}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : live ? (
          <>
            <CoachLiveBroadcast
              payload={live}
              sessionId={live.session_id}
              coachToken={session.token}
              ending={busy}
              onEnd={stopLive}
              themeMode={themeMode}
            />
            <CoachLiveChatPanel
              sessionId={live.session_id}
              themeMode={themeMode}
              token={session.token}
            />
            {error ? <Text style={[styles.errorText, { marginTop: 12 }]}>{error}</Text> : null}
          </>
        ) : (
          <View style={styles.card}>
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, isLive ? styles.statusDotLive : null]} />
              <Text style={styles.statusText}>{isLive ? "You’re live" : "Offline"}</Text>
            </View>

            {!isLive ? (
              <>
                <Text style={styles.fieldLabel}>Session title</Text>
                <TextInput
                  keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                  onChangeText={setTitle}
                  placeholder="Live coaching"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.input}
                  value={title}
                />
                <Pressable
                  onPress={() => setIsPublic((v) => !v)}
                  style={styles.toggleRow}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: isPublic }}
                >
                  <View style={[styles.checkbox, isPublic ? styles.checkboxOn : null]}>
                    {isPublic ? (
                      <Ionicons color={theme.colors.background} name="checkmark" size={15} />
                    ) : null}
                  </View>
                  <View style={styles.toggleTextWrap}>
                    <Text style={styles.toggleTitle}>Public live (free)</Text>
                    <Text style={styles.toggleSub}>
                      Anyone in the app can join — no coaching subscription needed.
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  disabled={busy}
                  onPress={goLive}
                  style={({ pressed }) => [styles.goBtn, busy ? styles.disabled : null, pressed ? styles.pressed : null]}
                >
                  {busy ? (
                    <ActivityIndicator color={theme.colors.background} size="small" />
                  ) : (
                    <>
                      <Ionicons color={theme.colors.background} name="radio" size={18} />
                      <Text style={styles.goBtnText}>Go live</Text>
                    </>
                  )}
                </Pressable>
              </>
            ) : (
              // Server reports an active session but we don't hold the host token
              // (e.g. the app was relaunched). Re-acquire it or end the session.
              <>
                <Text style={styles.liveTitle}>{current?.title || "Live coaching"}</Text>
                <Text style={styles.liveMeta}>
                  {current?.id
                    ? "Join as co-host or end the community live."
                    : "You have an active live session."}
                </Text>
                <Pressable
                  disabled={busy}
                  onPress={goLive}
                  style={({ pressed }) => [styles.goBtn, busy ? styles.disabled : null, pressed ? styles.pressed : null]}
                >
                  {busy ? (
                    <ActivityIndicator color={theme.colors.background} size="small" />
                  ) : (
                    <Text style={styles.goBtnText}>Join as co-host</Text>
                  )}
                </Pressable>
                <Pressable
                  disabled={busy}
                  onPress={stopLive}
                  style={({ pressed }) => [styles.endBtn, busy ? styles.disabled : null, pressed ? styles.pressed : null]}
                >
                  <Text style={styles.endBtnText}>End live</Text>
                </Pressable>
              </>
            )}

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </View>
        )}

        {!live ? (
          <>
            <CoachOneOnOneCallCard session={session} themeMode={themeMode} />
            <CoachNextCallCard token={session.token} themeMode={themeMode} />
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: { gap: 4, paddingBottom: 8, paddingHorizontal: 20, paddingTop: 4 },
    title: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 26, letterSpacing: -0.5 },
    sub: { color: colors.textSecondary, fontFamily: F.regular, fontSize: 15, lineHeight: 22 },
    scroll: { paddingHorizontal: 20, paddingTop: 8 },
    centered: { alignItems: "center", paddingTop: 56 },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      gap: 12,
      padding: 18,
    },
    statusRow: { alignItems: "center", flexDirection: "row", gap: 8 },
    statusDot: { backgroundColor: colors.textMuted, borderRadius: 5, height: 10, width: 10 },
    statusDotLive: { backgroundColor: colors.error },
    statusText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 15 },
    fieldLabel: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 12, letterSpacing: 0.3 },
    input: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 4,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 46,
      paddingHorizontal: 12,
    },
    toggleRow: { alignItems: "center", flexDirection: "row", gap: 12 },
    checkbox: {
      alignItems: "center",
      borderColor: colors.border,
      borderRadius: 5,
      borderWidth: 1.5,
      height: 24,
      justifyContent: "center",
      width: 24,
    },
    checkboxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    toggleTextWrap: { flex: 1, gap: 2 },
    toggleTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    toggleSub: { color: colors.textSecondary, fontFamily: F.regular, fontSize: 12, lineHeight: 16 },
    goBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 4,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 52,
    },
    goBtnText: { color: colors.background, fontFamily: F.black, fontSize: 16 },
    liveTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 16 },
    liveMeta: { color: colors.textSecondary, fontFamily: MONO, fontSize: 12 },
    endBtn: {
      alignItems: "center",
      borderColor: colors.error,
      borderRadius: 4,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 50,
    },
    endBtnText: { color: colors.error, fontFamily: F.bold, fontSize: 15 },
    disabled: { opacity: 0.5 },
    pressed: { opacity: 0.88 },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 14 },
  });
}
