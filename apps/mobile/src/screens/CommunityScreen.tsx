import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../components/LocalizedText";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { useDeviceInsets } from "../lib/appInsets";
import { largestCoachCommunityName } from "../lib/coachDiscoverUtils";
import {
  COMMUNITY_CHANNELS,
  PRIMARY_REACTIONS,
  getCommunityChannels,
  getCommunityFeed,
  getCommunityMe,
  reactToCommunityPost,
  trackCommunity,
  type ChannelKey,
  type CommunityChannel,
  type CommunityPost,
  type CommunityWorkoutStartPayload,
  type ReactionKind,
} from "../lib/community";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

const GETTING_STARTED_SEEN_KEY = "fitfo.community.gettingStartedSeen";

function visibleCommunityChannels(
  channels: CommunityChannel[],
): CommunityChannel[] {
  return channels.filter(
    (c) =>
      c.key !== "getting_started" &&
      c.key !== "questions" &&
      c.key !== "events",
  );
}

interface CommunityScreenProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
  onClose: () => void;
  /** Route to the paid coaching upgrade (contextual CTAs). */
  onOpenPaywall?: () => void;
  /** Start a tappable Wins / WOD workout from a feed card. */
  onStartWorkout?: (
    payload: CommunityWorkoutStartPayload,
  ) => void | Promise<void>;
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
  onClose,
  onOpenPaywall,
  onStartWorkout,
}: CommunityScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  const [channels, setChannels] = useState<CommunityChannel[]>(() =>
    visibleCommunityChannels(COMMUNITY_CHANNELS),
  );
  const [activeChannel, setActiveChannel] = useState<ChannelKey>("general");
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [memberCount, setMemberCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [showGettingStarted, setShowGettingStarted] = useState(false);

  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const didOpenTrack = useRef(false);

  const loadFeed = useCallback(
    async (channel: ChannelKey) => {
      setFeedError(null);
      try {
        setPosts(await getCommunityFeed(accessToken, channel));
      } catch {
        setPosts([]);
        setFeedError("Couldn't load the feed. Pull to refresh.");
      }
    },
    [accessToken],
  );

  // First load: membership + channels + initial feed. Track the funnel step.
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setFeedError(null);
      const [chs, me, gettingStartedSeen] = await Promise.all([
        getCommunityChannels(accessToken),
        getCommunityMe(accessToken).catch(() => null),
        AsyncStorage.getItem(GETTING_STARTED_SEEN_KEY).catch(() => "1"),
      ]);
      if (!alive) return;
      if (chs.length) setChannels(visibleCommunityChannels(chs));
      if (me) setMemberCount(me.total_members);
      const firstVisit = !gettingStartedSeen;
      setShowGettingStarted(firstVisit);
      if (firstVisit) {
        void AsyncStorage.setItem(GETTING_STARTED_SEEN_KEY, "1").catch(
          () => undefined,
        );
      }
      await loadFeed(activeChannel === "getting_started" ? "general" : activeChannel);
      if (activeChannel === "getting_started") {
        setActiveChannel("general");
      }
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

  const switchChannel = useCallback(
    async (channel: ChannelKey) => {
      setActiveChannel(channel);
      setLoading(true);
      await loadFeed(channel);
      setLoading(false);
    },
    [loadFeed],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    const me = await getCommunityMe(accessToken).catch(() => null);
    if (me) setMemberCount(me.total_members);
    await loadFeed(activeChannel);
    setRefreshing(false);
  }, [accessToken, activeChannel, loadFeed]);

  const onReact = useCallback(
    async (post: CommunityPost, kind: ReactionKind) => {
      const already = post.my_reactions.includes(kind);
      // Optimistic update.
      setPosts((prev) =>
        prev.map((p) => {
          if (p.id !== post.id) return p;
          const counts = { ...p.reaction_counts };
          counts[kind] = Math.max(0, (counts[kind] || 0) + (already ? -1 : 1));
          const mine = already
            ? p.my_reactions.filter((k) => k !== kind)
            : [...p.my_reactions, kind];
          const total = counts.fire + counts.flex + counts.clap + counts.strong;
          return { ...p, reaction_counts: counts, my_reactions: mine, reaction_count: total };
        }),
      );
      try {
        const res = await reactToCommunityPost(accessToken, post.id, kind);
        setPosts((prev) =>
          prev.map((p) =>
            p.id === post.id
              ? {
                  ...p,
                  reaction_counts: res.reaction_counts,
                  reaction_count: res.reaction_count,
                  my_reactions: res.my_reactions,
                }
              : p,
          ),
        );
      } catch {
        // Seed posts / offline: keep the optimistic state, no hard failure.
      }
    },
    [accessToken],
  );

  const openUpgrade = useCallback(() => {
    trackCommunity(accessToken, "viewed_paid", { from: activeChannel });
    setUpgradeOpen(true);
  }, [accessToken, activeChannel]);

  const startCheckout = useCallback(() => {
    trackCommunity(accessToken, "checkout_started", { from: activeChannel });
    setUpgradeOpen(false);
    onOpenPaywall?.();
  }, [accessToken, activeChannel, onOpenPaywall]);

  const renderPost = useCallback(
    ({ item }: { item: CommunityPost }) => (
      <PostCard
        post={item}
        theme={theme}
        styles={styles}
        onReact={onReact}
        onStartWorkout={onStartWorkout}
      />
    ),
    [onReact, onStartWorkout, styles, theme],
  );

  const listHeader = useMemo(() => {
    if (!showGettingStarted) return null;
    return (
      <GettingStartedCard styles={styles} theme={theme} onUpgrade={openUpgrade} />
    );
  }, [openUpgrade, showGettingStarted, styles, theme]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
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

      {/* Channel tabs */}
      <View style={styles.tabsWrap}>
        <View style={styles.tabs}>
          {channels.map((c) => {
            const active = c.key === activeChannel;
            return (
              <Pressable
                key={c.key}
                onPress={() => switchChannel(c.key)}
                style={[styles.tab, active && styles.tabActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.tabText, active && styles.tabTextActive]}
                >
                  {c.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Feed */}
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} size="large" />
        </View>
      ) : (
        <FlatList
          data={posts}
          keyExtractor={(p) => p.id}
          renderItem={renderPost}
          ListHeaderComponent={listHeader}
          contentContainerStyle={styles.feed}
          ListEmptyComponent={
            <EmptyState
              styles={styles}
              icon={
                activeChannel === "wins" ? "trophy-outline" : "chatbubbles-outline"
              }
              text={
                feedError ??
                (activeChannel === "wins"
                  ? "Wins show up automatically when members hit PRs, volume bests, and streak milestones."
                  : "Nothing here yet. FitFo posts updates here — members can't post yet.")
              }
            />
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.primary} />
          }
        />
      )}

      <UpgradeSheet
        visible={upgradeOpen}
        theme={theme}
        styles={styles}
        onClose={() => setUpgradeOpen(false)}
        onCheckout={startCheckout}
      />
    </View>
  );
}

