import { useCallback, useEffect, useMemo, useState } from "react";
import { FitFoModal } from "../lib/appInsets";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { ProfileAvatarCircle } from "./ProfileAvatarCircle";
import { FriendActionButtons } from "./friends/FriendActionButtons";
import { WorkoutContributionGraph } from "./profile/WorkoutContributionGraph";
import { useFriendRequests } from "../hooks/useFriendRequests";
import { useFriends } from "../hooks/useFriends";
import {
  ApiError,
  fetchFriendProfile,
  fetchMemberCompletedWorkout,
  fetchMemberSavedWorkout,
} from "../lib/api";
import { createSavedRoutinePreviewFromRecord } from "../lib/fitfo";
import { resolvePublicAvatarUrl } from "../lib/avatarUrl";
import { buildContributionWeeks } from "../lib/stats";
import { getTheme, type ThemeMode } from "../theme";
import { WorkoutSummaryScreen } from "../screens/WorkoutSummaryScreen";
import { SavedWorkoutDetailScreen } from "../screens/SavedWorkoutDetailScreen";
import type {
  CompletedWorkoutRecord,
  FriendProfileResponse,
  FriendSavedWorkoutSummary,
  FriendWorkoutSummary,
  SavedRoutinePreview,
} from "../types";

const FLAME_COLOR = "#FF6F22";
const CONTRIBUTION_WEEKS = 16;

interface UserProfileSheetProps {
  /** Profile to show; null hides the sheet. */
  userId: string | null;
  accessToken: string | null;
  /** The viewer — hides the friend button on their own profile. */
  viewerUserId?: string | null;
  themeMode?: ThemeMode;
  onClose: () => void;
  /** Opens the friend challenge composer for this profile. */
  onChallengePress?: () => void;
  /** Temporarily hide Add/Accept friend request actions (e.g. community). */
  hideFriendActions?: boolean;
}

function profileDisplayName(profile: FriendProfileResponse): string {
  const username = profile.username?.trim();
  if (username) {
    return `@${username.replace(/^@/, "")}`;
  }
  return profile.full_name?.trim() || "Member";
}

function profileInitials(profile: FriendProfileResponse): string {
  const username = profile.username?.trim()?.replace(/^@/, "");
  if (username) {
    return username.slice(0, 2).toUpperCase();
  }
  const fullName = profile.full_name?.trim();
  if (fullName) {
    return fullName
      .split(" ")
      .map((part) => part[0] || "")
      .join("")
      .slice(0, 2)
      .toUpperCase();
  }
  return "F";
}

