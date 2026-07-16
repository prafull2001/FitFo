import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "../components/LocalizedText";
import {
  COMMUNITY_CHANNELS,
  PRIMARY_REACTIONS,
  REACTION_EMOJI,
  createCommunityPost,
  getCommunityChannels,
  getCommunityEvents,
  getCommunityFeed,
  getCommunityMe,
  reactToCommunityPost,
  trackCommunity,
  type ChannelKey,
  type CommunityChannel,
  type CommunityEvent,
  type CommunityPost,
  type PostKind,
  type ReactionKind,
} from "../lib/community";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface CommunityScreenProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
  onClose: () => void;
  /** Route to the paid coaching upgrade (contextual CTAs). */
  onOpenPaywall?: () => void;
}

interface QuickAction {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  channel: ChannelKey;
  kind: PostKind;
  placeholder: string;
}

const QUICK_ACTIONS: QuickAction[] = [
  { label: "Share a win", icon: "trophy-outline", channel: "wins", kind: "win", placeholder: "What did you hit? Drop the PR or progress 🔥" },
  { label: "Ask a question", icon: "help-circle-outline", channel: "questions", kind: "question", placeholder: "Ask the community anything about training…" },
  { label: "Post progress", icon: "trending-up-outline", channel: "wins", kind: "progress", placeholder: "Share an update on your progress…" },
  { label: "Start a discussion", icon: "chatbubbles-outline", channel: "general", kind: "text", placeholder: "What's on your mind?" },
];

/** Paid benefits shown in the contextual upgrade sheet. */
const PAID_BENEFITS: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
  { icon: "chatbubble-ellipses-outline", text: "Direct access to Jacob & Nuno" },
  { icon: "mic-outline", text: "Submit questions for live calls" },
  { icon: "barbell-outline", text: "A personalized training program" },
  { icon: "nutrition-outline", text: "Personalized nutrition guidance" },
  { icon: "checkmark-done-outline", text: "Weekly check-ins & progress reviews" },
  { icon: "people-outline", text: "A smaller, private coaching group" },
];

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

function roleLabel(role: string): string | null {
  switch (role) {
    case "staff":
      return "FitFo";
    case "coach":
      return "Coach";
    case "creator":
      return "Creator";
    case "moderator":
      return "Mod";
    default:
      return null;
  }
}

function compactCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(n);
}

