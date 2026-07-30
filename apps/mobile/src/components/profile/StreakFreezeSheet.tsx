import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FitFoModal } from "../../lib/appInsets";
import { Text } from "../LocalizedText";
import {
  consumeStreakFreeze,
  fetchStreakFreezes,
  type StreakFreezeState,
} from "../../lib/streakFreezeApi";
import { getTheme, type ThemeMode } from "../../theme";

const FLAME_COLOR = "#FF6F22";
const FREEZE_COLOR = "#4FB8FF";

interface StreakFreezeSheetProps {
  visible: boolean;
  onDismiss: () => void;
  accessToken: string | null;
  streakDays: number;
  themeMode?: ThemeMode;
  /** Fired after a freeze is spent so callers can refresh streak + history. */
  onConsumed?: () => void;
}

/** "2026-07-28" → "Mon, Jul 28" without timezone drift (parse as local). */
function formatLocalDay(isoDay: string): string {
  const [year, month, day] = isoDay.split("-").map((part) => Number(part));
  if (!year || !month || !day) {
    return isoDay;
  }
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function StreakFreezeSheet({
  visible,
  onDismiss,
  accessToken,
  streakDays,
  themeMode = "dark",
  onConsumed,
}: StreakFreezeSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, insets.bottom);

  const [state, setState] = useState<StreakFreezeState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [consumingDay, setConsumingDay] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [repairedDay, setRepairedDay] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accessToken) {
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      setState(await fetchStreakFreezes(accessToken));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't load streak freezes.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    if (visible) {
      setRepairedDay(null);
      void load();
    }
  }, [load, visible]);

  const handleConsume = useCallback(
    async (day: string) => {
      if (!accessToken || consumingDay) {
        return;
      }
      setConsumingDay(day);
      setError(null);
      try {
        await consumeStreakFreeze(accessToken, day);
        setRepairedDay(day);
        await load();
        onConsumed?.();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Couldn't use that freeze.",
        );
      } finally {
        setConsumingDay(null);
      }
    },
    [accessToken, consumingDay, load, onConsumed],
  );

  const balance = state?.balance ?? 0;
  const maxBalance = state?.maxBalance ?? 3;
  const freezableDays = state?.freezableDays ?? [];
  const canRepair = balance > 0 && freezableDays.length > 0;

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onDismiss}
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close streak freezes"
          accessibilityRole="button"
          onPress={onDismiss}
          style={styles.backdropTap}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />

          <View style={styles.headerRow}>
            <View style={styles.streakBadge}>
              <Ionicons
                color={streakDays > 0 ? FLAME_COLOR : theme.colors.textMuted}
                name={streakDays > 0 ? "flame" : "flame-outline"}
                size={22}
              />
              <Text style={styles.streakValue}>{streakDays}</Text>
              <Text style={styles.streakLabel}>day streak</Text>
            </View>
            <View style={styles.freezeBadge}>
              {Array.from({ length: maxBalance }, (_, index) => (
                <Ionicons
                  key={index}
                  color={
                    index < balance ? FREEZE_COLOR : theme.colors.borderSoft
                  }
                  name="snow"
                  size={20}
                />
              ))}
            </View>
          </View>

          <Text style={styles.title}>Streak freezes</Text>
          <Text style={styles.body}>
            A freeze covers one missed day so your streak survives. You earn
            one every 7-day streak milestone and can bank up to {maxBalance}.
          </Text>

          {isLoading && !state ? (
            <ActivityIndicator color={theme.colors.textMuted} />
          ) : null}

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          {repairedDay ? (
            <View style={styles.repairedCard}>
              <Ionicons color={FREEZE_COLOR} name="snow" size={18} />
              <Text style={styles.repairedText}>
                {formatLocalDay(repairedDay)} is covered — streak saved.
              </Text>
            </View>
          ) : null}

          {state && freezableDays.length > 0 ? (
            <View style={styles.daysBlock}>
              <Text style={styles.daysHeading}>MISSED DAYS</Text>
              {freezableDays.map((day) => (
                <View key={day} style={styles.dayRow}>
                  <Text style={styles.dayLabel}>{formatLocalDay(day)}</Text>
                  <Pressable
                    accessibilityLabel={`Use a streak freeze on ${formatLocalDay(day)}`}
                    accessibilityRole="button"
                    disabled={balance <= 0 || consumingDay !== null}
                    onPress={() => void handleConsume(day)}
                    style={({ pressed }) => [
                      styles.useButton,
                      balance <= 0 ? styles.useButtonDisabled : null,
                      pressed && balance > 0 ? styles.useButtonPressed : null,
                    ]}
                  >
                    {consumingDay === day ? (
                      <ActivityIndicator
                        color={theme.colors.background}
                        size="small"
                      />
                    ) : (
                      <Text style={styles.useButtonText}>Use freeze</Text>
                    )}
                  </Pressable>
                </View>
              ))}
              {!canRepair && balance <= 0 ? (
                <Text style={styles.noBalanceHint}>
                  No freezes banked yet — hit your next 7-day milestone to earn
                  one.
                </Text>
              ) : null}
            </View>
          ) : null}

          {state && freezableDays.length === 0 ? (
            <View style={styles.allCoveredCard}>
              <Ionicons
                color={theme.colors.textSecondary}
                name="checkmark-circle"
                size={18}
              />
              <Text style={styles.allCoveredText}>
                No missed days this week — every day is covered.
              </Text>
            </View>
          ) : null}

          <Pressable
            accessibilityLabel="Done"
            accessibilityRole="button"
            onPress={onDismiss}
            style={({ pressed }) => [
              styles.secondaryButton,
              pressed ? styles.secondaryButtonPressed : null,
            ]}
          >
            <Text style={styles.secondaryButtonText}>Done</Text>
          </Pressable>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  bottomInset: number,
) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    backdropTap: {
      flex: 1,
    },
    sheet: {
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: theme.colors.background,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: Math.max(bottomInset, 16) + 8,
      gap: 14,
    },
    handle: {
      alignSelf: "center",
      width: 42,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 4,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    streakBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    streakValue: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },
    streakLabel: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    freezeBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    repairedCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(79, 184, 255, 0.12)"
          : "rgba(79, 184, 255, 0.14)",
    },
    repairedText: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    daysBlock: {
      gap: 10,
    },
    daysHeading: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
    },
    dayRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    dayLabel: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    useButton: {
      minWidth: 104,
      minHeight: 36,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 14,
      backgroundColor: FREEZE_COLOR,
    },
    useButtonPressed: {
      opacity: 0.85,
    },
    useButtonDisabled: {
      backgroundColor: theme.colors.borderSoft,
    },
    useButtonText: {
      color: theme.colors.background,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    noBalanceHint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    allCoveredCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    allCoveredText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    secondaryButton: {
      minHeight: 46,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    secondaryButtonPressed: {
      opacity: 0.85,
    },
    secondaryButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