function formatWorkoutDate(completedAt: string | null | undefined): string {
  if (!completedAt) {
    return "";
  }
  const date = new Date(completedAt);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const now = new Date();
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round(
    (startOfDay(now) - startOfDay(date)) / 86_400_000,
  );
  if (dayDiff === 0) {
    return "Today";
  }
  if (dayDiff === 1) {
    return "Yesterday";
  }
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function UserProfileSheet({
  userId,
  accessToken,
  viewerUserId = null,
  themeMode = "dark",
  onClose,
  onChallengePress,
  hideFriendActions = false,
}: UserProfileSheetProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [profile, setProfile] = useState<FriendProfileResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [viewBusyId, setViewBusyId] = useState<string | null>(null);
  const [viewingCompletedWorkout, setViewingCompletedWorkout] =
    useState<CompletedWorkoutRecord | null>(null);
  const [viewingSavedRoutine, setViewingSavedRoutine] =
    useState<SavedRoutinePreview | null>(null);
  const { refresh: refreshFriends } = useFriends(accessToken);
  const { refresh: refreshRequests } = useFriendRequests(accessToken);

  const visible = userId != null;
  const isSelf = Boolean(userId && viewerUserId && userId === viewerUserId);

  useEffect(() => {
    if (!userId || !accessToken) {
      setProfile(null);
      setError(null);
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    setProfile(null);
    setError(null);
    setIsLoading(true);
    void fetchFriendProfile(accessToken, userId)
      .then((result) => {
        if (!cancelled) {
          setProfile(result);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load profile.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, reloadTick, userId]);

  const handleFriendMutated = useCallback(() => {
    setReloadTick((value) => value + 1);
    refreshFriends();
    refreshRequests();
  }, [refreshFriends, refreshRequests]);

  const handleViewSaved = useCallback(
    async (workout: FriendSavedWorkoutSummary) => {
      if (!profile || !accessToken || viewBusyId) {
        return;
      }
      setViewBusyId(`saved-${workout.id}`);
      try {
        const record = await fetchMemberSavedWorkout(accessToken, profile.user_id, workout.id);
        setViewingSavedRoutine(createSavedRoutinePreviewFromRecord(record));
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Couldn't open that workout.";
        Alert.alert("View workout", message);
      } finally {
        setViewBusyId(null);
      }
    },
    [accessToken, profile, viewBusyId],
  );

  const handleViewCompleted = useCallback(
    async (workout: FriendWorkoutSummary) => {
      if (!profile || !accessToken || viewBusyId) {
        return;
      }
      setViewBusyId(`completed-${workout.id}`);
      try {
        const record = await fetchMemberCompletedWorkout(
          accessToken,
          profile.user_id,
          workout.id,
        );
        setViewingCompletedWorkout(record);
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Couldn't open that workout.";
        Alert.alert("View workout", message);
      } finally {
        setViewBusyId(null);
      }
    },
    [accessToken, profile, viewBusyId],
  );

  const contributionGraph = useMemo(() => {
    if (!profile) {
      return null;
    }
    // buildContributionWeeks only reads completed_at from each record.
    const records = (profile.workout_dates ?? []).map(
      (completedAt) => ({ completed_at: completedAt }) as CompletedWorkoutRecord,
    );
    return buildContributionWeeks(records, { weeks: CONTRIBUTION_WEEKS });
  }, [profile]);

  const rankLine = profile
    ? profile.rank
      ? `Rank #${profile.rank.toLocaleString()} of ${Math.max(
          profile.total_participants ?? 0,
          profile.rank,
        ).toLocaleString()}`
      : "Not ranked yet"
    : "";

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close profile"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.card}>
          <View style={styles.handle} />
          {isLoading ? (
            <View style={styles.stateWrap}>
              <ActivityIndicator color={theme.colors.primary} />
            </View>
          ) : error ? (
            <View style={styles.stateWrap}>
              <Text style={styles.stateBody}>{error}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setReloadTick((value) => value + 1)}
                style={({ pressed }) => [
                  styles.retryButton,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          ) : profile ? (
            <ScrollView
              contentContainerStyle={styles.scrollContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.header}>
                <ProfileAvatarCircle
                  diameter={56}
                  fallbackInitials={profileInitials(profile)}
                  initialsBackgroundColor={theme.colors.surfaceMuted}
                  initialsColor={theme.colors.textPrimary}
                  uri={resolvePublicAvatarUrl(profile.avatar_url)}
                />
                <View style={styles.headerInfo}>
                  <Text numberOfLines={1} style={styles.name} translate={false}>
                    {profileDisplayName(profile)}
                  </Text>
                  <Text numberOfLines={1} style={styles.rank} translate={false}>
                    {profile.username?.trim() && profile.full_name?.trim()
                      ? `${profile.full_name.trim()} · ${rankLine}`
                      : rankLine}
                  </Text>
                </View>
                <Pressable
                  accessibilityLabel="Close"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={onClose}
                  style={({ pressed }) => [
                    styles.closeButton,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <Ionicons
                    color={theme.colors.textSecondary}
                    name="close"
                    size={20}
                  />
                </Pressable>
              </View>

              {!hideFriendActions && !isSelf && accessToken && profile ? (
                <FriendActionButtons
                  accessToken={accessToken}
                  accentColor={theme.colors.primary}
                  friendStatus={profile.friend_status}
                  onChallengePress={onChallengePress}
                  onMutated={handleFriendMutated}
                  theme={theme}
                  userId={profile.user_id}
                  viewerUserId={viewerUserId}
                />
              ) : null}

              {typeof profile.fitfo_score === "number" ? (
                <View style={styles.scoreCard}>
                  <View style={styles.scoreBadge}>
                    <Ionicons color={theme.colors.primary} name="sparkles" size={16} />
                  </View>
                  <View style={styles.scoreInfo}>
                    <Text style={styles.scoreLabel}>FitFo Score</Text>
                    <Text style={styles.scoreSub}>All-time plan adherence</Text>
                  </View>
                  <Text style={styles.scoreValue} translate={false}>
                    {profile.fitfo_score.toLocaleString()}
                  </Text>
                </View>
              ) : null}

              <View style={styles.statsRow}>
                <View style={styles.stat}>
                  <View style={styles.statFlameRow}>
                    <Ionicons
                      color={
                        profile.current_streak_days > 0
                          ? FLAME_COLOR
                          : theme.colors.textMuted
                      }
                      name="flame"
                      size={18}
                    />
                    <Text
                      style={[
                        styles.statValue,
                        profile.current_streak_days > 0
                          ? { color: FLAME_COLOR }
                          : null,
                      ]}
                      translate={false}
                    >
                      {profile.current_streak_days}
                    </Text>
                  </View>
                  <Text style={styles.statLabel}>Active streak</Text>
                </View>
                <View style={styles.stat}>
                  <Text style={styles.statValue} translate={false}>
                    {profile.longest_streak_days}
                  </Text>
                  <Text style={styles.statLabel}>Best streak</Text>
                </View>
                <View style={styles.stat}>
                  <Text style={styles.statValue} translate={false}>
                    {profile.total_workouts}
                  </Text>
                  <Text style={styles.statLabel}>Workouts</Text>
                </View>
              </View>

              {profile.avg_session_fitfo_score != null ? (
                <View style={styles.fitfoScoreCard}>
                  <View style={styles.fitfoScoreCopy}>
                    <Text style={styles.fitfoScoreLabel}>FitFo Score</Text>
                    <Text style={styles.fitfoScoreHint}>Avg recent session</Text>
                  </View>
                  <Text style={styles.fitfoScoreValue} translate={false}>
                    {profile.avg_session_fitfo_score}
                  </Text>
                </View>
              ) : null}

              {(profile.saved_workouts?.length ?? 0) > 0 ? (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Saved workouts</Text>
                  <View style={styles.workoutList}>
                    {profile.saved_workouts!.map((workout, index) => (
                      <View
                        key={workout.id}
                        style={[
                          styles.workoutRow,
                          index > 0 ? styles.workoutRowDivider : null,
                        ]}
                      >
                        <View style={styles.workoutIconWrap}>
                          <Ionicons
                            color={theme.colors.primary}
                            name="bookmark-outline"
                            size={16}
                          />
                        </View>
                        <View style={styles.workoutInfo}>
                          <Text numberOfLines={1} style={styles.workoutTitle} translate={false}>
                            {workout.title}
                          </Text>
                          <Text numberOfLines={1} style={styles.workoutMeta} translate={false}>
                            {[
                              workout.exercise_count
                                ? `${workout.exercise_count} exercise${
                                    workout.exercise_count === 1 ? "" : "s"
                                  }`
                                : null,
                              workout.saved_at
                                ? formatWorkoutDate(workout.saved_at)
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                        </View>
                        {!isSelf ? (
                          <Pressable
                            accessibilityLabel={`View ${workout.title}`}
                            accessibilityRole="button"
                            disabled={viewBusyId != null}
                            onPress={() => void handleViewSaved(workout)}
                            style={({ pressed }) => [
                              styles.viewButton,
                              pressed || viewBusyId ? styles.pressed : null,
                            ]}
                          >
                            {viewBusyId === `saved-${workout.id}` ? (
                              <ActivityIndicator color={theme.colors.primary} size="small" />
                            ) : (
                              <Text style={styles.viewButtonText}>View</Text>
                            )}
                          </Pressable>
                        ) : null}
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {profile.total_workouts > 0 ? (
                <>
                  {contributionGraph ? (
                    <View style={styles.section}>
                      <View style={styles.sectionHeaderRow}>
                        <Text style={styles.sectionTitle}>Activity</Text>
                        <Text style={styles.sectionMeta} translate={false}>
                          {contributionGraph.totalDays} active{" "}
                          {contributionGraph.totalDays === 1 ? "day" : "days"}
                        </Text>
                      </View>
                      <WorkoutContributionGraph
                        graph={contributionGraph}
                        themeMode={themeMode}
                        variant="plain"
                      />
                    </View>
                  ) : null}

                  {(profile.recent_workouts?.length ?? 0) > 0 ? (
                    <View style={styles.section}>
                      <Text style={styles.sectionTitle}>Recent workouts</Text>
                      <View style={styles.workoutList}>
                        {profile.recent_workouts!.map(
                          (workout: FriendWorkoutSummary, index: number) => (
                            <View
                              key={workout.id}
                              style={[
                                styles.workoutRow,
                                index > 0 ? styles.workoutRowDivider : null,
                              ]}
                            >
                              <View style={styles.workoutIconWrap}>
                                <Ionicons
                                  color={theme.colors.primary}
                                  name="barbell-outline"
                                  size={16}
                                />
                              </View>
                              <View style={styles.workoutInfo}>
                                <Text
                                  numberOfLines={1}
                                  style={styles.workoutTitle}
                                  translate={false}
                                >
                                  {workout.title}
                                </Text>
                                <Text
                                  numberOfLines={1}
                                  style={styles.workoutMeta}
                                  translate={false}
                                >
                                  {[
                                    formatWorkoutDate(workout.completed_at),
                                    workout.exercise_count
                                      ? `${workout.exercise_count} exercise${
                                          workout.exercise_count === 1 ? "" : "s"
                                        }`
                                      : null,
                                    workout.fitfo_score != null
                                      ? `FitFo ${workout.fitfo_score}`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </Text>
                              </View>
                              {!isSelf ? (
                                <Pressable
                                  accessibilityLabel={`View ${workout.title}`}
                                  accessibilityRole="button"
                                  disabled={viewBusyId != null}
                                  onPress={() => void handleViewCompleted(workout)}
                                  style={({ pressed }) => [
                                    styles.viewButton,
                                    pressed || viewBusyId ? styles.pressed : null,
                                  ]}
                                >
                                  {viewBusyId === `completed-${workout.id}` ? (
                                    <ActivityIndicator
                                      color={theme.colors.primary}
                                      size="small"
                                    />
                                  ) : (
                                    <Text style={styles.viewButtonText}>View</Text>
                                  )}
                                </Pressable>
                              ) : null}
                            </View>
                          ),
                        )}
                      </View>
                    </View>
                  ) : null}
                </>
              ) : (profile.saved_workouts?.length ?? 0) === 0 ? (
                <View style={styles.emptyWrap}>
                  <View style={styles.emptyIconRing}>
                    <Ionicons
                      color={theme.colors.textMuted}
                      name="barbell-outline"
                      size={22}
                    />
                  </View>
                  <Text style={styles.emptyTitle}>No workouts yet</Text>
                  <Text style={styles.emptyBody}>
                    They haven't logged a session. Beat them to it.
                  </Text>
                </View>
              ) : null}
            </ScrollView>
          ) : null}
        </View>
      </View>

      <FitFoModal
        animationType="slide"
        onRequestClose={() => setViewingCompletedWorkout(null)}
        visible={Boolean(viewingCompletedWorkout)}
      >
        {viewingCompletedWorkout ? (
          <WorkoutSummaryScreen
            completedByName={
              profile?.full_name?.trim() ||
              profile?.username?.trim() ||
              null
            }
            onBack={() => setViewingCompletedWorkout(null)}
            themeMode={themeMode}
            viewOnly
            workout={viewingCompletedWorkout}
          />
        ) : null}
      </FitFoModal>

      <FitFoModal
        animationType="slide"
        onRequestClose={() => setViewingSavedRoutine(null)}
        visible={Boolean(viewingSavedRoutine)}
      >
        {viewingSavedRoutine ? (
          <SavedWorkoutDetailScreen
            onBack={() => setViewingSavedRoutine(null)}
            onStart={() => undefined}
            routine={viewingSavedRoutine}
            themeMode={themeMode}
            viewOnly
          />
        ) : null}
      </FitFoModal>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    card: {
      maxHeight: "86%",
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.background,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 28,
    },
    handle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 14,
    },
    scrollContent: {
      gap: 16,
    },
    stateWrap: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 44,
    },
    stateBody: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    retryButton: {
      marginTop: 4,
      paddingVertical: 7,
      paddingHorizontal: 16,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
    },
    retryText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    headerInfo: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    name: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    rank: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    closeButton: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    fitfoScoreCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    fitfoScoreCopy: {
      gap: 2,
    },
    fitfoScoreLabel: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    fitfoScoreHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    fitfoScoreValue: {
      color: theme.colors.primary,
      fontSize: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    scoreCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: `${theme.colors.primary}33`,
      backgroundColor: `${theme.colors.primary}12`,
    },
    scoreBadge: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: `${theme.colors.primary}1F`,
    },
    scoreInfo: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    scoreLabel: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    scoreSub: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    scoreValue: {
      color: theme.colors.primary,
      fontSize: 26,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    statsRow: {
      flexDirection: "row",
      gap: 10,
    },
    stat: {
      flex: 1,
      alignItems: "center",
      gap: 6,
      paddingVertical: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    statFlameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    statValue: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    section: {
      gap: 10,
    },
    sectionHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    sectionMeta: {
      color: theme.colors.textMuted,
      fontSize: 12.5,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    workoutList: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
    },
    workoutRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 11,
    },
    workoutRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    workoutIconWrap: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    workoutInfo: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    workoutTitle: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    workoutMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    viewButton: {
      minWidth: 56,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    viewButtonText: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    pressed: {
      opacity: 0.85,
    },
    emptyWrap: {
      alignItems: "center",
      gap: 6,
      paddingVertical: 26,
      paddingHorizontal: 16,
    },
    emptyIconRing: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 4,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    emptyBody: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
  });