export function CommunityScreen({
  accessToken,
  themeMode = "dark",
  onClose,
  onOpenPaywall,
}: CommunityScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  const [channels, setChannels] = useState<CommunityChannel[]>(COMMUNITY_CHANNELS);
  const [activeChannel, setActiveChannel] = useState<ChannelKey>("general");
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [events, setEvents] = useState<CommunityEvent[]>([]);
  const [memberCount, setMemberCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [composerOpen, setComposerOpen] = useState(false);
  const [composer, setComposer] = useState<QuickAction>(QUICK_ACTIONS[3]);
  const [composerText, setComposerText] = useState("");
  const [posting, setPosting] = useState(false);

  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const activeMeta = channels.find((c) => c.key === activeChannel);
  const isEvents = activeChannel === "events";
  const isReadOnly = Boolean(activeMeta?.is_read_only);
  const didOpenTrack = useRef(false);

  const loadFeed = useCallback(
    async (channel: ChannelKey) => {
      if (channel === "events") {
        const ev = await getCommunityEvents(accessToken);
        setEvents(ev);
        setPosts([]);
      } else {
        const feed = await getCommunityFeed(accessToken, channel);
        setPosts(feed);
      }
    },
    [accessToken],
  );

  // First load: membership + channels + initial feed. Track the funnel step.
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const [chs, me] = await Promise.all([
        getCommunityChannels(accessToken),
        getCommunityMe(accessToken),
      ]);
      if (!alive) return;
      if (chs.length) setChannels(chs);
      setMemberCount(me.total_members);
      await loadFeed(activeChannel);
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
    await loadFeed(activeChannel);
    setRefreshing(false);
  }, [activeChannel, loadFeed]);

  const openComposer = useCallback((action: QuickAction) => {
    setComposer(action);
    setComposerText("");
    setComposerOpen(true);
  }, []);

  const submitPost = useCallback(async () => {
    const body = composerText.trim();
    if (!body || posting) return;
    setPosting(true);
    try {
      const created = await createCommunityPost(accessToken, {
        channel: composer.channel,
        kind: composer.kind,
        body,
      });
      setComposerOpen(false);
      setComposerText("");
      if (composer.channel === activeChannel) {
        setPosts((prev) => [created, ...prev]);
      } else {
        await switchChannel(composer.channel);
      }
    } catch {
      Alert.alert(
        "Couldn't post",
        "We couldn't share that just now. Check your connection and try again.",
      );
    } finally {
      setPosting(false);
    }
  }, [accessToken, activeChannel, composer, composerText, posting, switchChannel]);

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

  const onPostMenu = useCallback((post: CommunityPost) => {
    Alert.alert(post.author.name, undefined, [
      {
        text: "Report post",
        style: "destructive",
        onPress: () =>
          Alert.alert("Thanks for the heads up", "Our team will review this post."),
      },
      { text: `Mute @${post.author.handle ?? "user"}`, onPress: () => {} },
      { text: "Cancel", style: "cancel" },
    ]);
  }, []);

  const upgradeCopy = useMemo(() => {
    if (activeChannel === "questions")
      return "Want Jacob & Nuno to answer your question directly?";
    if (activeChannel === "wins")
      return "Get a personalized program and weekly coach feedback.";
    return "Get a personalized training program and weekly coach feedback.";
  }, [activeChannel]);

  const renderPost = useCallback(
    ({ item }: { item: CommunityPost }) => (
      <PostCard
        post={item}
        theme={theme}
        styles={styles}
        onReact={onReact}
        onMenu={onPostMenu}
      />
    ),
    [onPostMenu, onReact, styles, theme],
  );

  const listHeader = useMemo(() => {
    if (activeChannel === "getting_started") {
      return <GettingStartedCard styles={styles} theme={theme} onUpgrade={openUpgrade} />;
    }
    return null;
  }, [activeChannel, openUpgrade, styles, theme]);

  const listFooter = useMemo(() => {
    if (isEvents || activeChannel === "getting_started") return null;
    return (
      <UpgradeNudge
        copy={upgradeCopy}
        styles={styles}
        theme={theme}
        onPress={openUpgrade}
      />
    );
  }, [activeChannel, isEvents, openUpgrade, styles, theme, upgradeCopy]);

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
          <Ionicons name="chevron-down" size={24} color={theme.colors.textPrimary} />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Community</Text>
          <Text style={styles.headerSub}>
            {memberCount != null ? `${memberCount.toLocaleString()} members` : "FitFo community"}
            {"  ·  Free"}
          </Text>
        </View>
        <View style={styles.headerBtn} />
      </View>

      {/* Channel tabs */}
      <View style={styles.tabsWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabs}
        >
          {channels.map((c) => {
            const active = c.key === activeChannel;
            return (
              <Pressable
                key={c.key}
                onPress={() => switchChannel(c.key)}
                style={[styles.tab, active && styles.tabActive]}
              >
                {c.icon ? (
                  <Ionicons
                    name={c.icon as keyof typeof Ionicons.glyphMap}
                    size={15}
                    color={active ? "#FFFFFF" : theme.colors.textSecondary}
                  />
                ) : null}
                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                  {c.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Composer prompt (hidden on read-only channels) */}
      {!isReadOnly ? (
        <View style={styles.composerBar}>
          <Pressable
            style={styles.composerPrompt}
            onPress={() => openComposer(QUICK_ACTIONS[3])}
          >
            <Ionicons name="create-outline" size={18} color={theme.colors.textMuted} />
            <Text style={styles.composerPromptText}>Share something with the community…</Text>
          </Pressable>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.quickRow}
          >
            {QUICK_ACTIONS.map((a) => (
              <Pressable key={a.label} style={styles.quickChip} onPress={() => openComposer(a)}>
                <Ionicons name={a.icon} size={14} color={theme.colors.primary} />
                <Text style={styles.quickChipText}>{a.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* Feed */}
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} size="large" />
        </View>
      ) : isEvents ? (
        <FlatList
          data={events}
          keyExtractor={(e) => e.id}
          renderItem={({ item }) => (
            <EventCard event={item} styles={styles} theme={theme} onUpgrade={openUpgrade} />
          )}
          contentContainerStyle={styles.feed}
          ListEmptyComponent={
            <EmptyState styles={styles} icon="calendar-outline" text="No upcoming events yet. Check back soon." />
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.primary} />
          }
        />
      ) : (
        <FlatList
          data={posts}
          keyExtractor={(p) => p.id}
          renderItem={renderPost}
          ListHeaderComponent={listHeader}
          ListFooterComponent={listFooter}
          contentContainerStyle={styles.feed}
          ListEmptyComponent={
            <EmptyState
              styles={styles}
              icon="chatbubbles-outline"
              text="Be the first to post in this channel."
            />
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.primary} />
          }
        />
      )}

      <ComposerModal
        visible={composerOpen}
        action={composer}
        value={composerText}
        posting={posting}
        theme={theme}
        styles={styles}
        insets={insets}
        onChange={setComposerText}
        onClose={() => setComposerOpen(false)}
        onSubmit={submitPost}
        onPickAction={(a) => setComposer(a)}
      />

      <UpgradeSheet
        visible={upgradeOpen}
        theme={theme}
        styles={styles}
        insets={insets}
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
  onMenu,
}: {
  post: CommunityPost;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  onReact: (post: CommunityPost, kind: ReactionKind) => void;
  onMenu: (post: CommunityPost) => void;
}) {
  const label = roleLabel(post.author.role);
  const w = post.workout_summary;
  return (
    <View style={[styles.card, post.pinned && styles.cardPinned]}>
      {post.pinned ? (
        <View style={styles.pinnedRow}>
          <Ionicons name="megaphone-outline" size={12} color={theme.colors.primary} />
          <Text style={styles.pinnedText}>Pinned</Text>
        </View>
      ) : null}
      <View style={styles.cardHead}>
        <Avatar author={post.author} styles={styles} />
        <View style={styles.cardHeadText}>
          <View style={styles.nameRow}>
            <Text style={styles.authorName} numberOfLines={1}>
              {post.author.name}
            </Text>
            {post.author.verified ? (
              <Ionicons name="checkmark-circle" size={15} color={theme.colors.coachAccent} />
            ) : null}
            {label ? (
              <View style={styles.roleChip}>
                <Text style={styles.roleChipText}>{label}</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.metaLine} numberOfLines={1}>
            {post.author.handle ? `@${post.author.handle} · ` : ""}
            {timeAgo(post.created_at)}
          </Text>
        </View>
        <Pressable hitSlop={10} onPress={() => onMenu(post)} style={styles.menuBtn}>
          <Ionicons name="ellipsis-horizontal" size={18} color={theme.colors.textMuted} />
        </Pressable>
      </View>

      {post.status === "answered" ? (
        <View style={styles.answeredBadge}>
          <Ionicons name="checkmark-done" size={12} color={theme.colors.success} />
          <Text style={styles.answeredText}>Answered by a coach</Text>
        </View>
      ) : null}

      {post.body ? <Text style={styles.body}>{post.body}</Text> : null}

      {w ? (
        <View style={styles.workoutCard}>
          <View style={styles.workoutHead}>
            <Ionicons name="barbell" size={14} color={theme.colors.primary} />
            <Text style={styles.workoutTitle}>{w.title ?? "Workout"}</Text>
          </View>
          <View style={styles.workoutStats}>
            {w.duration_min != null ? (
              <WorkoutStat label="Duration" value={`${w.duration_min}m`} styles={styles} />
            ) : null}
            {w.volume != null ? (
              <WorkoutStat label="Volume" value={`${w.volume.toLocaleString()} lb`} styles={styles} />
            ) : null}
            {w.streak != null ? (
              <WorkoutStat label="Streak" value={`🔥 ${w.streak}`} styles={styles} />
            ) : null}
            {w.pr ? <WorkoutStat label="PR" value={w.pr} styles={styles} /> : null}
          </View>
        </View>
      ) : null}

      <View style={styles.reactionRow}>
        {PRIMARY_REACTIONS.map((kind) => {
          const count = post.reaction_counts[kind] || 0;
          const mine = post.my_reactions.includes(kind);
          return (
            <Pressable
              key={kind}
              onPress={() => onReact(post, kind)}
              style={[styles.reaction, mine && styles.reactionActive]}
            >
              <Text style={styles.reactionEmoji}>{REACTION_EMOJI[kind]}</Text>
              {count > 0 ? (
                <Text style={[styles.reactionCount, mine && styles.reactionCountActive]}>
                  {compactCount(count)}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
        <View style={styles.commentPill}>
          <Ionicons name="chatbubble-outline" size={14} color={theme.colors.textMuted} />
          <Text style={styles.commentCount}>{post.comment_count}</Text>
        </View>
      </View>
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

// ─── Event card ──────────────────────────────────────────────────────────────

function EventCard({
  event,
  styles,
  theme,
  onUpgrade,
}: {
  event: CommunityEvent;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  onUpgrade: () => void;
}) {
  const [reminded, setReminded] = useState(false);
  const when = event.starts_at
    ? new Date(event.starts_at).toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "TBA";
  const isLive = event.status === "live";
  return (
    <View style={styles.eventCard}>
      <View style={styles.eventTopRow}>
        <View style={[styles.eventBadge, event.access === "paid" && styles.eventBadgePaid]}>
          <Text style={[styles.eventBadgeText, event.access === "paid" && styles.eventBadgeTextPaid]}>
            {event.access === "paid" ? "Paid" : "Free"}
          </Text>
        </View>
        {isLive ? (
          <View style={styles.liveDot}>
            <View style={styles.liveDotInner} />
            <Text style={styles.liveText}>LIVE</Text>
          </View>
        ) : (
          <Text style={styles.eventWhen}>{when}</Text>
        )}
      </View>
      <Text style={styles.eventTitle}>{event.title}</Text>
      {event.host_names ? (
        <Text style={styles.eventHost}>Hosted by {event.host_names}</Text>
      ) : null}
      {event.description ? <Text style={styles.eventDesc}>{event.description}</Text> : null}
      <View style={styles.eventActions}>
        <Pressable
          onPress={() => setReminded((r) => !r)}
          style={[styles.eventBtn, reminded && styles.eventBtnActive]}
        >
          <Ionicons
            name={reminded ? "notifications" : "notifications-outline"}
            size={16}
            color={reminded ? "#FFFFFF" : theme.colors.textPrimary}
          />
          <Text style={[styles.eventBtnText, reminded && styles.eventBtnTextActive]}>
            {reminded ? "Reminder set" : "Remind me"}
          </Text>
        </Pressable>
        {isLive ? (
          <Pressable style={[styles.eventBtn, styles.eventBtnPrimary]}>
            <Text style={styles.eventBtnPrimaryText}>Join now</Text>
          </Pressable>
        ) : null}
      </View>
      <Pressable style={styles.eventUpsell} onPress={onUpgrade}>
        <Text style={styles.eventUpsellText}>
          Join the coaching community to submit questions for this call
        </Text>
        <Ionicons name="arrow-forward" size={14} color={theme.colors.primary} />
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
    "Post workouts, PRs, progress, and questions.",
    "Be supportive — everyone starts somewhere.",
    "Keep it about training, nutrition, and consistency.",
    "Community posts are not medical advice.",
  ];
  return (
    <View style={styles.guideCard}>
      <Text style={styles.guideTitle}>Welcome to the community 👋</Text>
      <Text style={styles.guideBody}>
        A free space for every FitFo member to talk training, share wins, and stay
        consistent together.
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

// ─── Contextual upgrade nudge (in feed) ──────────────────────────────────────

function UpgradeNudge({
  copy,
  styles,
  theme,
  onPress,
}: {
  copy: string;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.nudge} onPress={onPress}>
      <View style={styles.nudgeIcon}>
        <Ionicons name="sparkles" size={18} color="#FFFFFF" />
      </View>
      <View style={styles.nudgeText}>
        <Text style={styles.nudgeTitle}>{copy}</Text>
        <Text style={styles.nudgeSub}>Join the coaching community →</Text>
      </View>
    </Pressable>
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

// ─── Composer modal ──────────────────────────────────────────────────────────

function ComposerModal({
  visible,
  action,
  value,
  posting,
  theme,
  styles,
  insets,
  onChange,
  onClose,
  onSubmit,
  onPickAction,
}: {
  visible: boolean;
  action: QuickAction;
  value: string;
  posting: boolean;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  insets: { top: number; bottom: number };
  onChange: (v: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  onPickAction: (a: QuickAction) => void;
}) {
  const channelName =
    COMMUNITY_CHANNELS.find((c) => c.key === action.channel)?.name ?? "General";
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.sheetBackdrop}
      >
        <Pressable style={styles.sheetDismiss} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHead}>
            <Pressable hitSlop={8} onPress={onClose}>
              <Text style={styles.sheetCancel}>Cancel</Text>
            </Pressable>
            <Text style={styles.sheetTitle}>New post</Text>
            <Pressable
              hitSlop={8}
              onPress={onSubmit}
              disabled={!value.trim() || posting}
              style={[styles.sheetPost, (!value.trim() || posting) && styles.sheetPostDisabled]}
            >
              {posting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.sheetPostText}>Post</Text>
              )}
            </Pressable>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.sheetKinds}
          >
            {QUICK_ACTIONS.map((a) => {
              const active = a.label === action.label;
              return (
                <Pressable
                  key={a.label}
                  onPress={() => onPickAction(a)}
                  style={[styles.kindChip, active && styles.kindChipActive]}
                >
                  <Ionicons
                    name={a.icon}
                    size={14}
                    color={active ? "#FFFFFF" : theme.colors.textSecondary}
                  />
                  <Text style={[styles.kindChipText, active && styles.kindChipTextActive]}>
                    {a.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.postingToRow}>
            <Ionicons name="git-branch-outline" size={13} color={theme.colors.textMuted} />
            <Text style={styles.postingTo}>Posting to {channelName}</Text>
          </View>

          <TextInput
            style={styles.composerInput}
            placeholder={action.placeholder}
            placeholderTextColor={theme.colors.textMuted}
            value={value}
            onChangeText={onChange}
            multiline
            autoFocus
            maxLength={1000}
          />

          {action.channel === "questions" ? (
            <Text style={styles.composerHint}>
              Tip: creators and coaches often answer here. Want a direct answer? Coaching
              members get priority.
            </Text>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Upgrade sheet ───────────────────────────────────────────────────────────

function UpgradeSheet({
  visible,
  theme,
  styles,
  insets,
  onClose,
  onCheckout,
}: {
  visible: boolean;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  insets: { top: number; bottom: number };
  onClose: () => void;
  onCheckout: () => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={styles.sheetDismiss} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.upgradeHero}>
            <Ionicons name="sparkles" size={22} color={theme.colors.primary} />
            <Text style={styles.upgradeTitle}>Get Jacob & Nuno in your corner</Text>
            <Text style={styles.upgradeSub}>
              The community is free. Coaching makes it personal.
            </Text>
          </View>
          <View style={styles.upgradeList}>
            {PAID_BENEFITS.map((b) => (
              <View key={b.text} style={styles.upgradeItem}>
                <View style={styles.upgradeItemIcon}>
                  <Ionicons name={b.icon} size={16} color={theme.colors.primary} />
                </View>
                <Text style={styles.upgradeItemText}>{b.text}</Text>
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
      paddingHorizontal: 12,
      paddingBottom: 10,
      paddingTop: 6,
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
      fontSize: 19,
    },
    headerSub: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
      marginTop: 1,
    },
    // Tabs
    tabsWrap: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    tabs: { paddingHorizontal: 12, paddingBottom: 10, gap: 8 },
    tab: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 13,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    tabActive: { backgroundColor: theme.colors.primary },
    tabText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    tabTextActive: { color: "#FFFFFF" },
    // Composer bar
    composerBar: {
      paddingTop: 10,
      paddingBottom: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    composerPrompt: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginHorizontal: 14,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: theme.radii.large,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    composerPromptText: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
    },
    quickRow: { paddingHorizontal: 14, paddingTop: 8, gap: 8 },
    quickChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    quickChipText: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
    },
    // Feed
    loading: { flex: 1, alignItems: "center", justifyContent: "center" },
    feed: { padding: 14, gap: 12, paddingBottom: 40 },
    card: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.large,
      padding: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    cardPinned: {
      borderColor: theme.mode === "dark" ? "rgba(255,111,34,0.4)" : "rgba(71,88,240,0.28)",
    },
    pinnedRow: { flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 8 },
    pinnedText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    cardHead: { flexDirection: "row", alignItems: "center", gap: 10 },
    avatar: { width: 40, height: 40, borderRadius: 20 },
    avatarFallback: {
      backgroundColor: theme.colors.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarInitial: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    cardHeadText: { flex: 1 },
    nameRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    authorName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14.5,
      flexShrink: 1,
    },
    roleChip: {
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 5,
      backgroundColor: theme.colors.coachAccentSoft,
    },
    roleChipText: {
      color: theme.colors.coachAccent,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.2,
    },
    metaLine: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      marginTop: 1,
    },
    menuBtn: { padding: 4 },
    answeredBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
      marginTop: 10,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      backgroundColor: theme.colors.successSoft,
    },
    answeredText: {
      color: theme.colors.success,
      fontFamily: F.bold,
      fontSize: 11,
    },
    body: {
      color: theme.colors.textPrimary,
      fontFamily: F.regular,
      fontSize: 14.5,
      lineHeight: 21,
      marginTop: 10,
    },
    // Workout attach card
    workoutCard: {
      marginTop: 12,
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 12,
    },
    workoutHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 10 },
    workoutTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13.5,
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
    // Reactions
    reactionRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14 },
    reaction: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
    },
    reactionActive: {
      backgroundColor: theme.mode === "dark" ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.10)",
      borderColor: theme.colors.primary,
    },
    reactionEmoji: { fontSize: 15 },
    reactionCount: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 12.5,
      fontVariant: ["tabular-nums"],
    },
    reactionCountActive: { color: theme.colors.primary },
    commentPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 6,
      marginLeft: "auto",
    },
    commentCount: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 12.5,
      fontVariant: ["tabular-nums"],
    },
    // Event card
    eventCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.large,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    eventTopRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 10,
    },
    eventBadge: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 6,
      backgroundColor: theme.colors.successSoft,
    },
    eventBadgePaid: { backgroundColor: theme.colors.coachAccentSoft },
    eventBadgeText: {
      color: theme.colors.success,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.3,
    },
    eventBadgeTextPaid: { color: theme.colors.coachAccent },
    eventWhen: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
    },
    liveDot: { flexDirection: "row", alignItems: "center", gap: 5 },
    liveDotInner: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: theme.colors.error,
    },
    liveText: { color: theme.colors.error, fontFamily: F.bold, fontSize: 11, letterSpacing: 0.5 },
    eventTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 17,
      lineHeight: 22,
    },
    eventHost: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 13,
      marginTop: 4,
    },
    eventDesc: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13.5,
      lineHeight: 20,
      marginTop: 8,
    },
    eventActions: { flexDirection: "row", gap: 10, marginTop: 14 },
    eventBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    eventBtnActive: { backgroundColor: theme.colors.primary },
    eventBtnText: { color: theme.colors.textPrimary, fontFamily: F.bold, fontSize: 13 },
    eventBtnTextActive: { color: "#FFFFFF" },
    eventBtnPrimary: { backgroundColor: theme.colors.success },
    eventBtnPrimaryText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 13 },
    eventUpsell: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      marginTop: 14,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    eventUpsellText: {
      flex: 1,
      color: theme.colors.primary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
      lineHeight: 17,
    },
    // Getting started
    guideCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radii.large,
      padding: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      marginBottom: 2,
      ...theme.shadows.softCard,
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
    // Upgrade nudge (feed)
    nudge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 14,
      borderRadius: theme.radii.large,
      backgroundColor: theme.mode === "dark" ? "rgba(255,111,34,0.10)" : "rgba(71,88,240,0.07)",
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? "rgba(255,111,34,0.30)" : "rgba(71,88,240,0.22)",
    },
    nudgeIcon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    nudgeText: { flex: 1 },
    nudgeTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      lineHeight: 19,
    },
    nudgeSub: {
      color: theme.colors.primary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
      marginTop: 3,
    },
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
