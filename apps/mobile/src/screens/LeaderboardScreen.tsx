import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { getBrandAccent } from "../components/WorkoutCard";
import { useLeaderboard } from "../hooks/useLeaderboard";
import { getTheme, type ThemeMode } from "../theme";
import type { LeaderboardEntry } from "../types";

interface LeaderboardScreenProps {
  accessToken: string | null;
  onBack: () => void;
  themeMode?: ThemeMode;
}

const LIFT_FILTERS: Array<{ key: string; label: string; query: string | null }> = [
  { key: "overall", label: "Overall", query: null },
  { key: "bench", label: "Bench", query: "bench press" },
  { key: "squat", label: "Squat", query: "squat" },
  { key: "deadlift", label: "Deadlift", query: "deadlift" },
];

const MEDAL_COLORS = ["#F5C542", "#C0C7D1", "#CD8A4B"] as const;

function displayName(entry: LeaderboardEntry): string {
  const name = entry.full_name?.trim() || entry.username?.trim();
  return name || "Lifter";
}

function initialsFor(entry: LeaderboardEntry): string {
  const name = displayName(entry);
  const parts = name.replace(/^@/, "").split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return "?";
  }
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return `${first}${last}`.toUpperCase();
}

function bestLiftLine(entry: LeaderboardEntry): string {
  const weight = Math.round(entry.weight_lbs);
  const reps = entry.reps && entry.reps > 0 ? ` × ${entry.reps}` : "";
  return `${entry.exercise_name} · ${weight} lb${reps}`;
}

function Avatar({
  entry,
  size,
  theme,
}: {
  entry: LeaderboardEntry;
  size: number;
  theme: ReturnType<typeof getTheme>;
}) {
  const radius = size / 2;
  if (entry.avatar_url) {
    return (
      <Image
        source={{ uri: entry.avatar_url }}
        style={{ width: size, height: size, borderRadius: radius }}
      />
    );
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.colors.surfaceStrong,
      }}
    >
      <Text
        translate={false}
        style={{
          color: theme.colors.textSecondary,
          fontSize: Math.round(size * 0.36),
          fontWeight: "700",
        }}
      >
        {initialsFor(entry)}
      </Text>
    </View>
  );
}

