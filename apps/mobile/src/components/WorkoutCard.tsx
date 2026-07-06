import { useEffect, useRef } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  getCreatorDisplayLabel,
  getRoutineBadgeLabelForDisplay,
  getRoutineMetaLabelForDisplay,
} from "../lib/fitfo";
import { getWorkoutImage } from "../lib/workoutImages";
import { getTheme } from "../theme";
import type { SavedRoutinePreview } from "../types";
import { coachingCardBorder } from "./coaching/coachingTabStyles";

// Kept for older imports. Use theme colors for actual rendering.
export const BRAND_ORANGE = "#FF6F22";

export function getBrandAccent(theme: ReturnType<typeof getTheme>): string {
  return theme.colors.primary;
}

export type WorkoutCardAccent = "saved" | "scheduled" | "lastHit";

const MONTH_ABBR = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

/** Pull {month, day} from a YYYY-MM-DD string for the calendar badge. */
function isoDateParts(iso: string): { month: string; day: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  return {
    month: MONTH_ABBR[Number.parseInt(m[2], 10) - 1] ?? "",
    day: String(Number.parseInt(m[3], 10)),
  };
}

function getSourcePlatform(
  sourceUrl: string | null | undefined,
): "tiktok" | "instagram" | "other" | null {
  if (!sourceUrl) {
    return null;
  }
  try {
    const host = new URL(sourceUrl).host.toLowerCase();
    if (host.includes("tiktok.com")) {
      return "tiktok";
    }
    if (host.includes("instagram.com")) {
      return "instagram";
    }
    return "other";
  } catch {
    return null;
  }
}

function getSourceIconName(
  platform: ReturnType<typeof getSourcePlatform>,
): keyof typeof Ionicons.glyphMap {
  if (platform === "tiktok") {
    return "logo-tiktok";
  }
  if (platform === "instagram") {
    return "logo-instagram";
  }
  return "link-outline";
}

function getSourceLabel(
  platform: ReturnType<typeof getSourcePlatform>,
): string {
  if (platform === "tiktok") {
    return "View on TikTok";
  }
  if (platform === "instagram") {
    return "View on Instagram";
  }
  return "Open source";
}

