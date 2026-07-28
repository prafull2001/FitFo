import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { useCoachTabBarFooterInset, useTabBarScrollPadding } from "../../lib/tabBarLayout";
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
type CallsTab = "live" | "one_on_one" | "schedule";

const PAGE_GAP = 16;

const CALLS_TABS: { id: CallsTab; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "one_on_one", label: "1:1" },
  { id: "schedule", label: "Schedule" },
];

interface CoachCallsScreenProps {
  session: CoachSession;
  themeMode?: ThemeMode;
}

/**
 * Calls — Live / 1:1 / Schedule tabs so only one mode is on screen at a time.
 */
export function CoachCallsScreen({ session, themeMode = "dark" }: CoachCallsScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const coachTabBarPad = useCoachTabBarFooterInset();
  const scrollBottomPad = Math.max(tabBarScrollPad, coachTabBarPad);

  const [tab, setTab] = useState<CallsTab>("live");
  const [current, setCurrent] = useState<CoachLiveCurrent | null>(null);
  const [live, setLive] = useState<CoachLiveStart | null>(null);
  const [isPublic, setIsPublic] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const serverLive = Boolean(current?.status && current.status !== "none");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCurrent(await getCurrentLive(session.token));
    } catch {
      /* offline */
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
          : await startLive(session.token, "Live coaching", isPublic);
      setLive(payload);
      await load();
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t start live.");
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
      setError(err instanceof CoachApiError ? err.message : "Couldn’t end live.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Calls</Text>
      </View>

      {!live && !loading ? (
        <View style={styles.tabRow}>
          {CALLS_TABS.map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setTab(item.id)}
                style={({ pressed }) => [
                  styles.tabBtn,
                  active ? styles.tabBtnOn : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Text style={[styles.tabLabel, active ? styles.tabLabelOn : null]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: scrollBottomPad }]}
        keyboardShouldPersistTaps="handled"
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
            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </>
        ) : (
          <View style={styles.stack}>
            {tab === "live" ? (
              serverLive ? (
                <View style={styles.reconnectCard}>
                  <View style={styles.livePill}>
                    <View style={styles.liveDot} />
                    <Text style={styles.livePillText}>Live</Text>
                  </View>
                  <Text numberOfLines={1} style={styles.reconnectTitle}>
                    {current?.title || "Live coaching"}
                  </Text>
                  <View style={styles.reconnectActions}>
                    <Pressable
                      disabled={busy}
                      onPress={() => void goLive()}
                      style={({ pressed }) => [
                        styles.joinBtn,
                        busy ? styles.disabled : null,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      {busy ? (
                        <ActivityIndicator color={theme.colors.background} size="small" />
                      ) : (
                        <>
                          <Ionicons color={theme.colors.background} name="videocam" size={18} />
                          <Text style={styles.joinBtnText}>Join</Text>
                        </>
                      )}
                    </Pressable>
                    <Pressable
                      disabled={busy}
                      onPress={() => void stopLive()}
                      style={({ pressed }) => [
                        styles.endBtn,
                        busy ? styles.disabled : null,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      <Text style={styles.endBtnText}>End</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View style={styles.liveBlock}>
                  <Pressable
                    disabled={busy}
                    onPress={() => void goLive()}
                    style={({ pressed }) => [
                      styles.heroCard,
                      busy ? styles.disabled : null,
                      pressed ? styles.pressed : null,
                    ]}
                  >
                    <View style={styles.heroIcon}>
                      {busy ? (
                        <ActivityIndicator color={theme.colors.background} size="small" />
                      ) : (
                        <Ionicons color={theme.colors.background} name="videocam" size={22} />
                      )}
                    </View>
                    <View style={styles.heroCopy}>
                      <Text style={styles.heroTitle}>Go live</Text>
                      <Text style={styles.heroSub}>
                        {isPublic ? "Visible to everyone" : "Clients only"}
                      </Text>
                    </View>
                    <Ionicons color={theme.colors.background} name="chevron-forward" size={20} />
                  </Pressable>

                  <View style={styles.audienceBlock}>
                    <Text style={styles.audienceHint}>Who can watch</Text>
                    <View style={styles.audienceRow}>
                      {(
                        [
                          {
                            id: "community" as const,
                            label: "Clients",
                            icon: "people" as const,
                            public: false,
                          },
                          {
                            id: "app" as const,
                            label: "Everyone",
                            icon: "globe-outline" as const,
                            public: true,
                          },
                        ] as const
                      ).map((opt) => {
                        const active = isPublic === opt.public;
                        return (
                          <Pressable
                            key={opt.id}
                            accessibilityLabel={`Watch audience: ${opt.label}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            onPress={() => setIsPublic(opt.public)}
                            style={({ pressed }) => [
                              styles.audienceBtn,
                              active ? styles.audienceBtnOn : null,
                              pressed ? styles.pressed : null,
                            ]}
                          >
                            <Ionicons
                              color={active ? theme.colors.primary : theme.colors.textMuted}
                              name={opt.icon}
                              size={16}
                            />
                            <Text
                              style={[
                                styles.audienceLabel,
                                active ? styles.audienceLabelOn : null,
                              ]}
                            >
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                </View>
              )
            ) : null}

            {tab === "one_on_one" ? (
              <CoachOneOnOneCallCard
                hideHeader
                session={session}
                themeMode={themeMode}
              />
            ) : null}

            {tab === "schedule" ? (
              <CoachNextCallCard
                hideHeader
                themeMode={themeMode}
                token={session.token}
              />
            ) : null}

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: {
      paddingBottom: 8,
      paddingHorizontal: 20,
      paddingTop: 8,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 26,
      letterSpacing: -0.5,
    },
    tabRow: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 14,
      flexDirection: "row",
      gap: 4,
      marginBottom: 4,
      marginHorizontal: 20,
      marginTop: 10,
      padding: 4,
    },
    tabBtn: {
      alignItems: "center",
      borderRadius: 11,
      flex: 1,
      justifyContent: "center",
      minHeight: 36,
      paddingHorizontal: 8,
      paddingVertical: 8,
    },
    tabBtnOn: {
      backgroundColor: colors.primary,
    },
    tabLabel: {
      color: colors.textMuted,
      fontFamily: F.bold,
      fontSize: 14,
    },
    tabLabelOn: {
      color: colors.background,
    },
    scroll: {
      paddingHorizontal: 20,
      paddingTop: 14,
    },
    stack: {
      gap: PAGE_GAP,
    },
    centered: {
      alignItems: "center",
      paddingTop: 56,
    },
    liveBlock: {
      gap: PAGE_GAP,
    },
    heroCard: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 20,
      flexDirection: "row",
      gap: 14,
      minHeight: 76,
      paddingHorizontal: 16,
      paddingVertical: 16,
      ...theme.shadows.primary,
    },
    heroIcon: {
      alignItems: "center",
      backgroundColor: `${colors.background}2E`,
      borderRadius: 22,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    heroCopy: {
      flex: 1,
      gap: 2,
    },
    heroTitle: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 17,
    },
    heroSub: {
      color: colors.background,
      fontFamily: F.medium,
      fontSize: 13,
      opacity: 0.75,
    },
    audienceBlock: {
      gap: 8,
    },
    audienceHint: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
    },
    audienceRow: {
      flexDirection: "row",
      gap: 8,
    },
    audienceBtn: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      flex: 1,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    audienceBtnOn: {
      backgroundColor: "rgba(255,111,34,0.12)",
      borderColor: "rgba(255,111,34,0.4)",
    },
    audienceLabel: {
      color: colors.textMuted,
      fontFamily: F.bold,
      fontSize: 14,
    },
    audienceLabelOn: {
      color: colors.primary,
    },
    reconnectCard: {
      backgroundColor: colors.surface,
      borderColor: "rgba(255,111,34,0.35)",
      borderRadius: 20,
      borderWidth: 1,
      gap: 12,
      padding: 16,
    },
    livePill: {
      alignItems: "center",
      alignSelf: "flex-start",
      backgroundColor: "rgba(255,59,48,0.14)",
      borderRadius: 999,
      flexDirection: "row",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    liveDot: {
      backgroundColor: colors.error,
      borderRadius: 4,
      height: 8,
      width: 8,
    },
    livePillText: {
      color: colors.error,
      fontFamily: F.bold,
      fontSize: 12,
    },
    reconnectTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    reconnectActions: {
      flexDirection: "row",
      gap: 10,
    },
    joinBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 14,
      flex: 1,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 48,
    },
    joinBtnText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 15,
    },
    endBtn: {
      alignItems: "center",
      borderColor: colors.error,
      borderRadius: 14,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 18,
    },
    endBtnText: {
      color: colors.error,
      fontFamily: F.bold,
      fontSize: 15,
    },
    disabled: { opacity: 0.5 },
    pressed: { opacity: 0.88 },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 14,
    },
  });
}
