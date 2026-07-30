import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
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
import { ComposePostSheet } from "../components/community/ComposePostSheet";
import { PostCommentsSheet } from "../components/community/PostCommentsSheet";
import { ReactionBar } from "../components/community/ReactionBar";
import { PublicChallengeDetailModal } from "../components/challenges/PublicChallengeDetailModal";
import { PublicChallengesPanel } from "../components/challenges/PublicChallengesPanel";
import { DirectMessagesPanel } from "../components/dm/DirectMessagesPanel";
import { UserProfileSheet } from "../components/UserProfileSheet";
import { WorkoutLiftHistory } from "../components/WorkoutLiftHistory";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { usePublicChallenges } from "../hooks/usePublicChallenges";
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
  dismissLocationPrompt,
  getCommunityFeed,
  getCommunityMe,
  getMyLocation,
  reactToCommunityPost,
  trackCommunity,
  type CommunityAuthor,
  type CommunityPost,
  type CommunityWorkoutStartPayload,
  type MemberLocation,
  type ReactionKind,
} from "../lib/community";
import { LocationPinSheet } from "../components/community/LocationPinSheet";
import {
  formatPrImprovement,
  resolvePrChip,
  splitWinsFeedWithTopPrs,
} from "../lib/communityTopPrs";
import {
  trackFeedCommentPosted,
  trackFeedOpened,
  trackFeedPostCreated,
  trackFeedPostShared,
  trackFeedReactionGiven,
} from "../lib/communityGrowthAnalytics";
import { buildCommunityPostShareText } from "../lib/communityShare";
import { F } from "../lib/fonts";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { WorkoutSummaryScreen } from "./WorkoutSummaryScreen";
import { getTheme, type ThemeMode } from "../theme";
import type { CompletedWorkoutRecord } from "../types";

/**
 * Top-level Community tabs. `wins` and `coach` are legacy aliases kept because
 * other screens deep-link with them; they normalize to `feed` and the Coaches
 * conversation, respectively.
 */
export type CommunityTab =
  | "feed"
  | "challenges"
  | "chat"
  | "wins"
  | "coach"
  /** @deprecated Legacy alias — opens Feed. Nearby is no longer a top tab. */
  | "nearby";

/** The three real tabs, in bar order. */
type ResolvedTab = "chat" | "feed" | "challenges";

/** Conversation surfaces inside the Chat tab. */
type ChatSurface = "room" | "friends" | "coaches";

const GETTING_STARTED_SEEN_KEY = "fitfo.community.gettingStartedSeen";

function resolveTab(tab: CommunityTab | null | undefined): ResolvedTab | null {
  switch (tab) {
    case "wins":
      return "feed";
    case "coach":
      return "chat";
    case "feed":
    case "challenges":
    case "chat":
      return tab;
    case "nearby":
      return "feed";
    default:
      return null;
  }
}

