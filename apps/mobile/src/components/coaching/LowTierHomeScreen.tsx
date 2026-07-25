import { useMemo } from "react";
import { Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { HubCoachHeader } from "../coachhub/HubCoachHeader";
import type { CoachingHubCoach } from "../../lib/api";

/** A single daily-checklist destination. */
export interface LowTierChecklistItem {
  key: string;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
  accent: string;
  done?: boolean;
  onPress: () => void;
}

/** "Plan Your Week" availability planner (drives the training schedule). */
export interface LowTierPlanWeek {
  days: { key: string; label: string; available: boolean }[];
  onToggleDay: (key: string) => void;
  onSave: () => void;
  saving: boolean;
  dirty: boolean;
  error?: string | null;
}

interface LowTierHomeScreenProps {
  greetingName?: string | null;
  subtitle?: string | null;
  coachName?: string | null;
  coachAvatarUrl?: string | null;
  /**
   * When supplied, renders the shared orange gradient coach header
   * (the "Your coaches … Active" card used on the profile / hub) instead of
   * the plain fallback row.
   */
  coach?: CoachingHubCoach | null;
  communityName?: string | null;
  coachIsLive?: boolean;
  items: LowTierChecklistItem[];
  /** "Plan Your Week" busy/available planner; omit to hide the card. */
  planWeek?: LowTierPlanWeek | null;
  themeMode?: ThemeMode;
  onOpenProfile?: () => void;
}

function greetingForNow(name?: string | null): string {
  const hour = new Date().getHours();
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = name?.trim() ? name.trim().split(/\s+/)[0] : null;
  return first ? `${part}, ${first}` : part;
}

function coachInitials(name: string | null | undefined): string {
  const parts = (name ?? "Coach")
    .trim()
    .split(/\s+/)
    .filter((part) => /[a-z0-9]/i.test(part));
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0]?.slice(0, 2) ?? "CO").toUpperCase();
}

/**
 * The low-tier (self-serve / community) landing — a port of the
 * fitfo.app/demo daily checklist. Presentational only: the parent wires each
 * row to a real coaching destination and supplies live status/subtitles.
 */
