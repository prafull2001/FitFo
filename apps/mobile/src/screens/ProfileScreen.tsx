import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { ApiError, checkUsernameAvailability } from "../lib/api";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { ProfileAvatarCircle } from "../components/ProfileAvatarCircle";
import { WorkoutContributionGraph } from "../components/profile/WorkoutContributionGraph";
import { FollowedCoachesSection } from "../components/profile/FollowedCoachesSection";
import { PostCard } from "../components/profile/PostCard";
import { ProfileStatsRow } from "../components/profile/ProfileStatsRow";
import { FeedbackCard } from "../components/WorkoutCard";
import {
  buildContributionWeeks,
  getLongestStreakDays,
  getStreakDays,
  getThisWeekStats,
  getTotalWorkouts,
} from "../lib/stats";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CoachingClientMe,
  CompletedWorkoutRecord,
  UserProfile,
  WorkoutPost,
} from "../types";
import type { CreatorWorkoutCatalog } from "../lib/creatorWorkouts";
import { formatCoachingCommunityName } from "../lib/coachingCommunityDisplay";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;
const USERNAME_DEBOUNCE_MS = 350;
const USERNAME_COOLDOWN_DAYS = 7;
const GENERIC_NAME_PATTERNS = ["fitfo user", "apple user", "icloud user"];
const CONTRIBUTION_WEEKS = 16;

type ProfileViewTab = "activity" | "community" | "posts";

const PROFILE_VIEW_TABS: {
  activeIcon: keyof typeof Ionicons.glyphMap;
  icon: keyof typeof Ionicons.glyphMap;
  key: ProfileViewTab;
  label: string;
}[] = [
  { key: "activity", icon: "barbell-outline", activeIcon: "barbell", label: "Activity" },
  { key: "community", icon: "people-outline", activeIcon: "people", label: "Community" },
  { key: "posts", icon: "grid-outline", activeIcon: "grid", label: "Posts" },
];

function isGenericAppleName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return GENERIC_NAME_PATTERNS.some((p) => lower.includes(p));
}

interface ProfileScreenProps {
  onOpenSettings: () => void;
  onUpdateUsername?: (username: string) => Promise<void>;
  /** ISO timestamp of the last successful username change, for the 7-day cooldown. */
  usernameChangedAt?: string | null;
  /** Opens photo options (library / camera / remove). */
  onManageProfilePhoto?: () => void;
  isProfilePhotoBusy?: boolean;
  onDeletePost: (post: WorkoutPost) => void;
  completedWorkouts: CompletedWorkoutRecord[];
  completedWorkoutsError?: string | null;
  onRetryWorkoutHistory?: () => void;
  posts: WorkoutPost[];
  postsLoading?: boolean;
  profile: UserProfile;
  themeMode?: ThemeMode;
  userId?: string | null;
  onOpenCreator?: (creator: CreatorWorkoutCatalog) => void;
  onBrowseCreators?: () => void;
  /** Opens the dedicated referral screen (Invite Friends card). */
  onOpenReferrals?: () => void;
  coachingMe?: CoachingClientMe | null;
  onOpenCoaching?: () => void;
}

