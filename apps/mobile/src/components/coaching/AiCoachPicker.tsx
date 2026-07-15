import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  AiCoachApiError,
  AiCoachOption,
  AiCoachSelection,
  fetchAiCoachOptions,
  formatAiCoachLockDate,
  setAiCoachSelection,
} from "../../lib/aiCoach";
import { F } from "../../lib/fonts";
import { getTheme, radii, type ThemeMode } from "../../theme";

interface AiCoachPickerProps {
  accessToken?: string | null;
  currentSelection?: AiCoachSelection | null;
  themeMode?: ThemeMode;
  onSelected: (selection: AiCoachSelection) => void;
}

export function AiCoachPicker({
  accessToken = null,
  currentSelection = null,
  themeMode = "dark",
  onSelected,
}: AiCoachPickerProps) {
  const theme = getTheme(themeMode);
  const accent = theme.colors.primary;
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [options, setOptions] = useState<AiCoachOption[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingCreatorId, setPendingCreatorId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetchAiCoachOptions(accessToken);
      setOptions(response.items);
    } catch (err) {
      const message =
        err instanceof AiCoachApiError ? err.message : "Could not load coaches.";
      setError(message);
      setOptions([]);
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const confirmPick = useCallback(
    (option: AiCoachOption) => {
      const lockLabel = formatAiCoachLockDate(
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      );
      Alert.alert(
        `Train with ${option.coach_name}?`,
        `You'll chat with their brain for 30 days. ${
          lockLabel ? `You can switch after ${lockLabel}.` : "Switching locks for one month."
        }`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Lock in",
            onPress: () => {
              void (async () => {
                setPendingCreatorId(option.creator_id);
                setError(null);
                try {
                  const selection = await setAiCoachSelection(
                    option.creator_id,
                    accessToken,
                  );
                  onSelected(selection);
                } catch (err) {
                  const message =
                    err instanceof AiCoachApiError
                      ? err.message
                      : "Could not save your pick.";
                  setError(message);
                } finally {
                  setPendingCreatorId(null);
                }
              })();
            },
          },
        ],
      );
    },
    [accessToken, onSelected],
  );

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={accent} size="small" />
        <Text style={styles.loadingText}>Loading coaches…</Text>
      </View>
    );
  }

  if (!options || options.length === 0) {
    return (
      <View style={styles.centered}>
        <Ionicons color={theme.colors.textSecondary} name="sparkles-outline" size={28} />
        <Text style={styles.emptyTitle}>Coaches coming soon</Text>
        <Text style={styles.emptyBody}>
          {error ??
            "Platform coaches with trained brains will show up here as their knowledge bases go live."}
        </Text>
        {error ? (
          <Pressable onPress={() => void load()} style={styles.retryButton}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const lockedCoachName = currentSelection?.coach_name;
  const lockedUntilLabel = formatAiCoachLockDate(currentSelection?.locked_until);

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.headline}>Pick whose brain you want</Text>
      <Text style={styles.subhead}>
        Each coach is trained on their own content. Once you pick, you're locked in for 30 days.
      </Text>

      {lockedCoachName && !currentSelection?.can_switch ? (
        <View style={styles.lockBanner}>
          <Ionicons color={accent} name="lock-closed" size={16} />
          <Text style={styles.lockBannerText}>
            Training with {lockedCoachName}
            {lockedUntilLabel ? ` until ${lockedUntilLabel}` : ""}.
          </Text>
        </View>
      ) : null}

      {error ? <Text style={styles.inlineError}>{error}</Text> : null}

      {options.map((option) => {
        const isCurrent = currentSelection?.creator_id === option.creator_id;
        const isPending = pendingCreatorId === option.creator_id;
        const locked =
          Boolean(currentSelection) &&
          !currentSelection?.can_switch &&
          !isCurrent;

        return (
          <Pressable
            key={option.creator_id}
            accessibilityRole="button"
            disabled={locked || isPending}
            onPress={() => confirmPick(option)}
            style={({ pressed }) => [
              styles.card,
              isCurrent && styles.cardCurrent,
              (pressed || isPending) && !locked && styles.cardPressed,
              locked && styles.cardLocked,
            ]}
          >
            <View style={styles.cardRow}>
              {option.avatar_url ? (
                <Image
                  source={{ uri: option.avatar_url }}
                  style={styles.avatar}
                  contentFit="cover"
                />
              ) : (
                <View style={styles.avatarFallback}>
                  <Ionicons color="#fff" name="person" size={18} />
                </View>
              )}
              <View style={styles.cardCopy}>
                <Text style={styles.coachName}>{option.coach_name}</Text>
                {option.tagline ? (
                  <Text numberOfLines={2} style={styles.tagline}>
                    {option.tagline}
                  </Text>
                ) : (
                  <Text style={styles.tagline}>@{option.handle}</Text>
                )}
              </View>
              {isPending ? (
                <ActivityIndicator color={accent} size="small" />
              ) : isCurrent ? (
                <Ionicons color={accent} name="checkmark-circle" size={22} />
              ) : locked ? (
                <Ionicons color={theme.colors.textSecondary} name="lock-closed" size={18} />
              ) : (
                <Ionicons color={accent} name="chevron-forward" size={18} />
              )}
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    scrollContent: {
      paddingHorizontal: 20,
      paddingBottom: 32,
      gap: 12,
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 28,
      gap: 10,
    },
    loadingText: {
      fontFamily: F.regular,
      fontSize: 14,
      color: theme.colors.textSecondary,
    },
    emptyTitle: {
      fontFamily: F.semiBold,
      fontSize: 18,
      color: theme.colors.textPrimary,
      marginTop: 8,
    },
    emptyBody: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
      textAlign: "center",
    },
    retryButton: {
      marginTop: 8,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: radii.md,
      backgroundColor: theme.colors.surfaceElevated,
    },
    retryText: {
      fontFamily: F.medium,
      fontSize: 14,
      color: theme.colors.primary,
    },
    headline: {
      fontFamily: F.bold,
      fontSize: 24,
      lineHeight: 30,
      color: theme.colors.textPrimary,
      marginTop: 8,
    },
    subhead: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
      marginBottom: 8,
    },
    lockBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 12,
      borderRadius: radii.md,
      backgroundColor: theme.colors.surfaceElevated,
    },
    lockBannerText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textPrimary,
    },
    inlineError: {
      fontFamily: F.regular,
      fontSize: 13,
      color: theme.colors.danger,
    },
    card: {
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      padding: 14,
    },
    cardCurrent: {
      borderColor: theme.colors.primary,
    },
    cardPressed: {
      opacity: 0.9,
    },
    cardLocked: {
      opacity: 0.55,
    },
    cardRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    avatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: theme.colors.surfaceElevated,
    },
    avatarFallback: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceElevated,
    },
    cardCopy: {
      flex: 1,
      gap: 2,
    },
    coachName: {
      fontFamily: F.semiBold,
      fontSize: 16,
      color: theme.colors.textPrimary,
    },
    tagline: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },
  });
}