export function LowTierHomeScreen({
  greetingName,
  subtitle,
  coachName,
  coachAvatarUrl,
  coach,
  communityName,
  coachIsLive = false,
  items,
  planWeek,
  themeMode = "dark",
  onOpenProfile,
}: LowTierHomeScreenProps) {
  const theme = getTheme(themeMode);
  const scrollPad = useTabBarScrollPadding();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const doneCount = items.filter((item) => item.done).length;
  const progress = items.length > 0 ? doneCount / items.length : 0;
  const allDone = items.length > 0 && doneCount === items.length;

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: scrollPad }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.topRow}>
        <View style={styles.greetingWrap}>
          <Text style={styles.greeting} numberOfLines={1}>
            {greetingForNow(greetingName)}
          </Text>
          {subtitle ? (
            <Text style={styles.greetingSub} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {onOpenProfile ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Profile"
            onPress={onOpenProfile}
            hitSlop={8}
            style={({ pressed }) => [styles.profileBtn, pressed ? styles.profileBtnPressed : null]}
          >
            <Ionicons name="person-outline" size={20} color={theme.colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      {coach ? (
        <HubCoachHeader
          coach={coach}
          communityName={communityName}
          themeMode={themeMode}
          isLive={coachIsLive}
        />
      ) : coachName ? (
        <View style={styles.coachHeader}>
          {coachAvatarUrl ? (
            <Image source={{ uri: coachAvatarUrl }} style={styles.coachAvatar} />
          ) : (
            <View style={[styles.coachAvatar, styles.coachAvatarFallback]}>
              <Text style={styles.coachInitials}>{coachInitials(coachName)}</Text>
            </View>
          )}
          <View style={styles.coachMeta}>
            <Text style={styles.coachEyebrow}>YOUR COACH</Text>
            <Text style={styles.coachName} numberOfLines={1}>
              {coachName}
            </Text>
          </View>
        </View>
      ) : null}

      <View style={styles.card}>
        <View style={styles.cardHead}>
          <Text style={styles.cardTitle}>Today&apos;s checklist</Text>
          <Text style={styles.cardCount}>
            {doneCount} of {items.length} done
          </Text>
        </View>

        <View style={styles.track}>
          <View style={[styles.trackFill, { width: `${progress * 100}%` }]} />
        </View>

        <View style={styles.rows}>
          {items.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              onPress={item.onPress}
              style={({ pressed }) => [
                styles.row,
                item.done ? styles.rowDone : null,
                pressed ? styles.rowPressed : null,
              ]}
            >
              <View
                style={[
                  styles.rowIcon,
                  {
                    backgroundColor: item.done
                      ? "rgba(49,196,141,0.16)"
                      : `${item.accent}1F`,
                  },
                ]}
              >
                <Ionicons
                  name={item.done ? "checkmark" : item.icon}
                  size={18}
                  color={item.done ? theme.colors.success : item.accent}
                />
              </View>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{item.title}</Text>
                <Text
                  style={[styles.rowSubtitle, item.done ? styles.rowSubtitleDone : null]}
                  numberOfLines={2}
                >
                  {item.subtitle}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
            </Pressable>
          ))}
        </View>

        {allDone ? (
          <Text style={styles.allDone}>Day complete — go post it in the community.</Text>
        ) : null}
      </View>

      {planWeek ? (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Text style={styles.cardTitle}>Plan Your Week</Text>
            <Text style={styles.cardCount}>
              {planWeek.days.filter((d) => d.available).length} training days
            </Text>
          </View>
          <Text style={styles.planHint}>
            Tap a day to mark it busy. We&apos;ll reshape your split around the days you can train.
          </Text>
          <View style={styles.weekRow}>
            {planWeek.days.map((day) => (
              <Pressable
                key={day.key}
                accessibilityRole="button"
                accessibilityState={{ selected: day.available }}
                accessibilityLabel={`${day.label} ${day.available ? "available" : "busy"}`}
                onPress={() => planWeek.onToggleDay(day.key)}
                disabled={planWeek.saving}
                style={({ pressed }) => [
                  styles.weekPill,
                  day.available ? styles.weekPillOn : null,
                  pressed ? styles.rowPressed : null,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.weekPillText, day.available ? styles.weekPillTextOn : null]}
                >
                  {day.label}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.weekPillTag, day.available ? styles.weekPillTagOn : null]}
                >
                  {day.available ? "Train" : "Busy"}
                </Text>
              </Pressable>
            ))}
          </View>
          {planWeek.error ? <Text style={styles.planError}>{planWeek.error}</Text> : null}
          {planWeek.dirty ? (
            <Pressable
              accessibilityRole="button"
              onPress={planWeek.onSave}
              disabled={planWeek.saving}
              style={({ pressed }) => [
                styles.planSave,
                pressed || planWeek.saving ? styles.planSavePressed : null,
              ]}
            >
              <Text style={styles.planSaveText}>
                {planWeek.saving ? "Updating…" : "Update my week"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    content: {
      paddingHorizontal: 16,
      paddingTop: 4,
      gap: 12,
    },
    topRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    greetingWrap: { flex: 1, minWidth: 0, paddingTop: 2 },
    profileBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    profileBtnPressed: { opacity: 0.7 },
    greeting: {
      fontFamily: F.bold,
      fontSize: 24,
      lineHeight: 30,
      letterSpacing: -0.6,
      color: theme.colors.textPrimary,
    },
    greetingSub: {
      marginTop: 2,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
    },
    coachHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      padding: 12,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    coachAvatar: { width: 44, height: 44, borderRadius: 22 },
    coachAvatarFallback: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceStrong,
    },
    coachInitials: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textSecondary,
    },
    coachMeta: { flex: 1, minWidth: 0 },
    coachEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.3,
      color: theme.colors.primary,
    },
    coachName: {
      marginTop: 1,
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.colors.textPrimary,
    },
    card: {
      gap: 12,
      borderRadius: 18,
      padding: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    cardHead: {
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
    },
    cardTitle: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textPrimary },
    cardCount: { fontFamily: F.bold, fontSize: 12, color: theme.colors.textMuted },
    track: {
      height: 6,
      borderRadius: 999,
      overflow: "hidden",
      backgroundColor: theme.colors.track,
    },
    trackFill: { height: "100%", borderRadius: 999, backgroundColor: theme.colors.primary },
    rows: { gap: 8 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 14,
      padding: 12,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
    },
    rowDone: {
      backgroundColor: "rgba(49,196,141,0.08)",
      borderColor: "rgba(49,196,141,0.38)",
    },
    rowPressed: { opacity: 0.9 },
    rowIcon: {
      width: 40,
      height: 40,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    rowText: { flex: 1, minWidth: 0 },
    rowTitle: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textPrimary },
    rowSubtitle: {
      marginTop: 1,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: theme.colors.textMuted,
    },
    rowSubtitleDone: { color: theme.colors.success },
    allDone: {
      fontFamily: F.medium,
      fontSize: 12,
      textAlign: "center",
      color: theme.colors.success,
    },
    planHint: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: theme.colors.textMuted,
    },
    weekRow: {
      flexDirection: "row",
      gap: 6,
    },
    weekPill: {
      flex: 1,
      flexBasis: 0,
      minWidth: 0,
      alignItems: "center",
      gap: 2,
      borderRadius: 12,
      paddingVertical: 8,
      paddingHorizontal: 2,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
    },
    weekPillOn: {
      backgroundColor: "rgba(255,111,34,0.14)",
      borderColor: "rgba(255,111,34,0.55)",
    },
    weekPillText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.textSecondary,
    },
    weekPillTextOn: { color: theme.colors.textPrimary },
    weekPillTag: {
      fontFamily: F.bold,
      fontSize: 9,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: theme.colors.textMuted,
    },
    weekPillTagOn: { color: theme.colors.primary },
    planError: {
      fontFamily: F.medium,
      fontSize: 12,
      color: theme.colors.error,
    },
    planSave: {
      alignItems: "center",
      borderRadius: 12,
      paddingVertical: 12,
      backgroundColor: theme.colors.primary,
    },
    planSavePressed: { opacity: 0.85 },
    planSaveText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: "#FFFFFF",
    },
  });
