import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useScreenTopInset } from "../lib/appInsets";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { ProfileAvatarCircle } from "../components/ProfileAvatarCircle";
import { WorkoutContributionGraph } from "../components/profile/WorkoutContributionGraph";
import { FollowedCoachesSection } from "../components/profile/FollowedCoachesSection";
import { FriendsSection } from "../components/profile/FriendsSection";
import { ProfileSection } from "../components/profile/ProfileSection";
import { ProfileStatsRow } from "../components/profile/ProfileStatsRow";
import { StreakFreezeSheet } from "../components/profile/StreakFreezeSheet";
import { DailyProfileUpdateCard } from "../components/profile/DailyProfileUpdateCard";
import { CoachDiscoverCard } from "../components/coaching/CoachDiscoverCard";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { FeedbackCard } from "../components/WorkoutCard";
import { buildContributionWeeks } from "../lib/stats";
import { buildDailyProfileUpdate, formatDailyProfileDayLabel } from "../lib/dailyProfileUpdate";
import { useCurrentUserStreak } from "../hooks/useCurrentUserStreak";
import { refreshLeaderboardCaches } from "../hooks/useLeaderboard";
import { USE_DEV_MOCK_DATA } from "../lib/devMockData";
import { getMockCompletedWorkouts } from "../lib/profileMockData";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CoachingClientMe,
  CompletedWorkoutRecord,
  UserProfile,
} from "../types";
import type { CreatorWorkoutCatalog } from "../lib/creatorWorkouts";
import { formatCoachingCommunityName } from "../lib/coachingCommunityDisplay";

const GENERIC_NAME_PATTERNS = ["fitfo user", "apple user", "icloud user"];
const CONTRIBUTION_WEEKS = 16;

type ProfileViewTab = "activity" | "community";

const PROFILE_VIEW_TABS: {
  activeIcon: keyof typeof Ionicons.glyphMap;
  icon: keyof typeof Ionicons.glyphMap;
  key: ProfileViewTab;
  label: string;
}[] = [
  { key: "activity", icon: "barbell-outline", activeIcon: "barbell", label: "Activity" },
  { key: "community", icon: "people-outline", activeIcon: "people", label: "Community" },
];

function isGenericAppleName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return GENERIC_NAME_PATTERNS.some((p) => lower.includes(p));
}

interface ProfileScreenProps {
  onOpenSettings: () => void;
  /** Opens photo options (library / camera / remove). */
  onManageProfilePhoto?: () => void;
  isProfilePhotoBusy?: boolean;
  completedWorkouts: CompletedWorkoutRecord[];
  completedWorkoutsError?: string | null;
  onRetryWorkoutHistory?: () => void;
  profile: UserProfile;
  themeMode?: ThemeMode;
  userId?: string | null;
  accessToken?: string | null;
  onOpenCreator?: (creator: CreatorWorkoutCatalog) => void;
  onBrowseCreators?: () => void;
  /** Opens the dedicated referral screen (Invite Friends card). */
  onOpenReferrals?: () => void;
  coachingMe?: CoachingClientMe | null;
}

