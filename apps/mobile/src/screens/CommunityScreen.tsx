import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CommunityChatPanel } from "../components/CommunityChatPanel";
import {
  CommunityCoachInbox,
  type CommunityInboxCoach,
} from "../components/CommunityCoachInbox";
import { Text } from "../components/LocalizedText";
import { UserProfileSheet } from "../components/UserProfileSheet";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import {
  ApiError,
  fetchMemberCompletedWorkout,
  getCompletedWorkout,
} from "../lib/api";
import {
  FitFoModal,
  useScreenTopInset,
  useScreenBottomInset,
} from "../lib/appInsets";
import { largestCoachCommunityName } from "../lib/coachDiscoverUtils";
import {
  dedupeWinsFeedPosts,
  formatWorkoutSummarySet,
  getCommunityFeed,
  getCommunityMe,
  trackCommunity,
  type CommunityPost,
  type CommunityWorkoutStartPayload,
} from "../lib/community";
import {
  formatPrImprovement,
  resolvePrChip,
  splitWinsFeedWithTopPrs,
} from "../lib/communityTopPrs";
import { F } from "../lib/fonts";
import { WorkoutSummaryScreen } from "./WorkoutSummaryScreen";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord } from "../types";

export type CommunityTab = "wins" | "chat" | "coach";

const GETTING_STARTED_SEEN_KEY = "fitfo.community.gettingStartedSeen";

interface CommunityScreenProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
  viewerUserId?: string | null;
  onClose: () => void;
  /** Route to the paid coaching upgrade (contextual CTAs). */
  onOpenPaywall?: () => void;
  /** Start a tappable Wins / WOD workout from a feed card. */
  onStartWorkout?: (
    payload: CommunityWorkoutStartPayload,
  ) => void | Promise<void>;
  /**
   * Inbound coach DMs (webinar / outreach). When set, shows a Messages tab
   * with an inbox → thread flow inside public Community.
   */
  coachInbox?: CommunityInboxCoach[] | null;
  /** Deep-link into a specific inbound DM when opening the Coach tab. */
  initialCoachDmId?: string | null;
  /** Optional tab to open when the sheet mounts / updates. */
  initialTab?: CommunityTab | null;
}

/** Paid benefits shown in the contextual upgrade sheet. */
function paidBenefits(
  coachName: string,
): { icon: keyof typeof Ionicons.glyphMap; text: string }[] {
  return [
    { icon: "chatbubble-ellipses-outline", text: `Direct access to ${coachName}` },
    { icon: "mic-outline", text: "Submit questions for live calls" },
    { icon: "barbell-outline", text: "A personalized training program" },
    { icon: "nutrition-outline", text: "Personalized nutrition guidance" },
    { icon: "checkmark-done-outline", text: "Weekly check-ins & progress reviews" },
    { icon: "people-outline", text: "A smaller, private coaching group" },
  ];
}

function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)}m`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)}h`;
  const d = h / 24;
  if (d < 7) return `${Math.floor(d)}d`;
  return `${Math.floor(d / 7)}w`;
}