export function ProfileScreen({
  onOpenSettings,
  onUpdateUsername,
  usernameChangedAt,
  onManageProfilePhoto,
  isProfilePhotoBusy = false,
  onDeletePost,
  completedWorkouts,
  completedWorkoutsError = null,
  onRetryWorkoutHistory,
  posts,
  postsLoading = false,
  profile,
  themeMode = "dark",
  userId = null,
  onOpenCreator,
  onBrowseCreators,
  onOpenReferrals,
  coachingMe = null,
  onOpenCoaching,
}: ProfileScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const [activeViewTab, setActiveViewTab] = useState<ProfileViewTab>("activity");

  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  // Username modal state
  const [isUsernameModalOpen, setIsUsernameModalOpen] = useState(false);
  const [draftUsername, setDraftUsername] = useState(profile.username ?? "");
  const [usernameAvailability, setUsernameAvailability] = useState<
    "idle" | "checking" | "available" | "taken" | "error"
  >("idle");
  const [isSavingUsername, setIsSavingUsername] = useState(false);
  const usernameDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isUsernameModalOpen) {
      setDraftUsername(profile.username ?? "");
      setUsernameAvailability("idle");
    }
  }, [isUsernameModalOpen, profile.username]);

  const cooldownDaysLeft = useMemo(() => {
    if (!usernameChangedAt) return 0;
    const ms =
      USERNAME_COOLDOWN_DAYS * 24 * 60 * 60 * 1000 -
      (Date.now() - new Date(usernameChangedAt).getTime());
    return ms > 0 ? Math.ceil(ms / (24 * 60 * 60 * 1000)) : 0;
  }, [usernameChangedAt]);
  const isUsernameCooledDown = cooldownDaysLeft > 0;
  const usernameCooldownLabel =
    cooldownDaysLeft === 1 ? "1 day" : `${cooldownDaysLeft} days`;
  const usernameCooldownMessage = `You can change your username in ${usernameCooldownLabel}.`;

  const cleanDraftUsername = draftUsername.trim().toLowerCase();
  const isUsernameFormatValid = USERNAME_RE.test(cleanDraftUsername);
  const usernameIsUnchanged =
    cleanDraftUsername === (profile.username ?? "").toLowerCase();
  const canSaveUsername =
    isUsernameFormatValid &&
    !usernameIsUnchanged &&
    usernameAvailability === "available" &&
    !isUsernameCooledDown;

  useEffect(() => {
    if (usernameDebounceRef.current) {
      clearTimeout(usernameDebounceRef.current);
    }
    if (!isUsernameFormatValid || usernameIsUnchanged) {
      setUsernameAvailability("idle");
      return;
    }
    setUsernameAvailability("checking");
    usernameDebounceRef.current = setTimeout(async () => {
      try {
        const res = await checkUsernameAvailability(cleanDraftUsername);
        setUsernameAvailability(res.available ? "available" : "taken");
      } catch {
        setUsernameAvailability("error");
      }
    }, USERNAME_DEBOUNCE_MS);
    return () => {
      if (usernameDebounceRef.current) clearTimeout(usernameDebounceRef.current);
    };
  }, [cleanDraftUsername, isUsernameFormatValid, usernameIsUnchanged]);

  function errorMessage(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    if (error instanceof Error) return error.message;
    return "Something went wrong. Try again.";
  }

  const handleSaveUsername = async () => {
    if (!canSaveUsername || isSavingUsername || !onUpdateUsername) return;
    setIsSavingUsername(true);
    try {
      await onUpdateUsername(cleanDraftUsername);
      setIsUsernameModalOpen(false);
    } catch (error) {
      Alert.alert("Could not update username", errorMessage(error));
    } finally {
      setIsSavingUsername(false);
    }
  };

  const hasGenericName = isGenericAppleName(profile.full_name);
  const displayName =
    hasGenericName && profile.username ? `@${profile.username}` : profile.full_name;

  const initials = profile.full_name
    .split(" ")
    .map((part) => part[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const contributionGraph = useMemo(
    () => buildContributionWeeks(completedWorkouts, { weeks: CONTRIBUTION_WEEKS }),
    [completedWorkouts],
  );

  const profileStats = useMemo(() => {
    if (completedWorkoutsError) {
      return [
        { key: "streak", label: "Streak", value: "-" },
        { key: "week", label: "Week", value: "-" },
        { key: "total", label: "Workouts", value: "-" },
        { key: "best", label: "Best", value: "-" },
      ];
    }

    const streak = getStreakDays(completedWorkouts);
    const thisWeek = getThisWeekStats(completedWorkouts);
    const total = getTotalWorkouts(completedWorkouts);
    const best = getLongestStreakDays(completedWorkouts);

    return [
      { key: "streak", label: "Streak", value: String(streak) },
      { key: "week", label: "Week", value: String(thisWeek.count) },
      { key: "total", label: "Workouts", value: String(total) },
      { key: "best", label: "Best", value: String(best) },
    ];
  }, [completedWorkouts, completedWorkoutsError]);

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

  const postsSubtitle =
    posts.length > 0 ? `${posts.length} post${posts.length === 1 ? "" : "s"}` : null;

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
        contentContainerStyle={[styles.content, { paddingBottom: tabBarScrollPad }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text numberOfLines={1} style={styles.headerUsername}>
            {headerUsername}
          </Text>
          <Pressable
            accessibilityLabel="Settings"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onOpenSettings}
            style={styles.settingsButton}
          >
            <Ionicons color={theme.colors.textPrimary} name="settings-outline" size={22} />
          </Pressable>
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
            <ProfileStatsRow stats={profileStats} themeMode={themeMode} variant="inline" />
          </View>
        </View>

        <View style={styles.profileCopy}>
          <Text numberOfLines={2} style={styles.profileName}>
            {displayName}
          </Text>
          {onUpdateUsername ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setIsUsernameModalOpen(true)}
              style={styles.usernameRow}
            >
              <Text
                style={[
                  styles.usernameHandle,
                  !profile.username && styles.usernameHandlePlaceholder,
                ]}
              >
                {profile.username ? `@${profile.username}` : "Set username"}
              </Text>
              <Ionicons
                color={isUsernameCooledDown ? theme.colors.textMuted : theme.colors.primary}
                name={isUsernameCooledDown ? "lock-closed-outline" : "pencil"}
                size={13}
              />
            </Pressable>
          ) : profile.username ? (
            <Text style={styles.usernameHandle}>@{profile.username}</Text>
          ) : null}
          {isUsernameCooledDown ? (
            <Text style={styles.usernameCooldownInline}>
              Change in {usernameCooldownLabel}
            </Text>
          ) : null}
        </View>

        {completedWorkoutsError ? (
          <FeedbackCard
            actionLabel="Try again"
            body={completedWorkoutsError}
            icon="alert-circle-outline"
            onAction={onRetryWorkoutHistory}
            theme={theme}
            title="Couldn't load workout history"
          />
        ) : null}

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
            {completedWorkoutsError ? (
              <Text style={styles.tabMeta}>Workout history unavailable right now.</Text>
            ) : (
              <Text style={styles.tabMeta}>
                {contributionGraph.totalDays} active{" "}
                {contributionGraph.totalDays === 1 ? "day" : "days"}
              </Text>
            )}
            {!completedWorkoutsError ? (
              <WorkoutContributionGraph
                graph={contributionGraph}
                themeMode={themeMode}
                variant="plain"
              />
            ) : null}
          </View>
        ) : null}

        {activeViewTab === "community" ? (
          <View style={styles.tabPanel}>
            {coachingCommunity ? (
              <View style={[styles.communityCard, styles.coachingCommunityBlock]}>
                <Text style={styles.coachingCommunityLabel}>Community</Text>
                <Text style={styles.coachingCommunityName}>{coachingCommunity.communityName}</Text>
                {coachingCommunity.programLine ? (
                  <Text style={styles.coachingProgramLine}>{coachingCommunity.programLine}</Text>
                ) : null}
              </View>
            ) : onOpenCoaching && coachingMe && !coachingMe.linked ? (
              <Pressable
                accessibilityRole="button"
                onPress={onOpenCoaching}
                style={({ pressed }) => [
                  styles.coachingCta,
                  styles.communityCard,
                  pressed ? styles.coachingCtaPressed : null,
                ]}
              >
                <Ionicons color={theme.colors.primary} name="people-outline" size={18} />
                <Text style={styles.coachingCtaText}>Find a coach</Text>
                <Ionicons color={theme.colors.primary} name="chevron-forward" size={14} />
              </Pressable>
            ) : null}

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

        {activeViewTab === "posts" ? (
          <View style={styles.tabPanel}>
            {postsSubtitle ? <Text style={styles.tabMeta}>{postsSubtitle}</Text> : null}
            {postsLoading && posts.length === 0 ? (
              <View style={styles.feedLoading}>
                <ActivityIndicator color={theme.colors.primary} />
              </View>
            ) : posts.length === 0 ? (
              <View style={styles.postsEmptyState}>
                <Text style={styles.emptyBody}>
                  Log a workout to post your first update.
                </Text>
              </View>
            ) : (
              <View style={styles.feed}>
                {posts.map((post, index) => (
                  <PostCard
                    key={post.id}
                    embedded
                    embeddedFirst={index === 0}
                    onDelete={onDeletePost}
                    post={post}
                    themeMode={themeMode}
                  />
                ))}
              </View>
            )}
          </View>
        ) : null}
      </ScrollView>

      {/* Username edit modal */}
      <Modal
        animationType="fade"
        onRequestClose={() => {
          if (!isSavingUsername) setIsUsernameModalOpen(false);
        }}
        transparent
        visible={isUsernameModalOpen}
      >
        <View style={styles.modalOuter}>
          <Pressable
            disabled={isSavingUsername}
            onPress={() => setIsUsernameModalOpen(false)}
            style={styles.modalBackdrop}
          />
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.modalRoot}
          >
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Your username</Text>
              {isUsernameCooledDown ? (
                <Text style={styles.cooldownNotice}>{usernameCooldownMessage}</Text>
              ) : (
                <Text style={styles.modalCaption}>
                  Usernames must be unique. You can change yours once every 7 days.
                </Text>
              )}
              <View style={styles.usernameInputShell}>
                <Text style={styles.usernameAt}>@</Text>
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoFocus
                  editable={!isSavingUsername && !isUsernameCooledDown}
                  keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                  maxLength={20}
                  onChangeText={(v) =>
                    setDraftUsername(v.toLowerCase().replace(/[^a-z0-9_]/g, ""))
                  }
                  placeholder="fitfo_lifter"
                  placeholderTextColor={theme.colors.textMuted}
                  selectionColor={theme.colors.primary}
                  style={styles.usernameInput}
                  translatePlaceholder={false}
                  value={draftUsername}
                />
                {usernameAvailability === "checking" ? (
                  <ActivityIndicator color={theme.colors.primary} size="small" />
                ) : usernameAvailability === "available" ? (
                  <Ionicons color={theme.colors.success} name="checkmark-circle" size={20} />
                ) : usernameAvailability === "taken" ? (
                  <Ionicons color={theme.colors.error} name="close-circle" size={20} />
                ) : null}
              </View>
              {usernameAvailability === "taken" ? (
                <Text style={styles.usernameHintError}>That username is already taken.</Text>
              ) : usernameAvailability === "available" ? (
                <Text style={styles.usernameHintOk}>@{cleanDraftUsername} is available!</Text>
              ) : !isUsernameFormatValid && draftUsername.length > 0 ? (
                <Text style={styles.usernameHintError}>
                  3-20 chars, letters, numbers, underscores. Must start and end with a
                  letter or number.
                </Text>
              ) : null}
              <View style={styles.modalActions}>
                <Pressable
                  disabled={isSavingUsername}
                  hitSlop={8}
                  onPress={() => setIsUsernameModalOpen(false)}
                  style={styles.modalButtonGhost}
                >
                  <Text style={styles.modalButtonGhostText}>Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={isSavingUsername || !canSaveUsername}
                  hitSlop={8}
                  onPress={() => {
                    void handleSaveUsername();
                  }}
                  style={[
                    styles.modalButtonPrimary,
                    !canSaveUsername || isSavingUsername
                      ? styles.modalButtonPrimaryDisabled
                      : null,
                    isUsernameCooledDown ? styles.modalButtonCooldown : null,
                  ]}
                >
                  {isSavingUsername ? (
                    <ActivityIndicator color={theme.colors.surface} size="small" />
                  ) : (
                    <Text
                      style={[
                        styles.modalButtonPrimaryText,
                        isUsernameCooledDown ? styles.modalButtonCooldownText : null,
                      ]}
                    >
                      {isUsernameCooledDown ? `Wait ${usernameCooldownLabel}` : "Save"}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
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
    profileName: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.3,
      textAlign: "left",
    },
    usernameRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-start",
      gap: 5,
    },
    usernameHandle: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "left",
    },
    usernameHandlePlaceholder: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    usernameCooldownInline: {
      color: theme.colors.textMuted,
      fontSize: 12,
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
    coachingCta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-start",
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.08)" : "rgba(71, 88, 240, 0.06)",
    },
    coachingCtaPressed: {
      opacity: 0.82,
    },
    coachingCtaText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    feed: {
      gap: 0,
    },
    feedLoading: {
      paddingVertical: 20,
      alignItems: "center",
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
    postsEmptyState: {
      alignItems: "center",
      gap: 8,
      paddingVertical: 8,
      paddingHorizontal: 4,
    },
    emptyIconWrap: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 4,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontFamily: "satoshi",
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
    },
    modalOuter: {
      flex: 1,
    },
    modalRoot: {
      flex: 1,
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    modalBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    modalCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 14,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    modalCaption: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
      lineHeight: 20,
      marginTop: -6,
    },
    cooldownNotice: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      marginBottom: 4,
    },
    usernameInputShell: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 52,
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 10,
      marginBottom: 6,
    },
    usernameAt: {
      fontSize: 18,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textMuted,
    },
    usernameInput: {
      flex: 1,
      minWidth: 0,
      fontSize: 18,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
      paddingVertical: 0,
    },
    usernameHintOk: {
      fontSize: 12,
      color: theme.colors.success,
      fontFamily: "Satoshi-Medium",
      marginBottom: 4,
    },
    usernameHintError: {
      fontSize: 12,
      color: theme.colors.error,
      fontFamily: "Satoshi-Medium",
      marginBottom: 4,
    },
    modalActions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 10,
      marginTop: 6,
    },
    modalButtonGhost: {
      minHeight: 48,
      paddingHorizontal: 18,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    modalButtonGhostText: {
      color: theme.colors.textSecondary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    modalButtonPrimary: {
      minHeight: 48,
      minWidth: 100,
      paddingHorizontal: 20,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    modalButtonPrimaryDisabled: {
      opacity: 0.45,
    },
    modalButtonCooldown: {
      backgroundColor: theme.colors.surfaceMuted,
      shadowOpacity: 0,
      elevation: 0,
      opacity: 1,
    },
    modalButtonPrimaryText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    modalButtonCooldownText: {
      color: theme.colors.textMuted,
    },
  });