interface CommunityScreenProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
  viewerUserId?: string | null;
  /**
   * Close affordance for the modal presentation (chevron in the header). Omit
   * when Community is mounted directly as the Feed bottom-nav tab — there is
   * nothing to "close" back to, so the header renders without it. We treat
   * `onClose === undefined` as the signal for "running embedded as a tab"
   * (see `embedded` below) rather than adding a second boolean that could
   * drift out of sync with this one.
   */
  onClose?: () => void;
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
  /** Deep-link straight into a friend DM thread with this member. */
  initialDmUserId?: string | null;
  /** Optional tab to open when the sheet mounts / updates. */
  initialTab?: CommunityTab | null;
  /**
   * Route to friend discovery (the leaderboard's Add Friends flow). Shown from
   * the empty DM inbox — you can't message anyone until you have friends.
   */
  onOpenFriends?: () => void;
  /**
   * Scroll the feed to this post and briefly highlight it (e.g. a tapped
   * "community_post" inbox notification). Degrades silently if the post
   * isn't in the currently loaded page — never throws.
   */
  focusPostId?: string | null;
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
  initialDmUserId = null,
  initialTab = null,
  onOpenFriends,
  focusPostId = null,
}: CommunityScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const screenTopInset = useScreenTopInset(4);
  const screenBottomInset = useScreenBottomInset(12);
  // No `onClose` means Community is mounted directly as the Feed tab rather
  // than presented as a modal over another tab — see the prop doc comment.
  const embedded = onClose === undefined;
  const tabBarScrollPadding = useTabBarScrollPadding();

  // Coach outreach threads stay available for signed-in members (even with zero
  // threads yet) so outreach DMs don't disappear after joining a coaching plan.
  const hasCoachInbox = Boolean(accessToken);

  const communityTabs: { key: ResolvedTab; name: string }[] = useMemo(
    () => [
      { key: "chat", name: "Chat" },
      { key: "feed", name: "Feed" },
      { key: "challenges", name: "Challenges" },
    ],
    [],
  );

  const [activeTab, setActiveTab] = useState<ResolvedTab>(
    () => resolveTab(initialTab) ?? "feed",
  );
  /** Which conversation surface the Chat tab is showing. */
  const [chatSurface, setChatSurface] = useState<ChatSurface>(
    initialTab === "coach" && hasCoachInbox ? "coaches" : "room",
  );

  const chatSurfaces: { key: ChatSurface; name: string }[] = useMemo(() => {
    const surfaces: { key: ChatSurface; name: string }[] = [
      { key: "room", name: "Room" },
      { key: "friends", name: "Friends" },
    ];
    if (hasCoachInbox) {
      surfaces.push({ key: "coaches", name: "Coaches" });
    }
    return surfaces;
  }, [hasCoachInbox]);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const feedExhaustedRef = useRef(false);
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
  /** Post whose comment thread is open. */
  const [commentsPost, setCommentsPost] = useState<CommunityPost | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [locationPinOpen, setLocationPinOpen] = useState(false);
  const [myLocation, setMyLocation] = useState<MemberLocation | null>(null);
  const [locationPromptDismissed, setLocationPromptDismissed] = useState(true);
  const [publicChallengeId, setPublicChallengeId] = useState<string | null>(null);
  /** Member to open a DM with when the Messages surface mounts. */
  const [dmUserId, setDmUserId] = useState<string | null>(initialDmUserId);
  const [dmUnread, setDmUnread] = useState(0);
  /** A DM thread is open — hide chrome so the thread owns safe-area margins. */
  const [dmThreadActive, setDmThreadActive] = useState(false);
  /** Post to scroll to + briefly highlight, driven by the `focusPostId` prop. */
  const [highlightedPostId, setHighlightedPostId] = useState<string | null>(
    null,
  );
  const feedListRef = useRef<FlatList<CommunityPost>>(null);

  const {
    challenges: publicChallenges,
    isLoading: publicChallengesLoading,
    error: publicChallengesError,
    isMutating: publicChallengesMutating,
    refresh: refreshPublicChallenges,
    join: joinPublicChallengeById,
  } = usePublicChallenges(accessToken);

  const didOpenTrack = useRef(false);

  useEffect(() => {
    const resolved = resolveTab(initialTab);
    if (!resolved) {
      return;
    }
    setActiveTab(resolved);
    // A `coach` deep link means "open my coach thread", not just "open Chat".
    if (initialTab === "coach" && hasCoachInbox) {
      setChatSurface("coaches");
    }
  }, [hasCoachInbox, initialTab]);

  // A "message this member" deep link lands on Chat → Friends with the thread
  // already open. Keyed on the prop so re-opening for a different member works.
  useEffect(() => {
    if (!initialDmUserId) {
      return;
    }
    setDmUserId(initialDmUserId);
    setActiveTab("chat");
    setChatSurface("friends");
  }, [initialDmUserId]);

  useEffect(() => {
    if (chatSurface === "coaches" && !hasCoachInbox) {
      setChatSurface("room");
    }
  }, [chatSurface, hasCoachInbox]);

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
    if (!accessToken) {
      setPosts([]);
      setFeedError(null);
      return;
    }
    setFeedError(null);
    try {
      // "home" is the blended stream: member posts from the Feed channel plus
      // auto-celebrated Wins, ranked together server-side.
      const rows = await getCommunityFeed(accessToken, "home", 60);
      setPosts(dedupeWinsFeedPosts(rows));
      feedExhaustedRef.current = false;
    } catch {
      // A transient failure must not blank a feed the member already has —
      // keep whatever is on screen and surface the error inline instead.
      setFeedError("Couldn't refresh the feed. Pull to try again.");
    }
  }, [accessToken]);

  /** Infinite scroll: fetch posts strictly older than everything loaded. */
  const loadMorePosts = useCallback(async () => {
    if (
      !accessToken ||
      loadingMoreRef.current ||
      feedExhaustedRef.current ||
      posts.length === 0
    ) {
      return;
    }
    // Ranking only re-orders the newest page, so the oldest created_at we
    // hold is a safe strict-older-than cursor.
    const oldest = posts.reduce(
      (min, p) => (p.created_at && p.created_at < min ? p.created_at : min),
      posts[0]!.created_at,
    );
    if (!oldest) {
      return;
    }
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const older = await getCommunityFeed(accessToken, "home", 30, {
        before: oldest,
      });
      if (older.length === 0) {
        feedExhaustedRef.current = true;
      } else {
        setPosts((current) => {
          const seen = new Set(current.map((p) => p.id));
          const fresh = older.filter((p) => !seen.has(p.id));
          if (fresh.length === 0) {
            feedExhaustedRef.current = true;
            return current;
          }
          return dedupeWinsFeedPosts([...current, ...fresh]);
        });
      }
    } catch {
      // Silent — the member just stops paging; the next scroll retries.
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [accessToken, posts]);

  /** Patch one post in place — used by the optimistic reaction/comment paths. */
  const patchPost = useCallback(
    (postId: string, patch: Partial<CommunityPost>) => {
      setPosts((current) =>
        current.map((p) => (p.id === postId ? { ...p, ...patch } : p)),
      );
      setCommentsPost((current) =>
        current && current.id === postId ? { ...current, ...patch } : current,
      );
    },
    [],
  );

  const handleReact = useCallback(
    async (post: CommunityPost, kind: ReactionKind) => {
      if (!accessToken) return;
      const had = post.my_reactions.includes(kind);
      if (!had) {
        // Only the "give a reaction" transition, not the un-react toggle.
        trackFeedReactionGiven({
          postId: post.id,
          kind,
          isOwnPost: Boolean(
            viewerUserId && post.author.profile_id === viewerUserId,
          ),
        });
      }
      // Flip locally first so the tap feels instant, then reconcile with the
      // server's authoritative counts (or roll back if the call fails).
      patchPost(post.id, {
        my_reactions: had
          ? post.my_reactions.filter((k) => k !== kind)
          : [...post.my_reactions, kind],
        reaction_count: Math.max(0, post.reaction_count + (had ? -1 : 1)),
        reaction_counts: {
          ...post.reaction_counts,
          [kind]: Math.max(0, (post.reaction_counts[kind] ?? 0) + (had ? -1 : 1)),
        },
      });
      try {
        const result = await reactToCommunityPost(accessToken, post.id, kind);
        patchPost(post.id, {
          my_reactions: result.my_reactions,
          reaction_count: result.reaction_count,
          reaction_counts: result.reaction_counts,
        });
      } catch {
        patchPost(post.id, {
          my_reactions: post.my_reactions,
          reaction_count: post.reaction_count,
          reaction_counts: post.reaction_counts,
        });
      }
    },
    [accessToken, patchPost, viewerUserId],
  );

  const handleCommentCountChange = useCallback(
    (postId: string, count: number) => {
      if (commentsPost?.id === postId && count > commentsPost.comment_count) {
        // PostCommentsSheet's onCommentCountChange callback doesn't currently
        // distinguish a top-level comment from a reply, so `isReply` can't
        // be determined from here — defaults to false until that sheet
        // exposes it.
        trackFeedCommentPosted({ postId, isReply: false });
      }
      patchPost(postId, { comment_count: count });
    },
    [commentsPost, patchPost],
  );

  /** A new post lands at the top of the feed without a full refetch. */
  const handlePosted = useCallback((post: CommunityPost) => {
    setPosts((current) => [post, ...current.filter((p) => p.id !== post.id)]);
    trackFeedPostCreated({
      kind: post.kind,
      hasMedia: (post.media_urls?.length ?? 0) > 0,
      hasPlace: Boolean(post.place),
    });
  }, []);

  /** Jump to the Messages surface with a thread open for this member. */
  const openDmWith = useCallback((userId: string) => {
    setProfileUserId(null);
    setDmUserId(userId);
    setActiveTab("chat");
    setChatSurface("friends");
  }, []);

  // Stable identity: DirectMessagesPanel keys its polling effect on this, so an
  // inline arrow would restart the interval on every render.
  const handleDmUnreadChange = useCallback((total: number) => {
    setDmUnread(total);
  }, []);

  const handleJoinPublicChallenge = useCallback(
    (challengeId: string) => {
      void joinPublicChallengeById(challengeId).catch((err: unknown) => {
        Alert.alert(
          "Join challenge",
          err instanceof Error ? err.message : "Couldn't join that challenge.",
        );
      });
    },
    [joinPublicChallengeById],
  );

  const skipLocationPrompt = useCallback(() => {
    setLocationPromptDismissed(true);
    void dismissLocationPrompt(accessToken).catch(() => undefined);
  }, [accessToken]);

  // First load: membership + Wins feed. Track the funnel step.
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setFeedError(null);
      const [me, gettingStartedSeen, location] = await Promise.all([
        getCommunityMe(accessToken).catch(() => null),
        AsyncStorage.getItem(GETTING_STARTED_SEEN_KEY).catch(() => "1"),
        // Pre-migration servers 503 here; a missing pin just means no prompt.
        getMyLocation(accessToken).catch(() => null),
      ]);
      if (!alive) return;
      if (me) setMemberCount(me.total_members);
      if (location) {
        setMyLocation(location.location);
        setLocationPromptDismissed(
          location.prompt_dismissed || location.location != null,
        );
      }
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
        trackFeedOpened({
          source: embedded ? (focusPostId ? "notification" : "tab") : "fab",
        });
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const switchTab = useCallback(
    async (tab: ResolvedTab) => {
      setActiveTab(tab);
      if (tab !== "feed") {
        trackCommunity(accessToken, "engaged", { surface: `${tab}_tab` });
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

  // Scroll to and briefly highlight a post deep-linked from a notification
  // (e.g. "community_post" inbox action). If the post isn't in the currently
  // loaded page this quietly does nothing rather than crash — a later pull
  // to refresh (or the post simply not appearing) is an acceptable fallback.
  // The consumed ref keeps a feed reload (which produces a fresh feedPosts
  // array) from re-scrolling to the same post for the rest of the session,
  // since the focusPostId prop itself is never cleared upstream — same
  // pattern as DirectMessagesPanel's resolvedInitialUserId.
  const consumedFocusPostIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusPostId || consumedFocusPostIdRef.current === focusPostId) {
      return;
    }
    const index = feedPosts.findIndex((p) => p.id === focusPostId);
    if (index < 0) {
      return;
    }
    consumedFocusPostIdRef.current = focusPostId;
    setActiveTab("feed");
    setHighlightedPostId(focusPostId);
    // Let the Feed sub-tab mount/settle before asking the list to scroll.
    const scrollTimer = setTimeout(() => {
      feedListRef.current?.scrollToIndex({
        index,
        animated: true,
        viewPosition: 0.25,
      });
    }, 80);
    const highlightTimer = setTimeout(() => {
      setHighlightedPostId((current) =>
        current === focusPostId ? null : current,
      );
    }, 2500);
    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(highlightTimer);
    };
  }, [focusPostId, feedPosts]);

  const renderPost = useCallback(
    ({ item }: { item: CommunityPost }) => (
      <PostCard
        post={item}
        theme={theme}
        themeMode={themeMode}
        styles={styles}
        viewerUserId={viewerUserId}
        onOpenComments={setCommentsPost}
        onOpenProfile={openAuthorProfile}
        onReact={handleReact}
        onStartWorkout={onStartWorkout}
        onViewWorkout={openWinWorkout}
        openingWorkout={openingWorkoutPostId === item.id}
        highlighted={item.id === highlightedPostId}
        isWinsFeed
      />
    ),
    [
      handleReact,
      highlightedPostId,
      onStartWorkout,
      openAuthorProfile,
      openWinWorkout,
      openingWorkoutPostId,
      styles,
      theme,
      themeMode,
      viewerUserId,
    ],
  );

  const listHeader = useMemo(() => {
    const showLocationPrompt = !locationPromptDismissed && !myLocation;
    if (!showGettingStarted && !showLocationPrompt) return null;
    return (
      <>
        {showGettingStarted ? (
          <GettingStartedCard
            styles={styles}
            theme={theme}
            onUpgrade={openUpgrade}
          />
        ) : null}
        {showLocationPrompt ? (
          <LocationPromptCard
            onAdd={() => setLocationPinOpen(true)}
            onSkip={skipLocationPrompt}
            styles={styles}
            theme={theme}
          />
        ) : null}
      </>
    );
  }, [
    locationPromptDismissed,
    myLocation,
    openUpgrade,
    showGettingStarted,
    skipLocationPrompt,
    styles,
    theme,
  ]);

  // An open conversation thread owns its own safe-area margins, so Community
  // drops its bottom inset and hides its header/tabs while one is up.
  const threadActive = coachThreadActive || dmThreadActive;

  return (
    <View
      style={[
        styles.screen,
        { paddingBottom: threadActive ? 0 : screenBottomInset },
      ]}
    >
      {!threadActive ? (
        <>
          {/* Header — single status-bar inset (modal uses reserveSystemChrome={false}). */}
          <View style={[styles.header, { paddingTop: screenTopInset }]}>
            {onClose ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close community"
                hitSlop={10}
                onPress={onClose}
                style={styles.headerBtn}
              >
                <Ionicons name="chevron-down" size={22} color={theme.colors.textPrimary} />
              </Pressable>
            ) : (
              // Tab presentation has no "close" affordance — keep the header
              // balanced (title stays centered against the right spacer).
              <View style={styles.headerBtn} />
            )}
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

      {activeTab === "chat" ? (
        <View
          style={[
            styles.conversationWrap,
            // Room / Friends / Coaches all nest inside this wrap, so one
            // change covers the "chat" and "coach" sub-tab panels the FAB
            // never had to think about. An open thread owns its own
            // safe-area margins already (see `threadActive` above), so skip
            // it there rather than double-padding.
            embedded && !threadActive
              ? { paddingBottom: tabBarScrollPadding }
              : null,
          ]}
        >
          {!dmThreadActive && !coachThreadActive ? (
            <View style={styles.segmentRow}>
              {chatSurfaces.map((surface) => {
                const active = surface.key === chatSurface;
                return (
                  <Pressable
                    key={surface.key}
                    onPress={() => setChatSurface(surface.key)}
                    style={[
                      styles.segment,
                      active ? styles.segmentActive : null,
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.segmentText,
                        active ? styles.segmentTextActive : null,
                      ]}
                    >
                      {surface.name}
                    </Text>
                    {surface.key === "friends" && dmUnread > 0 ? (
                      <View style={styles.segmentBadge}>
                        <Text style={styles.segmentBadgeText} translate={false}>
                          {dmUnread > 9 ? "9+" : String(dmUnread)}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {chatSurface === "coaches" && accessToken && viewerUserId ? (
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
          ) : chatSurface === "friends" ? (
            <DirectMessagesPanel
              accessToken={accessToken}
              initialUserId={dmUserId}
              onFindFriends={onOpenFriends}
              onOpenProfile={setProfileUserId}
              onThreadActiveChange={setDmThreadActive}
              onUnreadTotalChange={handleDmUnreadChange}
              themeMode={themeMode}
              viewerUserId={viewerUserId}
            />
          ) : (
            <CommunityChatPanel
              accessToken={accessToken}
              themeMode={themeMode}
            />
          )}
        </View>
      ) : activeTab === "challenges" ? (
        <PublicChallengesPanel
          challenges={publicChallenges}
          error={publicChallengesError}
          isLoading={publicChallengesLoading}
          isMutating={publicChallengesMutating}
          onJoin={handleJoinPublicChallenge}
          onOpenChallenge={setPublicChallengeId}
          onRefresh={() => void refreshPublicChallenges()}
          themeMode={themeMode}
        />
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
          {feedError && feedPosts.length > 0 ? (
            <View style={styles.feedErrorBanner}>
              <Ionicons
                color={theme.colors.error}
                name="cloud-offline-outline"
                size={15}
              />
              <Text style={styles.feedErrorBannerText}>{feedError}</Text>
            </View>
          ) : null}
          <FlatList
            ref={feedListRef}
            style={styles.feedList}
            data={feedPosts}
            keyExtractor={(p) => p.id}
            nestedScrollEnabled
            renderItem={renderPost}
            ListHeaderComponent={listHeader}
            contentContainerStyle={[
              styles.feed,
              feedPosts.length === 0 && topPrs.length === 0
                ? styles.feedEmpty
                : null,
              // Modal presentation has no bottom nav underneath it, so it
              // only needs the safe-area inset; as a tab, the floating
              // BottomNav pill would otherwise overlap the last posts.
              {
                paddingBottom: embedded
                  ? tabBarScrollPadding
                  : Math.max(insets.bottom, 16) + 76,
              },
            ]}
            ListEmptyComponent={
              topPrs.length > 0 ? null : (
                <EmptyState
                  styles={styles}
                  icon="people-outline"
                  text={
                    feedError ??
                    "Nothing here yet. Post your session, and Wins will show up automatically when members hit PRs and streaks."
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
            onEndReached={() => void loadMorePosts()}
            onEndReachedThreshold={0.6}
            ListFooterComponent={
              loadingMore ? (
                <ActivityIndicator
                  color={theme.colors.primary}
                  style={styles.feedFooterSpinner}
                />
              ) : null
            }
            onScrollToIndexFailed={(info) => {
              // Item not measured yet (still virtualized offscreen) — one
              // best-effort retry at the estimated offset, then give up
              // quietly. Never let a deep-linked post crash the feed.
              requestAnimationFrame(() => {
                feedListRef.current?.scrollToOffset({
                  offset: info.averageItemLength * info.index,
                  animated: true,
                });
              });
            }}
          />
          <Pressable
            accessibilityLabel="Create a post"
            accessibilityRole="button"
            onPress={() => setComposeOpen(true)}
            style={({ pressed }) => [
              styles.composeFab,
              // Same clearance reasoning as the feed list above — lift the
              // compose button clear of the floating BottomNav pill when
              // Community is embedded as the Feed tab.
              {
                bottom: embedded
                  ? tabBarScrollPadding
                  : Math.max(insets.bottom, 12) + 8,
              },
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons color="#FFFFFF" name="create-outline" size={20} />
            <Text style={styles.composeFabText}>Post</Text>
          </Pressable>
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

      <PostCommentsSheet
        accessToken={accessToken}
        onClose={() => setCommentsPost(null)}
        onCommentCountChange={handleCommentCountChange}
        onOpenProfile={(author: CommunityAuthor) => {
          setCommentsPost(null);
          openAuthorProfile(author);
        }}
        postId={commentsPost?.id ?? null}
        postSummary={
          commentsPost?.body?.trim() ||
          (commentsPost ? winCongratsLine(commentsPost) : null)
        }
        themeMode={themeMode}
        visible={commentsPost != null}
      />

      <ComposePostSheet
        accessToken={accessToken}
        defaultPlaceLabel={myLocation?.label ?? null}
        defaultPlaceLat={myLocation?.lat ?? null}
        defaultPlaceLng={myLocation?.lng ?? null}
        onClose={() => setComposeOpen(false)}
        onPosted={handlePosted}
        themeMode={themeMode}
        visible={composeOpen}
      />

      <LocationPinSheet
        accessToken={accessToken}
        current={myLocation}
        onClose={() => setLocationPinOpen(false)}
        onSaved={(location) => {
          setMyLocation(location);
          setLocationPromptDismissed(true);
        }}
        themeMode={themeMode}
        visible={locationPinOpen}
      />

      <PublicChallengeDetailModal
        accessToken={accessToken}
        challengeId={publicChallengeId}
        onDismiss={() => setPublicChallengeId(null)}
        onMembershipChanged={() => void refreshPublicChallenges()}
        onOpenProfile={setProfileUserId}
        themeMode={themeMode}
        viewerUserId={viewerUserId}
        visible={publicChallengeId != null}
      />

      <UserProfileSheet
        accessToken={accessToken}
        hideFriendActions
        onClose={() => setProfileUserId(null)}
        onMessagePress={openDmWith}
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
  themeMode = "dark",
  styles,
  viewerUserId = null,
  onOpenComments,
  onOpenProfile,
  onReact,
  onStartWorkout,
  onViewWorkout,
  openingWorkout = false,
  isWinsFeed = false,
  highlighted = false,
}: {
  post: CommunityPost;
  theme: ReturnType<typeof getTheme>;
  themeMode?: ThemeMode;
  styles: ReturnType<typeof createStyles>;
  viewerUserId?: string | null;
  onOpenComments?: (post: CommunityPost) => void;
  onOpenProfile?: (author: CommunityPost["author"]) => void;
  onReact?: (post: CommunityPost, kind: ReactionKind) => void;
  onStartWorkout?: (
    payload: CommunityWorkoutStartPayload,
  ) => void | Promise<void>;
  /** Wins feed: open the finished session (full lift history). */
  onViewWorkout?: (post: CommunityPost) => void | Promise<void>;
  openingWorkout?: boolean;
  /** Wins feed: celebrate the finish and show full lift history. */
  isWinsFeed?: boolean;
  /** Briefly tinted after a notification deep-links straight to this post. */
  highlighted?: boolean;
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
  const [mediaWidth, setMediaWidth] = useState(0);
  const [mediaIndex, setMediaIndex] = useState(0);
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

  const prChip = resolvePrChip(post);
  const placeLabel = post.place?.label?.trim() || null;
  const mediaUrls = (post.media_urls ?? []).filter(Boolean);
  // A member's own words always win over the generated celebration line; the
  // blended feed carries both kinds of post, so this is per-post, not per-tab.
  const bodyText = post.body?.trim() || null;
  const authorUserId = post.author.profile_id?.trim() || null;
  const canOpenProfile = Boolean(
    authorUserId &&
      onOpenProfile &&
      (!viewerUserId || authorUserId !== viewerUserId),
  );
  const stats = [
    w?.volume != null
      ? { label: "Volume", value: `${w.volume.toLocaleString()} lb` }
      : null,
    w?.cardio_distance_mi != null
      ? { label: "Distance", value: `${w.cardio_distance_mi} mi` }
      : null,
    w?.cardio_pace_label
      ? { label: "Pace", value: w.cardio_pace_label }
      : null,
    w?.cardio_modality && w?.duration_min != null
      ? { label: "Time", value: `${w.duration_min} min` }
      : null,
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
        {canView ? (
          <Pressable
            accessibilityHint="Opens the workout summary"
            accessibilityLabel={`View ${w.title ?? "workout"}`}
            accessibilityRole="button"
            disabled={openingWorkout}
            hitSlop={8}
            onPress={handleView}
            style={({ pressed }) => [
              styles.workoutStartPill,
              pressed ? styles.pressed : null,
            ]}
          >
            {openingWorkout ? (
              <ActivityIndicator color={theme.colors.primary} size="small" />
            ) : (
              <>
                <Text style={styles.workoutStartLabel}>View</Text>
                <Ionicons
                  name="chevron-forward"
                  size={12}
                  color={theme.colors.primary}
                />
              </>
            )}
          </Pressable>
        ) : canStart ? (
          <View style={styles.workoutStartPill}>
            {starting ? (
              <ActivityIndicator color={theme.colors.primary} size="small" />
            ) : (
              <>
                <Text style={styles.workoutStartLabel}>{startLabel}</Text>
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
        <WorkoutLiftHistory lifts={lifts} themeMode={theme.mode} />
      ) : null}
    </>
  ) : null;

  return (
    <View
      style={[
        styles.card,
        post.pinned && styles.cardPinned,
        highlighted && styles.cardHighlighted,
      ]}
    >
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
                {post.author.handle ? `@${post.author.handle}` : post.author.name}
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
            {placeLabel ? (
              <View style={styles.placeRow}>
                <Ionicons
                  color={theme.colors.textMuted}
                  name="location-outline"
                  size={11}
                />
                <Text
                  numberOfLines={1}
                  style={styles.placeText}
                  translate={false}
                >
                  {placeLabel}
                </Text>
              </View>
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

      {bodyText ? (
        <Text style={styles.body} translate={false}>
          {bodyText}
        </Text>
      ) : isWinsFeed && w ? (
        <Text style={styles.winCongrats}>{winCongratsLine(post)}</Text>
      ) : null}

      {mediaUrls.length === 1 ? (
        <Image
          accessibilityIgnoresInvertColors
          source={{ uri: mediaUrls[0]! }}
          style={styles.postPhoto}
        />
      ) : mediaUrls.length > 1 ? (
        <View
          onLayout={(event) =>
            setMediaWidth(Math.round(event.nativeEvent.layout.width))
          }
          style={styles.postPhotoPager}
        >
          {mediaWidth > 0 ? (
            <ScrollView
              horizontal
              nestedScrollEnabled
              onMomentumScrollEnd={(event) =>
                setMediaIndex(
                  Math.max(
                    0,
                    Math.min(
                      mediaUrls.length - 1,
                      Math.round(
                        event.nativeEvent.contentOffset.x / mediaWidth,
                      ),
                    ),
                  ),
                )
              }
              pagingEnabled
              showsHorizontalScrollIndicator={false}
            >
              {mediaUrls.map((uri) => (
                <Image
                  key={uri}
                  accessibilityIgnoresInvertColors
                  source={{ uri }}
                  style={[styles.postPhotoPage, { width: mediaWidth }]}
                />
              ))}
            </ScrollView>
          ) : null}
          <View pointerEvents="none" style={styles.postPhotoDots}>
            {mediaUrls.map((uri, i) => (
              <View
                key={uri}
                style={[
                  styles.postPhotoDot,
                  i === mediaIndex ? styles.postPhotoDotActive : null,
                ]}
              />
            ))}
          </View>
        </View>
      ) : null}

      {w ? (
        canStart ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Opens this workout so you can do it"
            accessibilityLabel={`${startLabel} ${w.title ?? "workout"}`}
            disabled={starting}
            onPress={handleStart}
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

      {onReact && onOpenComments ? (
        <ReactionBar
          commentCount={post.comment_count}
          counts={post.reaction_counts}
          mine={post.my_reactions}
          onOpenComments={() => onOpenComments(post)}
          onReact={(kind) => onReact(post, kind)}
          onShare={() => {
            trackFeedPostShared({
              postId: post.id,
              kind: post.kind,
              isOwnPost: post.author.profile_id === viewerUserId,
            });
            void Share.share({
              message: buildCommunityPostShareText(post),
            }).catch(() => undefined);
          }}
          themeMode={themeMode}
          total={post.reaction_count}
        />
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

// ─── Location prompt ─────────────────────────────────────────────────────────

/**
 * Nudge to drop a location pin, shown at the top of the feed until the member
 * either sets one or dismisses it. Dismissal is persisted server-side, so this
 * asks once rather than on every open.
 */
function LocationPromptCard({
  onAdd,
  onSkip,
  styles,
  theme,
}: {
  onAdd: () => void;
  onSkip: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  return (
    <View style={styles.locPromptCard}>
      <View style={styles.locPromptIcon}>
        <Ionicons color={theme.colors.primary} name="location" size={18} />
      </View>
      <View style={styles.locPromptCopy}>
        <Text style={styles.locPromptTitle}>Who trains near you?</Text>
        <Text style={styles.locPromptBody}>
          Drop a pin on your general area to find lifting partners nearby. Just
          your city — never your exact spot.
        </Text>
        <View style={styles.locPromptActions}>
          <Pressable
            accessibilityRole="button"
            onPress={onAdd}
            style={({ pressed }) => [
              styles.locPromptCta,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text style={styles.locPromptCtaText}>Add my area</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={onSkip}
            style={styles.locPromptSkip}
          >
            <Text style={styles.locPromptSkipText}>Not now</Text>
          </Pressable>
        </View>
      </View>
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
      letterSpacing: -0.3,
    },
    tabTextActive: { color: theme.colors.textPrimary },
    // Chat tab: Room / Friends / Coaches switch
    conversationWrap: { flex: 1, minHeight: 0 },
    segmentRow: {
      flexDirection: "row",
      gap: 6,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 8,
    },
    segment: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    segmentActive: { backgroundColor: theme.colors.primary },
    segmentText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
      letterSpacing: -0.2,
    },
    segmentTextActive: { color: "#FFFFFF" },
    segmentBadge: {
      minWidth: 17,
      height: 17,
      borderRadius: 9,
      paddingHorizontal: 4,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.error,
    },
    segmentBadgeText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 10,
    },
    // Compose FAB (Feed tab)
    composeFab: {
      position: "absolute",
      right: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingHorizontal: 18,
      paddingVertical: 13,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    composeFabText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 14.5,
      letterSpacing: -0.2,
    },
    // Location prompt
    locPromptCard: {
      flexDirection: "row",
      gap: 12,
      marginHorizontal: 16,
      marginTop: 8,
      marginBottom: 12,
      paddingHorizontal: 14,
      paddingVertical: 14,
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    locPromptIcon: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.coachAccentSoft,
    },
    locPromptCopy: { flex: 1, minWidth: 0, gap: 4 },
    locPromptTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
      letterSpacing: -0.2,
    },
    locPromptBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13.5,
      lineHeight: 19,
    },
    locPromptActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      marginTop: 8,
    },
    locPromptCta: {
      paddingHorizontal: 16,
      paddingVertical: 9,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    locPromptCtaText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 13,
    },
    locPromptSkip: { paddingVertical: 9 },
    locPromptSkipText: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    // Feed
    loading: { flex: 1, alignItems: "center", justifyContent: "center" },
    feedList: { flex: 1 },
    feedFooterSpinner: { paddingVertical: 18 },
    feedErrorBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginHorizontal: 16,
      marginTop: 8,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.errorSoft,
      backgroundColor: theme.mode === "dark" ? "rgba(197,31,45,0.12)" : theme.colors.errorSoft,
    },
    feedErrorBannerText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 12.5,
      color: theme.colors.error,
    },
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
    // Brief tint for a notification-deep-linked post — same accent-soft
    // token used elsewhere (getting-started icon, workout badges) so it
    // reads as "highlighted", not "different card type".
    cardHighlighted: {
      backgroundColor: theme.colors.coachAccentSoft,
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
    placeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      marginTop: 2,
      minWidth: 0,
    },
    placeText: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11.5,
      flexShrink: 1,
    },
    postPhoto: {
      marginTop: 12,
      width: "100%",
      aspectRatio: 1,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
    },
    postPhotoPager: {
      marginTop: 12,
      width: "100%",
      aspectRatio: 1,
      borderRadius: 16,
      overflow: "hidden",
      backgroundColor: theme.colors.surfaceMuted,
    },
    postPhotoPage: {
      height: "100%",
    },
    postPhotoDots: {
      position: "absolute",
      bottom: 10,
      left: 0,
      right: 0,
      flexDirection: "row",
      justifyContent: "center",
      gap: 5,
    },
    postPhotoDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: "rgba(255,255,255,0.45)",
    },
    postPhotoDotActive: {
      backgroundColor: "#FFFFFF",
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