function compactCount(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${m >= 10 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (n >= 1000) {
    const k = n / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(k >= 10 ? 0 : 1).replace(/\.0$/, "")}k`;
  }
  return String(n);
}

export function CommunityScreen({
  accessToken,
  themeMode = "dark",
  viewerUserId = null,
  onClose,
  onOpenPaywall,
  onStartWorkout,
  coachInbox = null,
  initialCoachDmId = null,
  initialTab = null,
}: CommunityScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const screenTopInset = useScreenTopInset(4);
  const screenBottomInset = useScreenBottomInset(12);

  const hasCoachInbox = (coachInbox?.length ?? 0) > 0 || Boolean(initialCoachDmId);

  const communityTabs = useMemo(() => {
    const tabs: { key: CommunityTab; name: string }[] = [
      { key: "wins", name: "Wins" },
      { key: "chat", name: "Chat" },
    ];
    if (hasCoachInbox) {
      tabs.push({ key: "coach", name: "Messages" });
    }
    return tabs;
  }, [hasCoachInbox]);

  const [activeTab, setActiveTab] = useState<CommunityTab>(
    initialTab === "coach" && hasCoachInbox ? "coach" : "wins",
  );
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [memberCount, setMemberCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [showGettingStarted, setShowGettingStarted] = useState(false);

  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [viewingWorkout, setViewingWorkout] = useState<{
    workout: CompletedWorkoutRecord;
    completedByName: string;
  } | null>(null);
  const [openingWorkoutPostId, setOpeningWorkoutPostId] = useState<
    string | null
  >(null);
  /** DM thread open — hide Community chrome so chat owns safe-area margins. */
  const [coachThreadActive, setCoachThreadActive] = useState(false);

  const didOpenTrack = useRef(false);

  useEffect(() => {
    if (!initialTab) {
      return;
    }
    if (initialTab === "coach" && !hasCoachInbox) {
      return;
    }
    setActiveTab(initialTab);
  }, [hasCoachInbox, initialTab]);

  useEffect(() => {
    if (activeTab === "coach" && !hasCoachInbox) {
      setActiveTab("wins");
    }
  }, [activeTab, hasCoachInbox]);

  const openWinWorkout = useCallback(
    async (post: CommunityPost) => {
      if (!accessToken || openingWorkoutPostId) {
        return;
      }
      const workoutId =
        post.workout_summary?.completed_workout_id?.trim() || "";
      const authorId = post.author.profile_id?.trim() || "";
      if (!workoutId || !authorId) {
        return;
      }
      setOpeningWorkoutPostId(post.id);
      try {
        const isOwn =
          Boolean(viewerUserId) && authorId === viewerUserId?.trim();
        const record = isOwn
          ? await getCompletedWorkout(accessToken, workoutId)
          : await fetchMemberCompletedWorkout(
              accessToken,
              authorId,
              workoutId,
            );
        setViewingWorkout({
          workout: record,
          completedByName: post.author.name?.trim() || "FitFo Member",
        });
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Couldn't open that workout.";
        Alert.alert("View workout", message);
      } finally {
        setOpeningWorkoutPostId(null);
      }
    },
    [accessToken, openingWorkoutPostId, viewerUserId],
  );

  const openAuthorProfile = useCallback((author: CommunityPost["author"]) => {
    const userId = author.profile_id?.trim();
    if (!userId || (viewerUserId && userId === viewerUserId)) {
      return;
    }
    setProfileUserId(userId);
  }, [viewerUserId]);

  const loadFeed = useCallback(async () => {
    setFeedError(null);
    try {
      const rows = await getCommunityFeed(accessToken, "wins");
      setPosts(dedupeWinsFeedPosts(rows));
    } catch {
      setPosts([]);
      setFeedError("Couldn't load the feed. Pull to refresh.");
    }
  }, [accessToken]);

  // First load: membership + Wins feed. Track the funnel step.
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setFeedError(null);
      const [me, gettingStartedSeen] = await Promise.all([
        getCommunityMe(accessToken).catch(() => null),
        AsyncStorage.getItem(GETTING_STARTED_SEEN_KEY).catch(() => "1"),
      ]);
      if (!alive) return;
      if (me) setMemberCount(me.total_members);
      const firstVisit = !gettingStartedSeen;
      setShowGettingStarted(firstVisit);
      if (firstVisit) {
        void AsyncStorage.setItem(GETTING_STARTED_SEEN_KEY, "1").catch(
          () => undefined,
        );
      }
      await loadFeed();
      if (!alive) return;
      setLoading(false);
      if (!didOpenTrack.current) {
        didOpenTrack.current = true;
        trackCommunity(accessToken, "community_opened", {});
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const switchTab = useCallback(
    async (tab: CommunityTab) => {
      setActiveTab(tab);
      if (tab === "chat") {
        trackCommunity(accessToken, "engaged", { surface: "chat_tab" });
        return;
      }
      if (tab === "coach") {
        trackCommunity(accessToken, "engaged", { surface: "coach_dm_tab" });
        return;
      }
      setLoading(true);
      await loadFeed();
      setLoading(false);
    },
    [accessToken, loadFeed],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    const me = await getCommunityMe(accessToken).catch(() => null);
    if (me) setMemberCount(me.total_members);
    await loadFeed();
    setRefreshing(false);
  }, [accessToken, loadFeed]);

  const openUpgrade = useCallback(() => {
    trackCommunity(accessToken, "viewed_paid", { from: activeTab });
    setUpgradeOpen(true);
  }, [accessToken, activeTab]);

  const startCheckout = useCallback(() => {
    trackCommunity(accessToken, "checkout_started", { from: activeTab });
    setUpgradeOpen(false);
    onOpenPaywall?.();
  }, [accessToken, activeTab, onOpenPaywall]);

  const { topPrs, feedPosts } = useMemo(() => {
    const split = splitWinsFeedWithTopPrs(posts, 3);
    return { topPrs: split.topPrs, feedPosts: split.feed };
  }, [posts]);

  const renderPost = useCallback(
    ({ item }: { item: CommunityPost }) => (
      <PostCard
        post={item}
        theme={theme}
        styles={styles}
        viewerUserId={viewerUserId}
        onOpenProfile={openAuthorProfile}
        onStartWorkout={onStartWorkout}
        onViewWorkout={openWinWorkout}
        openingWorkout={openingWorkoutPostId === item.id}
        isWinsFeed
      />
    ),
    [
      onStartWorkout,
      openAuthorProfile,
      openWinWorkout,
      openingWorkoutPostId,
      styles,
      theme,
      viewerUserId,
    ],
  );

  const listHeader = useMemo(() => {
    if (!showGettingStarted) return null;
    return (
      <GettingStartedCard styles={styles} theme={theme} onUpgrade={openUpgrade} />
    );
  }, [openUpgrade, showGettingStarted, styles, theme]);

  return (
    <View
      style={[
        styles.screen,
        // Chat thread owns its own home-indicator padding.
        { paddingBottom: coachThreadActive ? 0 : screenBottomInset },
      ]}
    >
      {!coachThreadActive ? (
        <>
          {/* Header — single status-bar inset (modal uses reserveSystemChrome={false}). */}
          <View style={[styles.header, { paddingTop: screenTopInset }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close community"
              hitSlop={10}
              onPress={onClose}
              style={styles.headerBtn}
            >
              <Ionicons name="chevron-down" size={22} color={theme.colors.textPrimary} />
            </Pressable>
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle}>Community</Text>
              {memberCount != null ? (
                <Text style={styles.headerSub} translate={false}>
                  {compactCount(memberCount)} members
                </Text>
              ) : null}
            </View>
            <View style={styles.headerBtn} />
          </View>

          <View style={styles.tabsWrap}>
            <View style={styles.tabs}>
              {communityTabs.map((tab) => {
                const active = tab.key === activeTab;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => void switchTab(tab.key)}
                    style={[styles.tab, active && styles.tabActive]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.tabText, active && styles.tabTextActive]}
                    >
                      {tab.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </>
      ) : null}

      {activeTab === "coach" && accessToken && viewerUserId ? (
        <View style={styles.coachChatWrap}>
          <CommunityCoachInbox
            accessToken={accessToken}
            coaches={coachInbox ?? []}
            initialCoachId={initialCoachDmId}
            themeMode={themeMode}
            userId={viewerUserId}
            onThreadActiveChange={setCoachThreadActive}
          />
        </View>
      ) : activeTab === "chat" ? (
        <CommunityChatPanel accessToken={accessToken} themeMode={themeMode} />
      ) : loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} size="large" />
        </View>
      ) : (
        <>
          {topPrs.length > 0 ? (
            <TopPrsSticky
              posts={topPrs}
              theme={theme}
              styles={styles}
              viewerUserId={viewerUserId}
              onOpenProfile={openAuthorProfile}
            />
          ) : null}
          <FlatList
            style={styles.feedList}
            data={feedPosts}
            keyExtractor={(p) => p.id}
            renderItem={renderPost}
            ListHeaderComponent={listHeader}
            contentContainerStyle={[
              styles.feed,
              feedPosts.length === 0 && topPrs.length === 0
                ? styles.feedEmpty
                : null,
              { paddingBottom: Math.max(insets.bottom, 16) + 40 },
            ]}
            ListEmptyComponent={
              topPrs.length > 0 ? null : (
                <EmptyState
                  styles={styles}
                  icon="trophy-outline"
                  text={
                    feedError ??
                    "Wins show up automatically when members hit PRs, volume bests, and streak milestones."
                  }
                />
              )
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={theme.colors.primary}
              />
            }
          />
        </>
      )}

      {upgradeOpen ? (
        <UpgradeSheet
          visible
          theme={theme}
          styles={styles}
          onClose={() => setUpgradeOpen(false)}
          onCheckout={startCheckout}
        />
      ) : null}

      <UserProfileSheet
        accessToken={accessToken}
        hideFriendActions
        onClose={() => setProfileUserId(null)}
        themeMode={themeMode}
        userId={profileUserId}
        viewerUserId={viewerUserId}
      />

      <FitFoModal
        animationType="slide"
        onRequestClose={() => setViewingWorkout(null)}
        visible={Boolean(viewingWorkout)}
      >
        {viewingWorkout ? (
          <WorkoutSummaryScreen
            completedByName={viewingWorkout.completedByName}
            initiallyShowExercises
            onBack={() => setViewingWorkout(null)}
            themeMode={themeMode}
            viewOnly
            workout={viewingWorkout.workout}
          />
        ) : null}
      </FitFoModal>
    </View>
  );
}

// ─── Post card ───────────────────────────────────────────────────────────────

function Avatar({
  author,
  styles,
  compact = false,
}: {
  author: CommunityPost["author"];
  styles: ReturnType<typeof createStyles>;
  compact?: boolean;
}) {
  const sizeStyle = compact ? styles.avatarCompact : styles.avatar;
  const initialStyle = compact
    ? styles.avatarInitialCompact
    : styles.avatarInitial;
  if (author.avatar_url) {
    return <Image source={{ uri: author.avatar_url }} style={sizeStyle} />;
  }
  const initial = (author.name || "?").trim().charAt(0).toUpperCase();
  return (
    <View style={[sizeStyle, styles.avatarFallback]}>
      <Text style={initialStyle}>{initial}</Text>
    </View>
  );
}

function winCongratsLine(post: CommunityPost): string {
  const firstName = post.author.name.trim().split(/\s+/)[0] || "They";
  if (post.kind === "pr" || post.workout_summary?.pr) {
    return `${firstName} just hit a PR`;
  }
  if (post.workout_summary?.streak != null && post.workout_summary.streak >= 3) {
    return `${firstName} just locked in a streak`;
  }
  return `${firstName} just finished a session`;
}

function PostCard({
  post,
  theme,
  styles,
  viewerUserId = null,
  onOpenProfile,
  onStartWorkout,
  onViewWorkout,
  openingWorkout = false,
  isWinsFeed = false,
}: {
  post: CommunityPost;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  viewerUserId?: string | null;
  onOpenProfile?: (author: CommunityPost["author"]) => void;
  onStartWorkout?: (
    payload: CommunityWorkoutStartPayload,
  ) => void | Promise<void>;
  /** Wins feed: open the finished session (full lift history). */
  onViewWorkout?: (post: CommunityPost) => void | Promise<void>;
  openingWorkout?: boolean;
  /** Wins feed: celebrate the finish and show full lift history. */
  isWinsFeed?: boolean;
}) {
  const w = post.workout_summary;
  const workoutId = (w?.completed_workout_id || "").trim() || null;
  // Explicit focus, or staff Workout of the Day cards without focus yet (pre-migration).
  const startFocus =
    w?.focus ||
    (post.kind === "workout" &&
    (post.author.role === "staff" || post.author.role === "coach")
      ? "full_body"
      : null);
  // Wins open the finished session; WOD / workout cards still start a session.
  const canView = Boolean(
    isWinsFeed && w && onViewWorkout && workoutId && post.author.profile_id,
  );
  const canStart = Boolean(
    !isWinsFeed && w && onStartWorkout && (workoutId || startFocus),
  );
  const startLabel = workoutId ? "Do it" : "Start";
  const [starting, setStarting] = useState(false);
  const lifts = Array.isArray(w?.lifts) ? w.lifts : [];

  const handleStart = () => {
    if (!canStart || !onStartWorkout || !w || starting) {
      return;
    }
    setStarting(true);
    void Promise.resolve(
      onStartWorkout({
        summary: startFocus ? { ...w, focus: startFocus } : w,
        authorProfileId: post.author.profile_id,
      }),
    ).finally(() => setStarting(false));
  };

  const handleView = () => {
    if (!canView || !onViewWorkout || openingWorkout) {
      return;
    }
    void onViewWorkout(post);
  };

  const durationMin =
    w?.duration_min != null &&
    Number.isFinite(w.duration_min) &&
    w.duration_min > 0 &&
    w.duration_min <= 300
      ? Math.round(w.duration_min)
      : null;
  const prChip = resolvePrChip(post);
  const authorUserId = post.author.profile_id?.trim() || null;
  const canOpenProfile = Boolean(
    authorUserId &&
      onOpenProfile &&
      (!viewerUserId || authorUserId !== viewerUserId),
  );
  const stats = [
    durationMin != null
      ? { label: "Duration", value: `${durationMin}m` }
      : null,
    w?.volume != null
      ? { label: "Volume", value: `${w.volume.toLocaleString()} lb` }
      : null,
    w?.streak != null ? { label: "Streak", value: String(w.streak) } : null,
  ].filter(Boolean) as { label: string; value: string }[];

  const workoutCardInner = w ? (
    <>
      <View style={styles.workoutHead}>
        <View
          style={[
            styles.workoutIconWrap,
            isWinsFeed ? styles.workoutIconWrapDone : null,
          ]}
        >
          <Ionicons
            name={isWinsFeed ? "checkmark" : "barbell"}
            size={13}
            color={theme.colors.primary}
          />
        </View>
        <Text style={styles.workoutTitle} numberOfLines={1}>
          {w.title ?? "Workout"}
        </Text>
        {canStart || canView ? (
          <View style={styles.workoutStartPill}>
            {starting || (canView && openingWorkout) ? (
              <ActivityIndicator color={theme.colors.primary} size="small" />
            ) : (
              <>
                <Text style={styles.workoutStartLabel}>
                  {canView ? "View" : startLabel}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={12}
                  color={theme.colors.primary}
                />
              </>
            )}
          </View>
        ) : isWinsFeed ? (
          <View style={styles.workoutDonePill}>
            <Text style={styles.workoutDoneLabel}>Finished</Text>
          </View>
        ) : null}
      </View>

      {stats.length > 0 ? (
        <View
          style={[
            styles.workoutStats,
            stats.length === 1 ? styles.workoutStatsSingle : null,
          ]}
        >
          {stats.map((stat, i) => (
            <View
              key={stat.label}
              style={[
                styles.workoutStat,
                stats.length > 1 ? styles.workoutStatFlex : null,
                stats.length > 1 && i < stats.length - 1
                  ? styles.workoutStatDivider
                  : null,
              ]}
            >
              <Text style={styles.workoutStatValue} numberOfLines={1}>
                {stat.value}
              </Text>
              <Text style={styles.workoutStatLabel}>{stat.label}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {prChip ? (
        <View style={styles.workoutPrRow}>
          <View style={styles.workoutPrBadge}>
            <Text style={styles.workoutPrBadgeText}>PR</Text>
          </View>
          <Text style={styles.workoutPrText} numberOfLines={1}>
            {prChip}
          </Text>
        </View>
      ) : null}

      {isWinsFeed && lifts.length > 0 ? (
        <View style={styles.workoutLifts}>
          {lifts.map((lift, liftIndex) => {
            const setLine = (lift.sets || [])
              .map(formatWorkoutSummarySet)
              .filter(Boolean)
              .join("  ·  ");
            return (
              <View
                key={`${lift.name}-${liftIndex}`}
                style={[
                  styles.workoutLiftRow,
                  liftIndex > 0 ? styles.workoutLiftRowSpaced : null,
                ]}
              >
                <Text style={styles.workoutLiftName} numberOfLines={2}>
                  {lift.name}
                </Text>
                {setLine ? (
                  <Text style={styles.workoutLiftSets}>{setLine}</Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </>
  ) : null;

  return (
    <View style={[styles.card, post.pinned && styles.cardPinned]}>
      <View style={styles.cardHead}>
        <Pressable
          accessibilityRole={canOpenProfile ? "button" : undefined}
          accessibilityLabel={
            canOpenProfile
              ? `View ${post.author.name}'s profile`
              : undefined
          }
          disabled={!canOpenProfile}
          onPress={() => onOpenProfile?.(post.author)}
          style={({ pressed }) => [
            styles.cardHeadProfile,
            pressed && canOpenProfile ? styles.pressed : null,
          ]}
        >
          <Avatar author={post.author} styles={styles} />
          <View style={styles.cardHeadText}>
            <View style={styles.nameRow}>
              <Text style={styles.authorName} numberOfLines={1}>
                {post.author.name}
              </Text>
              {post.author.verified ? (
                <Ionicons
                  name="checkmark-circle"
                  size={13}
                  color={theme.colors.coachAccent}
                />
              ) : null}
              <Text style={styles.metaDot}>·</Text>
              <Text style={styles.metaTime}>{timeAgo(post.created_at)}</Text>
            </View>
            {post.author.handle ? (
              <Text style={styles.metaHandle} numberOfLines={1}>
                @{post.author.handle}
              </Text>
            ) : null}
          </View>
        </Pressable>
      </View>

      {post.status === "answered" ? (
        <View style={styles.answeredBadge}>
          <Ionicons name="checkmark-done" size={12} color={theme.colors.success} />
          <Text style={styles.answeredText}>Answered by a coach</Text>
        </View>
      ) : null}

      {isWinsFeed && w ? (
        <Text style={styles.winCongrats}>{winCongratsLine(post)}</Text>
      ) : !isWinsFeed && post.body ? (
        <Text style={styles.body}>{post.body}</Text>
      ) : null}

      {w ? (
        canStart || canView ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint={
              canView
                ? "Opens the full session with every lift"
                : "Opens this workout so you can do it"
            }
            accessibilityLabel={
              canView
                ? `View ${w.title ?? "workout"}`
                : `${startLabel} ${w.title ?? "workout"}`
            }
            disabled={starting || (canView && openingWorkout)}
            onPress={canView ? handleView : handleStart}
            style={({ pressed }) => [
              styles.workoutCard,
              pressed ? styles.workoutCardPressed : null,
            ]}
          >
            {workoutCardInner}
          </Pressable>
        ) : (
          <View
            accessibilityLabel={
              isWinsFeed
                ? `${winCongratsLine(post)}: ${w.title ?? "workout"}`
                : undefined
            }
            style={styles.workoutCard}
          >
            {workoutCardInner}
          </View>
        )
      ) : null}
    </View>
  );
}