// ─── Post card ───────────────────────────────────────────────────────────────

function Avatar({
  author,
  styles,
}: {
  author: CommunityPost["author"];
  styles: ReturnType<typeof createStyles>;
}) {
  if (author.avatar_url) {
    return <Image source={{ uri: author.avatar_url }} style={styles.avatar} />;
  }
  const initial = (author.name || "?").trim().charAt(0).toUpperCase();
  return (
    <View style={[styles.avatar, styles.avatarFallback]}>
      <Text style={styles.avatarInitial}>{initial}</Text>
    </View>
  );
}

function PostCard({
  post,
  theme,
  styles,
  onReact,
  onStartWorkout,
}: {
  post: CommunityPost;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  onReact: (post: CommunityPost, kind: ReactionKind) => void;
  onStartWorkout?: (
    payload: CommunityWorkoutStartPayload,
  ) => void | Promise<void>;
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
  const canStart = Boolean(w && onStartWorkout && (workoutId || startFocus));
  const startLabel = workoutId ? "Do it" : "Start";
  const [starting, setStarting] = useState(false);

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

  return (
    <View style={[styles.card, post.pinned && styles.cardPinned]}>
      <View style={styles.cardHead}>
        <Avatar author={post.author} styles={styles} />
        <View style={styles.cardHeadText}>
          <View style={styles.nameRow}>
            <Text style={styles.authorName} numberOfLines={1}>
              {post.author.name}
            </Text>
            {post.author.verified ? (
              <Ionicons name="checkmark-circle" size={14} color={theme.colors.coachAccent} />
            ) : null}
          </View>
          <Text style={styles.metaLine} numberOfLines={1}>
            {post.author.handle ? `@${post.author.handle} · ` : ""}
            {timeAgo(post.created_at)}
          </Text>
        </View>
      </View>

      {post.status === "answered" ? (
        <View style={styles.answeredBadge}>
          <Ionicons name="checkmark-done" size={12} color={theme.colors.success} />
          <Text style={styles.answeredText}>Answered by a coach</Text>
        </View>
      ) : null}

      {post.body ? <Text style={styles.body}>{post.body}</Text> : null}

      {w ? (
        <Pressable
          accessibilityRole={canStart ? "button" : undefined}
          accessibilityHint={canStart ? "Opens this workout so you can do it" : undefined}
          accessibilityLabel={
            canStart ? `${startLabel} ${w.title ?? "workout"}` : undefined
          }
          disabled={!canStart || starting}
          onPress={handleStart}
          style={({ pressed }) => [
            styles.workoutCard,
            canStart && pressed ? styles.workoutCardPressed : null,
          ]}
        >
          <View style={styles.workoutHead}>
            <Ionicons name="barbell" size={14} color={theme.colors.primary} />
            <Text style={styles.workoutTitle}>{w.title ?? "Workout"}</Text>
            {canStart ? (
              <View style={styles.workoutStartPill}>
                {starting ? (
                  <ActivityIndicator color={theme.colors.primary} size="small" />
                ) : (
                  <>
                    <Text style={styles.workoutStartLabel}>{startLabel}</Text>
                    <Ionicons name="chevron-forward" size={12} color={theme.colors.primary} />
                  </>
                )}
              </View>
            ) : null}
          </View>
          <View style={styles.workoutStats}>
            {w.duration_min != null ? (
              <WorkoutStat label="Duration" value={`${w.duration_min}m`} styles={styles} />
            ) : null}
            {w.volume != null ? (
              <WorkoutStat label="Volume" value={`${w.volume.toLocaleString()} lb`} styles={styles} />
            ) : null}
            {w.streak != null ? (
              <WorkoutStat label="Streak" value={String(w.streak)} styles={styles} />
            ) : null}
            {w.pr ? <WorkoutStat label="PR" value={w.pr} styles={styles} /> : null}
          </View>
        </Pressable>
      ) : null}

      {post.kind === "workout" || post.workout_summary ? (
        <View style={styles.reactionRow}>
          {PRIMARY_REACTIONS.map((kind) => {
            const count = post.reaction_counts[kind] || 0;
            const mine = post.my_reactions.includes(kind);
            const flameColor = mine ? theme.colors.primary : theme.colors.textSecondary;
            return (
              <Pressable
                key={kind}
                onPress={() => onReact(post, kind)}
                hitSlop={6}
                style={[styles.reaction, mine && styles.reactionActive]}
                accessibilityRole="button"
                accessibilityLabel="Did it"
              >
                <Ionicons
                  name={mine ? "flame" : "flame-outline"}
                  size={15}
                  color={flameColor}
                />
                <Text style={[styles.reactionLabel, mine && styles.reactionCountActive]}>
                  Did it
                </Text>
                {count > 0 ? (
                  <Text style={[styles.reactionCount, mine && styles.reactionCountActive]}>
                    {compactCount(count)}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function WorkoutStat({
  label,
  value,
  styles,
}: {
  label: string;
  value: string;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.workoutStat}>
      <Text style={styles.workoutStatValue}>{value}</Text>
      <Text style={styles.workoutStatLabel}>{label}</Text>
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
    "Follow General for FitFo updates and training talk.",
    "Wins celebrate automatically from your training: PRs, streaks, and big sessions.",
    "Tap a workout card to do it, or cheer with Did it.",
    "Community posts are not medical advice.",
  ];
  return (
    <View style={styles.guideCard}>
      <Text style={styles.guideTitle}>Welcome to the community 👋</Text>
      <Text style={styles.guideBody}>
        A free space to follow FitFo, cheer wins, and stay consistent together.
        Member posting isn&apos;t open yet.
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
  const deviceInsets = useDeviceInsets();
  const { catalog } = useCoachingCoaches();
  const topCoachName = useMemo(
    () => largestCoachCommunityName(catalog),
    [catalog],
  );
  const benefits = useMemo(() => paidBenefits(topCoachName), [topCoachName]);
  const sheetBottomPadding = Math.max(deviceInsets.bottom, 12) + 8;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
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
    </Modal>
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
      paddingTop: 2,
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
      paddingTop: 10,
      paddingBottom: 10,
      borderBottomWidth: 2,
      borderBottomColor: "transparent",
    },
    tabActive: { borderBottomColor: theme.colors.primary },
    tabText: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 13,
      textAlign: "center",
    },
    tabTextActive: { color: theme.colors.textPrimary },
    // Feed
    loading: { flex: 1, alignItems: "center", justifyContent: "center" },
    feed: { paddingTop: 4, paddingBottom: 48 },
    card: {
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    cardPinned: {
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.primary,
      paddingLeft: 14,
    },
    cardHead: { flexDirection: "row", alignItems: "center", gap: 10 },
    avatar: { width: 36, height: 36, borderRadius: 18 },
    avatarFallback: {
      backgroundColor: theme.colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarInitial: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    cardHeadText: { flex: 1 },
    nameRow: { flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" },
    authorName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      flexShrink: 1,
    },
    metaLine: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      marginTop: 1,
    },
    answeredBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
      marginTop: 8,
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
      marginTop: 8,
    },
    // Workout attach card
    workoutCard: {
      marginTop: 10,
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 12,
    },
    workoutCardPressed: {
      opacity: 0.88,
    },
    workoutHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 10 },
    workoutTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13.5,
      flex: 1,
    },
    workoutStartPill: {
      alignItems: "center",
      flexDirection: "row",
      gap: 2,
      marginLeft: "auto",
    },
    workoutStartLabel: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    workoutStats: { flexDirection: "row", flexWrap: "wrap", gap: 18 },
    workoutStat: {},
    workoutStatValue: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
      fontVariant: ["tabular-nums"],
    },
    workoutStatLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
      marginTop: 1,
    },
    // Reactions — compact, no heavy pills
    reactionRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 10 },
    reaction: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.mode === "dark" ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.03)",
    },
    reactionActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.08)",
    },
    reactionLabel: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12,
    },
    reactionCount: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 12,
      fontVariant: ["tabular-nums"],
    },
    reactionCountActive: { color: theme.colors.primary },
    // Getting started
    guideCard: {
      paddingHorizontal: 16,
      paddingVertical: 18,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    guideTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 20,
    },
    guideBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
      marginTop: 8,
    },
    guideRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
    guideRowText: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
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
    },
    guideCta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 14,
      paddingVertical: 13,
      borderRadius: 999,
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