export function LeaderboardScreen({
  accessToken,
  onBack,
  themeMode = "dark",
}: LeaderboardScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);

  const [filterKey, setFilterKey] = useState("overall");
  const activeFilter =
    LIFT_FILTERS.find((filter) => filter.key === filterKey) ?? LIFT_FILTERS[0];
  const { data, isLoading, error, refresh } = useLeaderboard(
    accessToken,
    activeFilter.query,
  );

  const entries = data?.entries ?? [];
  const podium = entries.slice(0, 3);
  const rest = entries.slice(3);
  const showPodium = podium.length === 3;
  const listEntries = showPodium ? rest : entries;
  const currentUserOutsideTop = data?.current_user_entry ?? null;

  // Center the champion: silver, gold, bronze.
  const podiumOrder = useMemo(
    () => (showPodium ? [podium[1], podium[0], podium[2]] : []),
    [podium, showPodium],
  );

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [
            styles.backButton,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons
            color={theme.colors.textPrimary}
            name="chevron-back"
            size={22}
          />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text style={styles.eyebrow}>STRONGEST LIFTERS</Text>
          <Text style={styles.title}>Leaderboard</Text>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.filterRow}>
        {LIFT_FILTERS.map((filter) => {
          const isActive = filter.key === filterKey;
          return (
            <Pressable
              key={filter.key}
              accessibilityRole="button"
              onPress={() => setFilterKey(filter.key)}
              style={({ pressed }) => [
                styles.filterChip,
                isActive
                  ? { backgroundColor: accent, borderColor: accent }
                  : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Text
                style={[
                  styles.filterChipLabel,
                  isActive ? styles.filterChipLabelActive : null,
                ]}
              >
                {filter.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            colors={[accent]}
            onRefresh={refresh}
            refreshing={false}
            tintColor={accent}
          />
        }
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        {isLoading ? (
          <View style={styles.stateWrap}>
            <ActivityIndicator color={accent} size="large" />
            <Text style={styles.stateText}>Ranking the strongest…</Text>
          </View>
        ) : error ? (
          <View style={styles.stateWrap}>
            <Ionicons
              color={theme.colors.textMuted}
              name="cloud-offline-outline"
              size={30}
            />
            <Text style={styles.stateText} translate={false}>
              {error}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={refresh}
              style={({ pressed }) => [
                styles.retryButton,
                { borderColor: accent },
                pressed ? styles.pressed : null,
              ]}
            >
              <Text style={[styles.retryLabel, { color: accent }]}>
                Try again
              </Text>
            </Pressable>
          </View>
        ) : entries.length === 0 ? (
          <View style={styles.stateWrap}>
            <Ionicons color={theme.colors.textMuted} name="trophy-outline" size={30} />
            <Text style={styles.stateText}>
              No lifts logged yet for this movement. Finish a workout to claim
              the top spot.
            </Text>
          </View>
        ) : (
          <>
            {showPodium ? (
              <View style={styles.podiumRow}>
                {podiumOrder.map((entry) => {
                  const medalIndex = entry.rank - 1;
                  const isChampion = entry.rank === 1;
                  return (
                    <View
                      key={entry.user_id}
                      style={[
                        styles.podiumSlot,
                        isChampion ? styles.podiumSlotChampion : null,
                      ]}
                    >
                      <View
                        style={[
                          styles.podiumAvatarRing,
                          {
                            borderColor:
                              MEDAL_COLORS[medalIndex] ?? theme.colors.border,
                          },
                          isChampion ? styles.podiumAvatarRingChampion : null,
                        ]}
                      >
                        <Avatar
                          entry={entry}
                          size={isChampion ? 74 : 58}
                          theme={theme}
                        />
                      </View>
                      <View
                        style={[
                          styles.podiumRankBadge,
                          {
                            backgroundColor:
                              MEDAL_COLORS[medalIndex] ?? theme.colors.border,
                          },
                        ]}
                      >
                        <Text style={styles.podiumRankBadgeText} translate={false}>
                          {entry.rank}
                        </Text>
                      </View>
                      <Text
                        numberOfLines={1}
                        style={styles.podiumName}
                        translate={false}
                      >
                        {displayName(entry)}
                      </Text>
                      <Text style={styles.podiumScore} translate={false}>
                        {Math.round(entry.estimated_one_rm_lbs)} lb
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={styles.podiumLift}
                        translate={false}
                      >
                        {bestLiftLine(entry)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : null}

            {showPodium && listEntries.length > 0 ? (
              <Text style={styles.sectionLabel}>TOP 50</Text>
            ) : null}

            <View style={styles.listCard}>
              {listEntries.map((entry, index) => (
                <View
                  key={entry.user_id}
                  style={[
                    styles.row,
                    index > 0 ? styles.rowDivider : null,
                    entry.is_current_user
                      ? [styles.rowCurrentUser, { borderColor: accent }]
                      : null,
                  ]}
                >
                  <Text style={styles.rowRank} translate={false}>
                    {entry.rank}
                  </Text>
                  <Avatar entry={entry} size={40} theme={theme} />
                  <View style={styles.rowInfo}>
                    <Text
                      numberOfLines={1}
                      style={styles.rowName}
                      translate={false}
                    >
                      {displayName(entry)}
                      {entry.is_current_user ? "  (You)" : ""}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={styles.rowLift}
                      translate={false}
                    >
                      {bestLiftLine(entry)}
                    </Text>
                  </View>
                  <View style={styles.rowScoreWrap}>
                    <Text style={[styles.rowScore, { color: accent }]} translate={false}>
                      {Math.round(entry.estimated_one_rm_lbs)}
                    </Text>
                    <Text style={styles.rowScoreUnit}>lb est. 1RM</Text>
                  </View>
                </View>
              ))}
            </View>

            {currentUserOutsideTop ? (
              <View style={[styles.yourRankCard, { borderColor: accent }]}>
                <Text style={styles.rowRank} translate={false}>
                  {currentUserOutsideTop.rank}
                </Text>
                <Avatar entry={currentUserOutsideTop} size={40} theme={theme} />
                <View style={styles.rowInfo}>
                  <Text numberOfLines={1} style={styles.rowName} translate={false}>
                    {displayName(currentUserOutsideTop)}  (You)
                  </Text>
                  <Text numberOfLines={1} style={styles.rowLift} translate={false}>
                    {bestLiftLine(currentUserOutsideTop)}
                  </Text>
                </View>
                <View style={styles.rowScoreWrap}>
                  <Text style={[styles.rowScore, { color: accent }]} translate={false}>
                    {Math.round(currentUserOutsideTop.estimated_one_rm_lbs)}
                  </Text>
                  <Text style={styles.rowScoreUnit}>lb est. 1RM</Text>
                </View>
              </View>
            ) : null}

            <View style={styles.footNoteWrap}>
              <Text style={styles.footNote}>
                Rankings use each lifter's best set, scored as an estimated
                one-rep max.
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 4,
    },
    backButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    titleBlock: {
      flex: 1,
      alignItems: "center",
    },
    headerSpacer: {
      width: 38,
    },
    eyebrow: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.4,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontWeight: "800",
      marginTop: 2,
    },
    filterRow: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 20,
      paddingVertical: 14,
    },
    filterChip: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 9,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    filterChipLabel: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontWeight: "700",
    },
    filterChipLabelActive: {
      color: "#FFFFFF",
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingBottom: 48,
    },
    stateWrap: {
      alignItems: "center",
      gap: 12,
      paddingVertical: 64,
      paddingHorizontal: 24,
    },
    stateText: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      textAlign: "center",
      lineHeight: 20,
    },
    retryButton: {
      borderWidth: 1.5,
      borderRadius: theme.radii.large,
      paddingHorizontal: 20,
      paddingVertical: 9,
    },
    retryLabel: {
      fontSize: 14,
      fontWeight: "700",
    },
    podiumRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-between",
      gap: 8,
      paddingTop: 10,
      paddingBottom: 20,
    },
    podiumSlot: {
      flex: 1,
      alignItems: "center",
    },
    podiumSlotChampion: {
      marginBottom: 14,
    },
    podiumAvatarRing: {
      borderWidth: 2.5,
      borderRadius: 999,
      padding: 3,
    },
    podiumAvatarRingChampion: {
      borderWidth: 3,
    },
    podiumRankBadge: {
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: "center",
      justifyContent: "center",
      marginTop: -12,
    },
    podiumRankBadgeText: {
      color: "#1A1206",
      fontSize: 12,
      fontWeight: "800",
    },
    podiumName: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontWeight: "700",
      marginTop: 6,
      maxWidth: "100%",
    },
    podiumScore: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontWeight: "800",
      marginTop: 1,
    },
    podiumLift: {
      color: theme.colors.textMuted,
      fontSize: 11,
      marginTop: 1,
      maxWidth: "100%",
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.2,
      marginBottom: 8,
    },
    listCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    rowCurrentUser: {
      backgroundColor: theme.colors.surfaceMuted,
      borderLeftWidth: 3,
    },
    rowRank: {
      width: 26,
      color: theme.colors.textMuted,
      fontSize: 14,
      fontWeight: "800",
      textAlign: "center",
    },
    rowInfo: {
      flex: 1,
      minWidth: 0,
    },
    rowName: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontWeight: "700",
    },
    rowLift: {
      color: theme.colors.textMuted,
      fontSize: 12,
      marginTop: 1,
    },
    rowScoreWrap: {
      alignItems: "flex-end",
    },
    rowScore: {
      fontSize: 17,
      fontWeight: "800",
    },
    rowScoreUnit: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontWeight: "600",
    },
    yourRankCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: theme.radii.large,
      borderWidth: 1.5,
    },
    footNoteWrap: {
      marginTop: 18,
    },
    footNote: {
      color: theme.colors.textMuted,
      fontSize: 11,
      textAlign: "center",
      lineHeight: 16,
    },
    pressed: {
      opacity: 0.75,
    },
  });
}