// ─── Sticky top PRs (Wins) ───────────────────────────────────────────────────

function TopPrsSticky({
  posts,
  theme,
  styles,
  viewerUserId = null,
  onOpenProfile,
}: {
  posts: CommunityPost[];
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  viewerUserId?: string | null;
  onOpenProfile?: (author: CommunityPost["author"]) => void;
}) {
  return (
    <View style={styles.topPrsWrap}>
      <View style={styles.topPrsHead}>
        <Ionicons name="trophy" size={14} color={theme.colors.primary} />
        <Text style={styles.topPrsTitle}>Top PRs</Text>
      </View>
      {posts.map((post, index) => (
        <TopPrRow
          key={post.id}
          rank={index + 1}
          post={post}
          styles={styles}
          viewerUserId={viewerUserId}
          onOpenProfile={onOpenProfile}
        />
      ))}
    </View>
  );
}

function TopPrRow({
  rank,
  post,
  styles,
  viewerUserId = null,
  onOpenProfile,
}: {
  rank: number;
  post: CommunityPost;
  styles: ReturnType<typeof createStyles>;
  viewerUserId?: string | null;
  onOpenProfile?: (author: CommunityPost["author"]) => void;
}) {
  const prText = resolvePrChip(post) || "Personal record";
  const preferKg = /\d(?:\.\d+)?\s*kg\b/i.test(prText);
  const improvement = formatPrImprovement(post, { preferKg });
  const authorUserId = post.author.profile_id?.trim() || null;
  const canOpenProfile = Boolean(
    authorUserId &&
      onOpenProfile &&
      (!viewerUserId || authorUserId !== viewerUserId),
  );

  return (
    <View style={styles.topPrRow}>
      <Pressable
        accessibilityRole={canOpenProfile ? "button" : undefined}
        accessibilityLabel={
          canOpenProfile
            ? `View ${post.author.name}'s profile`
            : `Top PR #${rank}: ${post.author.name}, ${prText}`
        }
        disabled={!canOpenProfile}
        onPress={() => onOpenProfile?.(post.author)}
        style={({ pressed }) => [
          styles.topPrProfile,
          pressed && canOpenProfile ? styles.pressed : null,
        ]}
      >
        <Text style={styles.topPrRank}>#{rank}</Text>
        <Avatar author={post.author} styles={styles} compact />
        <View style={styles.topPrTextCol}>
          <Text style={styles.topPrName} numberOfLines={1}>
            {post.author.name}
            {improvement ? (
              <Text style={styles.topPrDelta}> · {improvement}</Text>
            ) : null}
          </Text>
          <Text style={styles.topPrLift} numberOfLines={1}>
            {prText}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

// ─── Getting started / guidelines ────────────────────────────────────────────

function GettingStartedCard({
  styles,
  theme,
  onUpgrade,
}: {
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  onUpgrade: () => void;
}) {
  const rules = [
    "Wins celebrate automatically from your training: PRs, streaks, and big sessions.",
    "Chat is open to everyone - keep it respectful.",
    "Community posts are not medical advice.",
  ];
  return (
    <View style={styles.guideCard}>
      <Text style={styles.guideTitle}>Welcome to the community 👋</Text>
      <Text style={styles.guideBody}>
        A free space to cheer wins, chat with the crew, and stay consistent
        together.
      </Text>
      {rules.map((r) => (
        <View key={r} style={styles.guideRow}>
          <Ionicons name="checkmark-circle" size={16} color={theme.colors.success} />
          <Text style={styles.guideRowText}>{r}</Text>
        </View>
      ))}
      <View style={styles.guideDivider} />
      <Text style={styles.guideCompareTitle}>Free vs. Coaching</Text>
      <Text style={styles.guideBody}>
        The community is free forever. Coaching adds a personal coach, a program
        built for you, nutrition, and weekly check-ins.
      </Text>
      <Pressable style={styles.guideCta} onPress={onUpgrade}>
        <Text style={styles.guideCtaText}>See coaching</Text>
        <Ionicons name="arrow-forward" size={15} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

// ─── Empty state ─────────────────────────────────────────────────────────────

function EmptyState({
  styles,
  icon,
  text,
}: {
  styles: ReturnType<typeof createStyles>;
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
}) {
  return (
    <View style={styles.empty}>
      <Ionicons name={icon} size={30} color={styles.emptyIconColor.color} />
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

// ─── Upgrade sheet ───────────────────────────────────────────────────────────

function UpgradeSheet({
  visible,
  theme,
  styles,
  onClose,
  onCheckout,
}: {
  visible: boolean;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  onClose: () => void;
  onCheckout: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { catalog } = useCoachingCoaches();
  const topCoachName = useMemo(
    () => largestCoachCommunityName(catalog),
    [catalog],
  );
  const benefits = useMemo(() => paidBenefits(topCoachName), [topCoachName]);
  const sheetBottomPadding = Math.max(insets.bottom, 12) + 8;

  return (
    <FitFoModal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={styles.sheetDismiss} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: sheetBottomPadding }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.upgradeHero}>
            <Ionicons name="sparkles" size={22} color={theme.colors.primary} />
            <Text style={styles.upgradeTitle} translate={false}>
              {`Get ${topCoachName} in your corner`}
            </Text>
            <Text style={styles.upgradeSub}>
              The community is free. Coaching makes it personal.
            </Text>
          </View>
          <View style={styles.upgradeList}>
            {benefits.map((b) => (
              <View key={b.text} style={styles.upgradeItem}>
                <View style={styles.upgradeItemIcon}>
                  <Ionicons name={b.icon} size={16} color={theme.colors.primary} />
                </View>
                <Text style={styles.upgradeItemText} translate={false}>
                  {b.text}
                </Text>
              </View>
            ))}
          </View>
          <Pressable style={styles.upgradeCta} onPress={onCheckout}>
            <Text style={styles.upgradeCtaText}>Join the coaching community</Text>
          </Pressable>
          <Pressable hitSlop={8} onPress={onClose} style={styles.upgradeLater}>
            <Text style={styles.upgradeLaterText}>Maybe later</Text>
          </Pressable>
        </View>
      </View>
    </FitFoModal>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    // Header
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 8,
      paddingBottom: 4,
    },
    headerBtn: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    headerCenter: { flex: 1, alignItems: "center" },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 18,
      letterSpacing: -0.2,
    },
    headerSub: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11.5,
      marginTop: 1,
    },
    // Tabs — even width across the bar
    tabsWrap: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    tabs: {
      flexDirection: "row",
      alignItems: "stretch",
      paddingHorizontal: 4,
    },
    tab: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4,
      paddingTop: 12,
      paddingBottom: 11,
      borderBottomWidth: 2,
      borderBottomColor: "transparent",
    },
    tabActive: { borderBottomColor: theme.colors.primary },
    tabText: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 13.5,
      textAlign: "center",
      letterSpacing: -0.2,
    },
    tabTextActive: { color: theme.colors.textPrimary },
    // Feed
    loading: { flex: 1, alignItems: "center", justifyContent: "center" },
    feedList: { flex: 1 },
    coachChatWrap: { flex: 1, minHeight: 0 },
    feed: { paddingTop: 8, flexGrow: 1 },
    feedEmpty: { flexGrow: 1, justifyContent: "center" },
    // Sticky top PRs
    topPrsWrap: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.background,
      paddingBottom: 8,
    },
    topPrsHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 6,
    },
    topPrsTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 13,
      letterSpacing: -0.1,
    },
    topPrRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    topPrProfile: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minWidth: 0,
    },
    topPrRank: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 13,
      width: 26,
    },
    topPrTextCol: { flex: 1, minWidth: 0 },
    topPrName: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 13.5,
      letterSpacing: -0.2,
    },
    topPrLift: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      marginTop: 1,
    },
    topPrDelta: {
      color: theme.colors.primary,
      fontFamily: F.semiBold,
      fontSize: 13.5,
    },
    avatarCompact: { width: 30, height: 30, borderRadius: 15 },
    avatarInitialCompact: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    card: {
      paddingHorizontal: 16,
      paddingVertical: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    cardPinned: {
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.primary,
      paddingLeft: 14,
    },
    cardHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 11,
    },
    cardHeadProfile: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 11,
      minWidth: 0,
    },
    avatar: { width: 38, height: 38, borderRadius: 19 },
    avatarFallback: {
      backgroundColor: theme.colors.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarInitial: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    cardHeadText: { flex: 1, minWidth: 0 },
    nameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minWidth: 0,
    },
    authorName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14.5,
      flexShrink: 1,
      letterSpacing: -0.2,
    },
    metaDot: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    metaTime: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      flexShrink: 0,
    },
    metaHandle: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      marginTop: 2,
    },
    answeredBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
      marginTop: 10,
    },
    answeredText: {
      color: theme.colors.success,
      fontFamily: F.semiBold,
      fontSize: 12,
    },
    body: {
      color: theme.colors.textPrimary,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      marginTop: 10,
      letterSpacing: -0.1,
    },
    winCongrats: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 15,
      lineHeight: 21,
      marginTop: 10,
      letterSpacing: -0.2,
    },
    // Workout attach card
    workoutCard: {
      marginTop: 12,
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 12,
      overflow: "hidden",
    },
    workoutCardPressed: {
      opacity: 0.9,
    },
    pressed: {
      opacity: 0.85,
    },
    workoutHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    workoutIconWrap: {
      width: 26,
      height: 26,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.coachAccentSoft,
    },
    workoutIconWrapDone: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.18)"
          : "rgba(71, 88, 240, 0.12)",
    },
    workoutTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 13.5,
      flex: 1,
      letterSpacing: -0.2,
    },
    workoutStartPill: {
      alignItems: "center",
      flexDirection: "row",
      gap: 1,
      flexShrink: 0,
      marginLeft: 4,
    },
    workoutStartLabel: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 12.5,
      letterSpacing: -0.1,
    },
    workoutDonePill: {
      flexShrink: 0,
      marginLeft: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.1)",
    },
    workoutDoneLabel: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 11.5,
      letterSpacing: -0.1,
    },
    workoutStats: {
      flexDirection: "row",
      alignItems: "flex-start",
      marginTop: 12,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      gap: 0,
    },
    workoutStatsSingle: {
      gap: 0,
    },
    workoutStat: {
      minWidth: 0,
      paddingRight: 8,
    },
    workoutStatFlex: {
      flex: 1,
    },
    workoutStatDivider: {
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: theme.colors.borderSoft,
      marginRight: 8,
    },
    workoutStatValue: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
      fontVariant: ["tabular-nums"],
      letterSpacing: -0.3,
    },
    workoutStatLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
      marginTop: 2,
    },
    workoutPrRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 12,
      paddingTop: 11,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    workoutPrBadge: {
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: 5,
      backgroundColor: theme.colors.coachAccentSoft,
    },
    workoutPrBadgeText: {
      color: theme.colors.primary,
      fontFamily: F.black,
      fontSize: 10,
      letterSpacing: 0.6,
    },
    workoutPrText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 13,
      letterSpacing: -0.2,
    },
    workoutLifts: {
      marginTop: 12,
      paddingTop: 11,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      gap: 0,
    },
    workoutLiftRow: {
      gap: 3,
    },
    workoutLiftRowSpaced: {
      marginTop: 10,
    },
    workoutLiftName: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 13.5,
      letterSpacing: -0.2,
    },
    workoutLiftSets: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      fontVariant: ["tabular-nums"],
      letterSpacing: -0.1,
    },
    // Getting started
    guideCard: {
      marginHorizontal: 16,
      marginTop: 8,
      marginBottom: 12,
      paddingHorizontal: 16,
      paddingVertical: 18,
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    guideTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 20,
      letterSpacing: -0.3,
    },
    guideBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
      marginTop: 8,
    },
    guideRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginTop: 10 },
    guideRowText: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    guideDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
      marginVertical: 16,
    },
    guideCompareTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
      letterSpacing: -0.2,
    },
    guideCta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 14,
      paddingVertical: 13,
      borderRadius: 14,
      backgroundColor: theme.colors.primary,
    },
    guideCtaText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 14 },
    // Empty
    empty: { alignItems: "center", paddingVertical: 60, gap: 12 },
    emptyIconColor: { color: theme.colors.textMuted },
    emptyText: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      textAlign: "center",
      paddingHorizontal: 40,
    },
    // Sheets
    sheetBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: theme.colors.overlay },
    sheetDismiss: { flex: 1 },
    sheet: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: theme.radii.xlarge,
      borderTopRightRadius: theme.radii.xlarge,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    sheetHandle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.surfaceStrong,
      marginBottom: 12,
    },
    sheetHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 12,
    },
    sheetCancel: { color: theme.colors.textSecondary, fontFamily: F.semiBold, fontSize: 15 },
    sheetTitle: { color: theme.colors.textPrimary, fontFamily: F.bold, fontSize: 16 },
    sheetPost: {
      paddingHorizontal: 18,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      minWidth: 64,
      alignItems: "center",
    },
    sheetPostDisabled: { opacity: 0.4 },
    sheetPostText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 14 },
    sheetKinds: { gap: 8, paddingBottom: 12 },
    kindChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    kindChipActive: { backgroundColor: theme.colors.primary },
    kindChipText: { color: theme.colors.textSecondary, fontFamily: F.semiBold, fontSize: 13 },
    kindChipTextActive: { color: "#FFFFFF" },
    postingToRow: { flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 8 },
    postingTo: { color: theme.colors.textMuted, fontFamily: F.medium, fontSize: 12 },
    composerInput: {
      minHeight: 120,
      color: theme.colors.textPrimary,
      fontFamily: F.regular,
      fontSize: 16,
      lineHeight: 23,
      textAlignVertical: "top",
      paddingVertical: 4,
    },
    composerHint: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 8,
    },
    // Upgrade sheet
    upgradeHero: { alignItems: "center", paddingHorizontal: 12, paddingBottom: 4 },
    upgradeTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 21,
      textAlign: "center",
      marginTop: 8,
    },
    upgradeSub: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      textAlign: "center",
      marginTop: 6,
    },
    upgradeList: { marginTop: 18, gap: 12 },
    upgradeItem: { flexDirection: "row", alignItems: "center", gap: 12 },
    upgradeItemIcon: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    upgradeItemText: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 14.5,
    },
    upgradeCta: {
      marginTop: 20,
      paddingVertical: 15,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      ...theme.shadows.primary,
    },
    upgradeCtaText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 15.5 },
    upgradeLater: { alignItems: "center", paddingVertical: 14 },
    upgradeLaterText: { color: theme.colors.textMuted, fontFamily: F.semiBold, fontSize: 14 },
  });