export function FeedbackCard({
  actionLabel,
  body,
  icon,
  isLoading = false,
  onAction,
  theme,
  title,
}: {
  actionLabel?: string;
  body: string;
  icon?: keyof typeof Ionicons.glyphMap;
  isLoading?: boolean;
  onAction?: () => void;
  theme: ReturnType<typeof getTheme>;
  title: string;
}) {
  const styles = createStyles(theme);

  return (
    <View style={styles.feedbackCard}>
      {isLoading ? (
        <ActivityIndicator color={getBrandAccent(theme)} size="small" />
      ) : icon ? (
        <Ionicons color={getBrandAccent(theme)} name={icon} size={20} />
      ) : null}
      <Text style={styles.feedbackTitle}>{title}</Text>
      <Text style={styles.feedbackBody}>{body}</Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} style={styles.retryButton}>
          <Text style={styles.retryButtonText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function WorkoutCard({
  accent,
  onOpen,
  onRemove,
  onReschedule,
  onSchedule,
  onStart,
  onViewed,
  removeLabel = "Unsave",
  routine,
  theme,
}: {
  accent: WorkoutCardAccent;
  onOpen: () => void;
  onRemove?: () => void;
  onReschedule?: () => void;
  onSchedule?: () => void;
  onStart: () => void;
  onViewed?: () => void;
  removeLabel?: string;
  routine: SavedRoutinePreview;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const isScheduled = accent === "scheduled";
  const isLastHit = accent === "lastHit";
  const accentColor = getBrandAccent(theme);
  const creatorHandle = getCreatorDisplayLabel(routine.sourceUrl, routine.title);
  const sourceUrl = routine.sourceUrl || null;
  const platform = getSourcePlatform(sourceUrl);
  const exercises = routine.workoutPlan?.blocks?.flatMap(
    (b) => b.exercises.map((e) => e.name),
  );
  const localThumb = getWorkoutImage(routine.title, exercises);
  const badgeLabel = isLastHit
    ? "LAST HIT ON"
    : getRoutineBadgeLabelForDisplay(routine.badgeLabel, { isScheduled });
  const displayMetaLeft = getRoutineMetaLabelForDisplay(routine.metaLeft);
  const displayMetaRight = getRoutineMetaLabelForDisplay(routine.metaRight);
  const scheduleParts =
    isScheduled && routine.scheduledFor ? isoDateParts(routine.scheduledFor) : null;

  const onViewedRef = useRef(onViewed);
  onViewedRef.current = onViewed;

  useEffect(() => {
    onViewedRef.current?.();
  }, [routine.id, routine.scheduledWorkoutId]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open workout: ${routine.title}`}
      onPress={onOpen}
      style={({ pressed }) => [
        styles.workoutCard,
        isScheduled ? styles.scheduledWorkoutCard : null,
        isLastHit ? styles.lastHitWorkoutCard : null,
        pressed ? styles.workoutCardPressed : null,
      ]}
    >
      {isScheduled ? (
        <Ionicons
          color={theme.colors.textMuted}
          name="chevron-forward"
          size={18}
          style={styles.scheduledChevron}
        />
      ) : (
        <View style={styles.workoutHeader}>
          {badgeLabel ? (
            isLastHit ? (
              <Text style={[styles.workoutBadgeText, { color: accentColor }]}>
                {badgeLabel}
              </Text>
            ) : (
              <View style={styles.workoutBadge}>
                <Text style={[styles.workoutBadgeText, { color: accentColor }]}>
                  {badgeLabel}
                </Text>
              </View>
            )
          ) : (
            <View style={styles.workoutHeaderSpacer} />
          )}
          <Ionicons
            color={theme.colors.textMuted}
            name="chevron-forward"
            size={18}
          />
        </View>
      )}

      {isLastHit ? (
        <View style={styles.lastHitBody}>
          <View style={styles.lastHitTextCol}>
            <Text numberOfLines={2} style={styles.workoutTitle}>
              {routine.title}
            </Text>

            {creatorHandle || sourceUrl ? (
              <View style={styles.sourceRow}>
                {creatorHandle ? (
                  <View style={styles.creatorChip}>
                    <Ionicons
                      color={accentColor}
                      name="person-circle-outline"
                      size={13}
                    />
                    <Text
                      style={[styles.creatorChipText, { color: accentColor }]}
                    >
                      {creatorHandle}
                    </Text>
                  </View>
                ) : null}
                {sourceUrl ? (
                  <Pressable
                    onPress={() => void Linking.openURL(sourceUrl)}
                    style={({ pressed }) => [
                      styles.sourceButton,
                      pressed ? styles.sourceButtonPressed : null,
                    ]}
                  >
                    <Ionicons
                      color={accentColor}
                      name={getSourceIconName(platform)}
                      size={13}
                    />
                    <Text
                      style={[styles.sourceButtonText, { color: accentColor }]}
                    >
                      {getSourceLabel(platform)}
                    </Text>
                    <Ionicons
                      color={accentColor}
                      name="open-outline"
                      size={12}
                    />
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {displayMetaLeft || displayMetaRight ? (
              <View style={styles.workoutMetaRow}>
                {displayMetaLeft ? (
                  <Text style={styles.workoutMeta}>{displayMetaLeft}</Text>
                ) : null}
                {displayMetaRight ? (
                  <Text style={styles.workoutMeta}>{displayMetaRight}</Text>
                ) : null}
              </View>
            ) : null}
          </View>

          {routine.thumbnailUrl ? (
            <View style={styles.lastHitThumb}>
              <Image
                source={{ uri: routine.thumbnailUrl }}
                style={styles.lastHitThumbImage}
                resizeMode="cover"
              />
            </View>
          ) : localThumb ? (
            <View style={styles.lastHitThumb}>
              <Image
                source={localThumb}
                style={styles.lastHitThumbImage}
                resizeMode="cover"
              />
            </View>
          ) : null}
        </View>
      ) : isScheduled ? (
        <View style={styles.scheduledBody}>
          {scheduleParts ? (
            <View style={styles.calBadge}>
              <View style={[styles.calBadgeTop, { backgroundColor: accentColor }]}>
                <Text style={styles.calBadgeMonth}>{scheduleParts.month}</Text>
              </View>
              <View style={styles.calBadgeDayWrap}>
                <Text style={styles.calBadgeDay}>{scheduleParts.day}</Text>
              </View>
            </View>
          ) : null}
          <View style={styles.scheduledTextCol}>
            <Text numberOfLines={2} style={[styles.workoutTitle, styles.scheduledWorkoutTitle]}>
              {routine.title}
            </Text>
            {displayMetaLeft || displayMetaRight ? (
              <View style={styles.workoutMetaRow}>
                {displayMetaLeft ? (
                  <Text style={styles.workoutMeta}>{displayMetaLeft}</Text>
                ) : null}
                {displayMetaLeft && displayMetaRight ? <View style={styles.metaDot} /> : null}
                {displayMetaRight ? (
                  <Text style={styles.workoutMeta}>{displayMetaRight}</Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      ) : (
        <>
          <Text numberOfLines={2} style={styles.workoutTitle}>
            {routine.title}
          </Text>
          {routine.description ? (
            <Text numberOfLines={2} style={styles.workoutDescription}>
              {routine.description}
            </Text>
          ) : null}

          {creatorHandle || sourceUrl ? (
            <View style={styles.sourceRow}>
              {creatorHandle ? (
                <View style={styles.creatorChip}>
                  <Ionicons
                    color={accentColor}
                    name="person-circle-outline"
                    size={13}
                  />
                  <Text
                    style={[styles.creatorChipText, { color: accentColor }]}
                  >
                    {creatorHandle}
                  </Text>
                </View>
              ) : null}
              {sourceUrl ? (
                <Pressable
                  onPress={() => void Linking.openURL(sourceUrl)}
                  style={({ pressed }) => [
                    styles.sourceButton,
                    pressed ? styles.sourceButtonPressed : null,
                  ]}
                >
                  <Ionicons
                    color={accentColor}
                    name={getSourceIconName(platform)}
                    size={13}
                  />
                  <Text
                    style={[styles.sourceButtonText, { color: accentColor }]}
                  >
                    {getSourceLabel(platform)}
                  </Text>
                  <Ionicons
                    color={accentColor}
                    name="open-outline"
                    size={12}
                  />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {displayMetaLeft || displayMetaRight ? (
            <View style={styles.workoutMetaRow}>
              {displayMetaLeft ? (
                <Text style={styles.workoutMeta}>{displayMetaLeft}</Text>
              ) : null}
              {displayMetaLeft && displayMetaRight ? (
                <View style={styles.metaDot} />
              ) : null}
              {displayMetaRight ? (
                <Text style={styles.workoutMeta}>{displayMetaRight}</Text>
              ) : null}
            </View>
          ) : null}
        </>
      )}

      <View style={[styles.actionRow, isScheduled ? styles.scheduledActionRow : null]}>
        <Pressable
          onPress={onStart}
          style={[styles.primaryButton, { backgroundColor: accentColor }]}
        >
          <Text style={styles.primaryButtonText}>Start Session</Text>
          {!isLastHit ? (
            <Ionicons color="#FFFFFF" name="play" size={13} />
          ) : null}
        </Pressable>
        {onSchedule ? (
          <Pressable
            onPress={onSchedule}
            style={({ pressed }) => [
              styles.iconButton,
              styles.scheduleIconButton,
              pressed ? styles.iconButtonPressed : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Schedule ${routine.title}`}
            hitSlop={6}
          >
            <Ionicons
              color={theme.colors.textPrimary}
              name="calendar-outline"
              size={20}
            />
          </Pressable>
        ) : null}
        {onReschedule ? (
          <Pressable
            onPress={onReschedule}
            style={({ pressed }) => [
              styles.iconButton,
              styles.scheduleIconButton,
              pressed ? styles.iconButtonPressed : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Change workout date"
            hitSlop={6}
          >
            <Ionicons
              color={theme.colors.textPrimary}
              name="calendar-outline"
              size={20}
            />
          </Pressable>
        ) : null}
        {onRemove ? (
          <Pressable
            onPress={onRemove}
            style={({ pressed }) => [
              styles.iconButton,
              styles.removeIconButton,
              pressed ? styles.iconButtonPressed : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel={removeLabel}
            hitSlop={6}
          >
            <Ionicons
              color={theme.colors.textPrimary}
              name="close"
              size={20}
            />
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    feedbackCard: {
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      padding: 24,
      alignItems: "center",
      gap: 10,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    feedbackTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    feedbackBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      textAlign: "center",
    },
    retryButton: {
      marginTop: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    retryButtonText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    workoutCard: {
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingVertical: 20,
      paddingHorizontal: 20,
      gap: 10,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    scheduledWorkoutCard: {
      borderRadius: 20,
      paddingVertical: 16,
      paddingHorizontal: 18,
      gap: 7,
      backgroundColor: theme.colors.surface,
      borderColor: coachingCardBorder(theme),
    },
    lastHitWorkoutCard: {
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.24)"
          : "rgba(15, 23, 42, 0.06)",
    },
    lastHitBody: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 14,
      marginTop: 4,
    },
    lastHitTextCol: {
      flex: 1,
      gap: 12,
    },
    lastHitThumb: {
      width: 116,
      height: 132,
      borderRadius: 18,
      overflow: "hidden",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    lastHitThumbImage: {
      width: "100%",
      height: "100%",
    },
    workoutHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    scheduledChevron: {
      position: "absolute",
      top: 16,
      right: 18,
      zIndex: 1,
    },
    workoutHeaderSpacer: {
      flex: 1,
    },
    workoutBadge: {
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    scheduledWorkoutBadge: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.10)",
    },
    workoutBadgeText: {
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    scheduledWorkoutBadgeText: {},
    workoutTitle: {
      marginTop: 2,
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },
    scheduledWorkoutTitle: {
      marginTop: 0,
      paddingRight: 28,
      fontSize: 19,
      lineHeight: 24,
      letterSpacing: -0.4,
    },
    workoutDescription: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    scheduledWorkoutDescription: {
      fontSize: 13,
      lineHeight: 19,
    },
    sourceRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 4,
    },
    creatorChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    creatorChipText: {
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    sourceButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    sourceButtonPressed: {
      opacity: 0.85,
    },
    sourceButtonText: {
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    workoutMetaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flexWrap: "wrap",
      marginTop: 2,
    },
    metaDot: {
      width: 3,
      height: 3,
      borderRadius: 999,
      backgroundColor: theme.colors.textMuted,
      opacity: 0.7,
    },
    workoutMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    scheduledBody: {
      flexDirection: "row",
      alignItems: "center",
      gap: 15,
    },
    scheduledTextCol: {
      flex: 1,
      minWidth: 0,
      gap: 5,
    },
    calBadge: {
      width: 46,
      height: 50,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    calBadgeTop: {
      width: "100%",
      paddingVertical: 2.5,
      alignItems: "center",
      justifyContent: "center",
    },
    calBadgeMonth: {
      color: "#FFFFFF",
      fontSize: 9,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.6,
    },
    calBadgeDayWrap: {
      flex: 1,
      width: "100%",
      alignItems: "center",
      justifyContent: "center",
    },
    calBadgeDay: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    workoutCardPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.995 }],
    },
    actionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 14,
    },
    scheduledActionRow: {
      marginTop: 10,
    },
    primaryButton: {
      flex: 1,
      flexDirection: "row",
      borderRadius: 999,
      paddingHorizontal: 18,
      paddingVertical: 13,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    primaryButtonText: {
      color: "#FFFFFF",
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    iconButton: {
      width: 44,
      height: 44,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.06)" : theme.colors.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.10)"
          : theme.colors.borderSoft,
    },
    iconButtonPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
    scheduleIconButton: {
      borderColor: theme.colors.borderSoft,
    },
    removeIconButton: {
      borderColor: theme.colors.borderSoft,
    },
  });