export function ProfileScreen({
  onOpenSettings,
  onManageProfilePhoto,
  isProfilePhotoBusy = false,
  completedWorkouts,
  completedWorkoutsError = null,
  onRetryWorkoutHistory,
  profile,
  themeMode = "dark",
  userId = null,
  accessToken = null,
  onOpenCreator,
  onBrowseCreators,
  onOpenReferrals,
  coachingMe = null,
}: ProfileScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const topInset = useScreenTopInset(8);
  const [activeViewTab, setActiveViewTab] = useState<ProfileViewTab>("activity");
  const [showStreakFreezes, setShowStreakFreezes] = useState(false);

  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const safeFullName = profile.full_name?.trim() || profile.username?.trim() || "Member";
  const hasGenericName = isGenericAppleName(safeFullName);
  const displayName =
    hasGenericName && profile.username ? `@${profile.username}` : safeFullName;

  const initials = safeFullName
    .split(" ")
    .map((part) => part[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const effectiveWorkouts = USE_DEV_MOCK_DATA
    ? getMockCompletedWorkouts()
    : completedWorkouts;
  const effectiveWorkoutsError = USE_DEV_MOCK_DATA ? null : completedWorkoutsError;

  const contributionGraph = useMemo(
    () => buildContributionWeeks(effectiveWorkouts, { weeks: CONTRIBUTION_WEEKS }),
    [effectiveWorkouts],
  );

  const { streakDays, isLoading: streakLoading } = useCurrentUserStreak(
    accessToken,
    effectiveWorkouts,
    userId,
  );

  const profileStats = useMemo(() => {
    if (effectiveWorkoutsError) {
      return [{ key: "streak", label: "Streak", value: "-" }];
    }
    if (streakLoading && accessToken) {
      return [{ key: "streak", label: "Streak", value: "—" }];
    }

    return [{ key: "streak", label: "Streak", value: String(streakDays) }];
  }, [accessToken, effectiveWorkoutsError, streakDays, streakLoading]);

  const dailyUpdate = useMemo(() => {
    try {
      return buildDailyProfileUpdate({
        completedWorkouts: effectiveWorkouts,
        profile,
        streakDays,
        userId,
      });
    } catch {
      return {
        dayLabel: formatDailyProfileDayLabel(),
        slides: [
          {
            tone: "fact" as const,
            headline: "Your daily update",
            body: "We couldn't load today's insights. Pull to refresh your workout history and try again.",
          },
        ],
      };
    }
  }, [effectiveWorkouts, profile, streakDays, userId]);

  const coachingCommunity = useMemo(() => {
    if (!coachingMe?.linked) {
      return null;
    }
    const communityName = formatCoachingCommunityName({
      coachName: coachingMe.coach?.name,
      brandName: coachingMe.coach?.brand_name,
      handle: coachingMe.coach?.handle,
    });
    const totalWeeks = coachingMe.program?.weeks?.length ?? 0;
    const weekNumber = coachingMe.current_week ?? 1;
    let programLine: string | null = null;
    if (totalWeeks > 0) {
      const clampedWeek = Math.min(Math.max(weekNumber, 1), totalWeeks);
      programLine = `Week ${clampedWeek} of ${totalWeeks}`;
    } else if (coachingMe.program?.name?.trim()) {
      programLine = coachingMe.program.name.trim();
    }
    return { communityName, programLine };
  }, [coachingMe]);

  const { catalog: coachingCatalog } = useCoachingCoaches();
  const communityCreator = useMemo(() => {
    const coachId = coachingMe?.coach?.id;
    if (!coachingMe?.linked || !coachId) {
      return null;
    }
    return coachingCatalog.find((creator) => creator.id === coachId) ?? null;
  }, [coachingCatalog, coachingMe?.linked, coachingMe?.coach?.id]);

  const headerUsername = profile.username
    ? `@${profile.username}`
    : displayName;

  const hasProfilePhoto = Boolean(profile.avatar_url?.trim());
  const showAvatarEditHint =
    !hasProfilePhoto && Boolean(onManageProfilePhoto) && !isProfilePhotoBusy;

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          { paddingTop: topInset, paddingBottom: tabBarScrollPad },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text numberOfLines={1} style={styles.headerUsername}>
            {headerUsername}
          </Text>
        </View>

        <View style={styles.identityRow}>
          <View style={styles.avatarShell}>
            <Pressable
              accessibilityHint={
                onManageProfilePhoto
                  ? hasProfilePhoto
                    ? "Choose a photo from your library or camera."
                    : "Add a profile photo from your library or camera."
                  : undefined
              }
              accessibilityLabel="Profile photo"
              accessibilityRole={onManageProfilePhoto ? "button" : "image"}
              disabled={isProfilePhotoBusy || !onManageProfilePhoto}
              hitSlop={8}
              onPress={onManageProfilePhoto}
              style={({ pressed }) => [
                styles.avatar,
                pressed && onManageProfilePhoto ? styles.avatarPressed : null,
                isProfilePhotoBusy ? styles.avatarMuted : null,
              ]}
            >
              <ProfileAvatarCircle
                diameter={76}
                fallbackInitials={initials || "F"}
                initialsBackgroundColor={theme.colors.surfaceMuted}
                initialsColor={theme.colors.textPrimary}
                revision={profile.updated_at}
                uri={profile.avatar_url}
              />
              {isProfilePhotoBusy ? (
                <View style={styles.avatarBusyOverlay}>
                  <ActivityIndicator color={theme.colors.surface} />
                </View>
              ) : null}
            </Pressable>
            {showAvatarEditHint ? (
              <View pointerEvents="none" style={styles.avatarEditBadge}>
                <Ionicons color={theme.colors.surface} name="pencil" size={12} />
              </View>
            ) : null}
          </View>

          <View style={styles.statsWrap}>
            <Pressable
              accessibilityHint="View your streak freezes and repair missed days."
              accessibilityLabel="Streak"
              accessibilityRole="button"
              disabled={!accessToken}
              hitSlop={8}
              onPress={() => setShowStreakFreezes(true)}
            >
              <ProfileStatsRow stats={profileStats} themeMode={themeMode} variant="hero" />
            </Pressable>
          </View>
        </View>

        <View style={styles.profileCopy}>
          <Text numberOfLines={1} style={styles.profileUsername}>
            {profile.username ? `@${profile.username}` : displayName}
          </Text>
          {!hasGenericName && profile.full_name?.trim() ? (
            <Text numberOfLines={2} style={styles.profileDisplayName}>
              {profile.full_name}
            </Text>
          ) : null}
        </View>

        {effectiveWorkoutsError ? (
          <FeedbackCard
            actionLabel="Try again"
            body={effectiveWorkoutsError}
            icon="alert-circle-outline"
            onAction={onRetryWorkoutHistory}
            theme={theme}
            title="Couldn't load workout history"
          />
        ) : (
          <View style={styles.dailyUpdateWrap}>
            <DailyProfileUpdateCard themeMode={themeMode} update={dailyUpdate} />
          </View>
        )}

        <View style={styles.viewTabBar}>
          {PROFILE_VIEW_TABS.map((tab) => {
            const active = activeViewTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                accessibilityLabel={tab.label}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setActiveViewTab(tab.key)}
                style={styles.viewTabItem}
              >
                <Ionicons
                  color={active ? theme.colors.textPrimary : theme.colors.textMuted}
                  name={active ? tab.activeIcon : tab.icon}
                  size={22}
                />
                {active ? (
                  <View style={[styles.viewTabIndicator, { backgroundColor: theme.colors.textPrimary }]} />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        {activeViewTab === "activity" ? (
          <View style={styles.tabPanel}>
            {effectiveWorkoutsError ? (
              <Text style={styles.tabMeta}>Workout history unavailable right now.</Text>
            ) : (
              <WorkoutContributionGraph
                graph={contributionGraph}
                themeMode={themeMode}
                variant="plain"
              />
            )}
          </View>
        ) : null}

        {activeViewTab === "community" ? (
          <View style={styles.tabPanel}>
            {communityCreator && onOpenCreator ? (
              <ProfileSection themeMode={themeMode} title="Community" variant="plain">
                <CoachDiscoverCard
                  creator={communityCreator}
                  onPress={() => onOpenCreator(communityCreator)}
                  themeMode={themeMode}
                />
              </ProfileSection>
            ) : coachingCommunity ? (
              <View style={[styles.communityCard, styles.coachingCommunityBlock]}>
                <Text style={styles.coachingCommunityLabel}>Community</Text>
                <Text style={styles.coachingCommunityName}>{coachingCommunity.communityName}</Text>
                {coachingCommunity.programLine ? (
                  <Text style={styles.coachingProgramLine}>{coachingCommunity.programLine}</Text>
                ) : null}
              </View>
            ) : null}

            <FriendsSection
              accessToken={accessToken}
              themeMode={themeMode}
              viewerUserId={userId}
            />

            {onOpenCreator && onBrowseCreators ? (
              <FollowedCoachesSection
                onBrowseCreators={onBrowseCreators}
                onOpenCreator={onOpenCreator}
                themeMode={themeMode}
                userId={userId}
              />
            ) : null}

            {onOpenReferrals ? (
              <Pressable
                accessibilityRole="button"
                onPress={onOpenReferrals}
                style={({ pressed }) => [pressed ? styles.inviteCardPressed : null]}
              >
                <LinearGradient
                  colors={
                    theme.mode === "dark"
                      ? ["#FF853D", "#FF6F22", "#E05612"]
                      : ["#6B76F6", "#4758F0", "#3A48D6"]
                  }
                  end={{ x: 1, y: 1 }}
                  start={{ x: 0, y: 0 }}
                  style={styles.inviteCard}
                >
                  <View style={styles.inviteIconWrap}>
                    <Ionicons color="#FFFFFF" name="gift" size={20} />
                  </View>
                  <View style={styles.inviteTextWrap}>
                    <Text style={styles.inviteTitle}>Invite friends</Text>
                    <Text style={styles.inviteBody} numberOfLines={2}>
                      Give a month, get a month of Fitfo Pro.
                    </Text>
                  </View>
                  <Ionicons color="rgba(255,255,255,0.82)" name="chevron-forward" size={20} />
                </LinearGradient>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <StreakFreezeSheet
        accessToken={accessToken}
        onConsumed={() => {
          // A consumed freeze adds a synthetic workout row on the missed day —
          // refresh the streak leaderboard and history so the flame updates.
          refreshLeaderboardCaches(accessToken);
          onRetryWorkoutHistory?.();
        }}
        onDismiss={() => setShowStreakFreezes(false)}
        streakDays={streakDays}
        themeMode={themeMode}
        visible={showStreakFreezes}
      />
    </>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 16,
      paddingTop: 8,
      gap: 10,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      marginBottom: 2,
    },
    headerUsername: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 20,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    settingsButton: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    identityRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingTop: 4,
    },
    dailyUpdateWrap: {
      marginTop: 14,
    },
    statsWrap: {
      flex: 1,
      minWidth: 0,
      alignItems: "flex-end",
      justifyContent: "center",
    },
    avatarShell: {
      width: 76,
      height: 76,
      position: "relative",
      flexShrink: 0,
    },
    avatar: {
      width: 76,
      height: 76,
      borderRadius: 38,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    avatarPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.98 }],
    },
    avatarMuted: {
      opacity: 0.82,
    },
    avatarBusyOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0,0,0,0.38)",
      borderRadius: 999,
    },
    avatarEditBadge: {
      position: "absolute",
      right: 0,
      bottom: 0,
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      borderWidth: 2,
      borderColor: theme.colors.background,
    },
    profileCopy: {
      alignItems: "flex-start",
      gap: 2,
      paddingHorizontal: 2,
    },
    viewTabBar: {
      flexDirection: "row",
      alignItems: "stretch",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      marginTop: 4,
    },
    viewTabItem: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 12,
      position: "relative",
    },
    viewTabIndicator: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      height: 1,
    },
    tabPanel: {
      gap: 10,
      paddingTop: 2,
    },
    tabMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    communityCard: {
      borderRadius: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
    profileUsername: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
      textAlign: "left",
    },
    profileDisplayName: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "left",
    },
    coachingCommunityBlock: {
      alignItems: "flex-start",
      gap: 4,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    coachingCommunityLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.4,
      textTransform: "uppercase",
      textAlign: "left",
    },
    coachingCommunityName: {
      color: theme.mode === "dark" ? "#FFFFFF" : theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      textAlign: "left",
    },
    coachingProgramLine: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "left",
    },
    inviteCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderRadius: 14,
      padding: 14,
      ...theme.shadows.card,
    },
    inviteCardPressed: {
      opacity: 0.92,
    },
    inviteIconWrap: {
      width: 44,
      height: 44,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.18)",
    },
    inviteTextWrap: { flex: 1, gap: 3, minWidth: 0 },
    inviteTitle: {
      color: "#FFFFFF",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    inviteBody: {
      color: "rgba(255, 255, 255, 0.88)",
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
  });
