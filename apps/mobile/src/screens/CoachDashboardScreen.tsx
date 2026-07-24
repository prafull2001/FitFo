import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { F } from "../lib/fonts";
import { useTabBarScrollPadding, useCoachTabBarFooterInset } from "../lib/tabBarLayout";
import { applyWelcomeSentToClients } from "../lib/coachWelcome";
import { getTheme, type ThemeMode } from "../theme";
import {
  CoachApiError,
  getCohort,
  getCurrentLive,
  listPlanReviews,
  markCoachNotificationsRead,
  sendAutoWelcome,
  type CoachLiveCurrent,
  type CoachNotification,
  type CoachSession,
  type CohortClient,
  type CohortOverview,
  type PlanReviewCard,
} from "../lib/coachApi";
import { syncLaunchCalendarReminders } from "../lib/notifications";
import { LaunchChecklistCard } from "./coach/LaunchChecklistCard";

interface CoachDashboardScreenProps {
  session: CoachSession;
  onOpenClient?: (client: CohortClient) => void;
  onOpenClientById?: (clientId: string, tab?: "intake" | "about" | "program" | "logs" | "checkins") => void;
  onOpenPlanReview?: (clientId: string) => void;
  onOpenClientChat?: (client: CohortClient) => void;
  onGoLive?: () => void;
  onOpenInbox?: () => void;
  onOpenPrograms?: () => void;
  themeMode?: ThemeMode;
}

const CLIENTS_PAGE_SIZE = 10;
const UNREAD_PREVIEW_COUNT = 3;
const REVIEW_PREVIEW_COUNT = 3;
// Home stays mounted while the coach uses other tabs — re-poll so the live
// card and approval badge don't go stale between pull-to-refreshes.
const STATUS_POLL_MS = 60_000;

/**
 * Coach home — the three things a coach actually does, one glance each:
 * go live, reply to unread messages, approve generated programs. Everything
 * else lives in its own tab; this screen just launches into them.
 */
function handleCoachNotificationPress(
  notification: CoachNotification,
  handlers: {
    onOpenClientById?: CoachDashboardScreenProps["onOpenClientById"];
    onOpenPlanReview?: CoachDashboardScreenProps["onOpenPlanReview"];
  },
): void {
  const clientId = notification.client_id?.trim();
  if (!clientId) {
    return;
  }

  if (notification.kind === "weekly_checkin") {
    handlers.onOpenClientById?.(clientId, "checkins");
    return;
  }
  if (notification.kind === "workout_completed") {
    handlers.onOpenClientById?.(clientId, "logs");
    return;
  }
  if (notification.kind === "plan_needs_review") {
    handlers.onOpenPlanReview?.(clientId);
    return;
  }
  if (notification.kind === "new_client") {
    handlers.onOpenClientById?.(clientId, "intake");
  }
}

export function CoachDashboardScreen({
  session,
  onOpenClient,
  onOpenClientById,
  onOpenPlanReview,
  onOpenClientChat,
  onGoLive,
  onOpenInbox,
  onOpenPrograms,
  themeMode = "dark",
}: CoachDashboardScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const coachTabBarPad = useCoachTabBarFooterInset();
  const scrollBottomPad = Math.max(tabBarScrollPad, coachTabBarPad);

  const [overview, setOverview] = useState<CohortOverview | null>(null);
  const [reviews, setReviews] = useState<PlanReviewCard[]>([]);
  const [live, setLive] = useState<CoachLiveCurrent | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMoreClients, setLoadingMoreClients] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [clientsOpen, setClientsOpen] = useState(false);
  const hasLoadedOnce = useRef(false);

  // Live status + pending reviews are best-effort: the dashboard still works
  // (cards show their empty states) if either endpoint fails.
  const loadStatus = useCallback(async () => {
    const [liveResult, reviewsResult] = await Promise.allSettled([
      getCurrentLive(session.token),
      listPlanReviews(session.token),
    ]);
    if (liveResult.status === "fulfilled") {
      setLive(liveResult.value);
    }
    if (reviewsResult.status === "fulfilled") {
      setReviews(reviewsResult.value.reviews);
    }
  }, [session.token]);

  // Message unread counts live on the cohort payload, which otherwise only
  // reloads on mount / pull-to-refresh — so the badge went stale until relaunch.
  // Silently refresh page 0 and patch the counts without a spinner or resetting
  // the already-loaded pages.
  const refreshUnread = useCallback(async () => {
    try {
      const data = await getCohort(session.token, {
        limit: CLIENTS_PAGE_SIZE,
        offset: 0,
      });
      setOverview((prev) => {
        if (!prev) return data;
        const unreadById = new Map(
          data.clients.map((c) => [c.id, c.unread_message_count]),
        );
        return {
          ...prev,
          stats: data.stats ?? prev.stats,
          notifications_unread: data.notifications_unread ?? prev.notifications_unread,
          clients: prev.clients.map((c) =>
            unreadById.has(c.id)
              ? { ...c, unread_message_count: unreadById.get(c.id) ?? c.unread_message_count }
              : c,
          ),
        };
      });
    } catch {
      /* keep the current counts on a transient failure */
    }
  }, [session.token]);

  const load = useCallback(
    async (mode: "initial" | "refresh") => {
      if (mode === "refresh") {
        setRefreshing(true);
      } else if (!hasLoadedOnce.current) {
        setLoading(true);
      }
      setError(null);
      void loadStatus();
      try {
        const data = await getCohort(session.token, {
          limit: CLIENTS_PAGE_SIZE,
          offset: 0,
        });
        setOverview(data);
        void sendAutoWelcome(session.token)
          .then((welcomeResult) => {
            if (welcomeResult.sent <= 0) return;
            setOverview((prev) =>
              prev
                ? {
                    ...prev,
                    clients: applyWelcomeSentToClients(prev.clients, welcomeResult.client_ids),
                  }
                : prev,
            );
          })
          .catch(() => undefined);
      } catch (err) {
        setError(
          err instanceof CoachApiError ? err.message : "Couldn't load your dashboard.",
        );
      } finally {
        hasLoadedOnce.current = true;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session.token, loadStatus],
  );

  const loadMoreClients = useCallback(async () => {
    if (loadingMoreClients || !overview?.clients_pagination?.has_more) return;
    setLoadingMoreClients(true);
    try {
      const nextOffset = overview.clients.length;
      const page = await getCohort(session.token, {
        limit: CLIENTS_PAGE_SIZE,
        offset: nextOffset,
      });
      setOverview((prev) => {
        if (!prev) return page;
        const seen = new Set(prev.clients.map((c) => c.id));
        const merged = [...prev.clients];
        for (const client of page.clients) {
          if (!seen.has(client.id)) merged.push(client);
        }
        return {
          ...prev,
          clients: merged,
          clients_pagination: page.clients_pagination ?? prev.clients_pagination,
        };
      });
    } catch {
      /* keep current list */
    } finally {
      setLoadingMoreClients(false);
    }
  }, [loadingMoreClients, overview, session.token]);

  useEffect(() => {
    void load("initial");
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => {
      void loadStatus();
      void refreshUnread();
    }, STATUS_POLL_MS);
    return () => clearInterval(id);
  }, [loadStatus, refreshUnread]);

  useEffect(() => {
    const calendar = overview?.launch_calendar;
    if (!calendar) {
      void syncLaunchCalendarReminders({ active: false });
      return;
    }
    void syncLaunchCalendarReminders({
      active: !calendar.all_done,
      nextTitle: calendar.next_due?.title ?? null,
      remaining: Math.max(0, calendar.total_count - calendar.completed_count),
    });
  }, [overview?.launch_calendar]);

  const clients = overview?.clients ?? [];
  const totalClients = overview?.clients_pagination?.total ?? clients.length;
  const hasMoreClients = overview?.clients_pagination?.has_more ?? false;

  const unreadClients = useMemo(
    () =>
      clients
        .filter((client) => client.unread_message_count > 0)
        .sort((a, b) => b.unread_message_count - a.unread_message_count),
    [clients],
  );
  const unreadTotal =
    overview?.stats?.unread_messages ??
    unreadClients.reduce((sum, client) => sum + client.unread_message_count, 0);
  const isLive = Boolean(live?.id && live.status === "live");

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
      const distanceFromBottom =
        contentSize.height - layoutMeasurement.height - contentOffset.y;

      if (clientsOpen && hasMoreClients && distanceFromBottom < 360) {
        void loadMoreClients();
      }
    },
    [clientsOpen, hasMoreClients, loadMoreClients],
  );

  return (
    <View style={[styles.container, { paddingTop: 8 }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Overview</Text>
        <View style={styles.headerActions}>
          <Pressable
            hitSlop={8}
            onPress={() => {
              setNotificationsOpen((open) => {
                const next = !open;
                if (next && (overview?.notifications_unread ?? 0) > 0) {
                  void markCoachNotificationsRead(session.token).then(() => {
                    setOverview((prev) =>
                      prev
                        ? {
                            ...prev,
                            notifications_unread: 0,
                            notifications: prev.notifications?.map((n) => ({
                              ...n,
                              read_at: n.read_at ?? new Date().toISOString(),
                            })),
                          }
                        : prev,
                    );
                  });
                }
                return next;
              });
            }}
            style={styles.iconBtn}
          >
            <Ionicons color={theme.colors.textMuted} name="notifications-outline" size={19} />
            {(overview?.notifications_unread ?? 0) > 0 ? <View style={styles.notifDot} /> : null}
          </Pressable>
        </View>
      </View>

      {notificationsOpen ? (
        <View style={styles.notifPanel}>
          <Text style={styles.notifTitle}>Notifications</Text>
          {(overview?.notifications?.length ?? 0) === 0 ? (
            <Text style={styles.notifEmpty}>Nothing yet. Client check-ins show up here.</Text>
          ) : (
            <ScrollView
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              style={styles.notifScroll}
            >
              {overview?.notifications?.map((notification) => (
                <CoachNotificationRow
                  key={notification.id}
                  notification={notification}
                  onPress={() => {
                    setNotificationsOpen(false);
                    handleCoachNotificationPress(notification, {
                      onOpenClientById,
                      onOpenPlanReview,
                    });
                  }}
                  theme={theme}
                />
              ))}
            </ScrollView>
          )}
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: scrollBottomPad }]}
        refreshControl={
          <RefreshControl
            onRefresh={() => void load("refresh")}
            refreshing={refreshing}
            tintColor={theme.colors.textMuted}
          />
        }
        onScroll={handleScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : error ? (
          <View style={styles.centered}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void load("initial")} style={styles.retry}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {overview?.launch_calendar ? (
              <LaunchChecklistCard
                calendar={overview.launch_calendar}
                token={session.token}
                themeMode={themeMode}
                onChange={(next) =>
                  setOverview((prev) => (prev ? { ...prev, launch_calendar: next } : prev))
                }
              />
            ) : null}

            <Pressable
              onPress={onGoLive}
              style={({ pressed }) => [styles.heroCard, pressed ? styles.pressed : null]}
            >
              <View style={styles.heroIcon}>
                <Ionicons color={theme.colors.background} name="videocam" size={22} />
              </View>
              <View style={styles.heroCopy}>
                <Text style={styles.heroTitle}>{isLive ? "You're live" : "Go live"}</Text>
                <Text translate={!isLive} style={styles.heroSub}>
                  {isLive
                    ? `${live?.audience_count ?? 0} watching · Tap to return`
                    : "Start a live session for your clients"}
                </Text>
              </View>
              <Ionicons color={theme.colors.background} name="chevron-forward" size={20} />
            </Pressable>

            <View style={styles.card}>
              <Pressable
                onPress={onOpenInbox}
                style={({ pressed }) => [styles.cardHeader, pressed ? styles.pressed : null]}
              >
                <View style={styles.cardHeaderLeft}>
                  <Text style={styles.cardTitle}>Messages</Text>
                  {unreadTotal > 0 ? (
                    <View style={styles.countBadge}>
                      <Text translate={false} style={styles.countBadgeText}>
                        {unreadTotal}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={17} />
              </Pressable>
              {unreadClients.length === 0 ? (
                <Text style={styles.cardEmpty}>You're all caught up.</Text>
              ) : (
                unreadClients.slice(0, UNREAD_PREVIEW_COUNT).map((client) => {
                  const name = client.preferred_name || client.name || "Client";
                  return (
                    <Pressable
                      key={client.id}
                      onPress={onOpenClientChat ? () => onOpenClientChat(client) : undefined}
                      style={({ pressed }) => [styles.cardRow, pressed ? styles.pressed : null]}
                    >
                      <View style={styles.avatar}>
                        <Text translate={false} style={styles.avatarText}>
                          {name.trim().charAt(0).toUpperCase() || "?"}
                        </Text>
                      </View>
                      <View style={styles.rowBody}>
                        <Text numberOfLines={1} translate={false} style={styles.rowName}>
                          {name}
                        </Text>
                        {client.pending_message_preview ? (
                          <Text numberOfLines={1} translate={false} style={styles.rowSub}>
                            {client.pending_message_preview}
                          </Text>
                        ) : null}
                      </View>
                      <View style={styles.countBadge}>
                        <Text translate={false} style={styles.countBadgeText}>
                          {client.unread_message_count}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })
              )}
            </View>

            <View style={styles.card}>
              <Pressable
                onPress={onOpenPrograms}
                style={({ pressed }) => [styles.cardHeader, pressed ? styles.pressed : null]}
              >
                <View style={styles.cardHeaderLeft}>
                  <Text style={styles.cardTitle}>Approve programs</Text>
                  {reviews.length > 0 ? (
                    <View style={styles.countBadge}>
                      <Text translate={false} style={styles.countBadgeText}>
                        {reviews.length}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={17} />
              </Pressable>
              {reviews.length === 0 ? (
                <Text style={styles.cardEmpty}>Nothing waiting for approval.</Text>
              ) : (
                <>
                  {reviews.slice(0, REVIEW_PREVIEW_COUNT).map((review) => (
                    <Pressable
                      key={review.job_id}
                      onPress={
                        onOpenPlanReview ? () => onOpenPlanReview(review.client_id) : undefined
                      }
                      style={({ pressed }) => [styles.cardRow, pressed ? styles.pressed : null]}
                    >
                      <View style={styles.rowBody}>
                        <Text numberOfLines={1} translate={false} style={styles.rowName}>
                          {review.client_name}
                        </Text>
                        <Text numberOfLines={1} translate={false} style={styles.rowSub}>
                          {review.program_name} · {review.weeks} wk
                        </Text>
                      </View>
                      <View style={styles.reviewPill}>
                        <Text style={styles.reviewPillText}>Review</Text>
                      </View>
                    </Pressable>
                  ))}
                  {reviews.length > REVIEW_PREVIEW_COUNT ? (
                    <Pressable
                      onPress={onOpenPrograms}
                      style={({ pressed }) => [styles.cardRow, pressed ? styles.pressed : null]}
                    >
                      <Text translate={false} style={styles.viewAllText}>
                        View all {reviews.length}
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>

            <View style={styles.card}>
              <Pressable
                onPress={() => setClientsOpen((open) => !open)}
                style={({ pressed }) => [styles.cardHeader, pressed ? styles.pressed : null]}
              >
                <View style={styles.cardHeaderLeft}>
                  <Text style={styles.cardTitle}>Clients</Text>
                  <View style={styles.countPill}>
                    <Text translate={false} style={styles.countPillText}>
                      {totalClients}
                    </Text>
                  </View>
                </View>
                <Ionicons
                  color={theme.colors.textMuted}
                  name={clientsOpen ? "chevron-up" : "chevron-down"}
                  size={17}
                />
              </Pressable>
              {!clientsOpen ? null : clients.length === 0 ? (
                <Text style={styles.cardEmpty}>No clients yet.</Text>
              ) : (
                <>
                  {clients.map((client) => {
                    const name = client.preferred_name || client.name || "Client";
                    return (
                      <Pressable
                        key={client.id}
                        onPress={onOpenClient ? () => onOpenClient(client) : undefined}
                        style={({ pressed }) => [styles.cardRow, pressed ? styles.pressed : null]}
                      >
                        <View style={styles.avatar}>
                          <Text translate={false} style={styles.avatarText}>
                            {name.trim().charAt(0).toUpperCase() || "?"}
                          </Text>
                        </View>
                        <Text numberOfLines={1} translate={false} style={styles.clientName}>
                          {name}
                        </Text>
                        {client.unread_message_count > 0 ? (
                          <View style={styles.countBadge}>
                            <Text translate={false} style={styles.countBadgeText}>
                              {client.unread_message_count}
                            </Text>
                          </View>
                        ) : null}
                        <Ionicons
                          color={theme.colors.textMuted}
                          name="chevron-forward"
                          size={17}
                        />
                      </Pressable>
                    );
                  })}
                  {hasMoreClients && loadingMoreClients ? (
                    <View style={styles.loadMoreFooter}>
                      <ActivityIndicator color={theme.colors.textMuted} size="small" />
                    </View>
                  ) : null}
                </>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function CoachNotificationRow({
  notification,
  onPress,
  theme,
}: {
  notification: CoachNotification;
  onPress: () => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.notifRow, pressed ? styles.notifRowPressed : null]}
    >
      <View style={[styles.notifUnread, notification.read_at ? styles.notifRead : null]} />
      <View style={styles.notifBody}>
        <Text style={styles.notifRowTitle}>{notification.title}</Text>
        {notification.body ? (
          <Text numberOfLines={2} style={styles.notifRowSub}>
            {notification.body}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  return StyleSheet.create({
    container: {
      backgroundColor: colors.background,
      flex: 1,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 4,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 24,
    },
    headerActions: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    iconBtn: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderRadius: 18,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    notifDot: {
      backgroundColor: colors.primary,
      borderRadius: 4,
      height: 8,
      position: "absolute",
      right: 2,
      top: 2,
      width: 8,
    },
    notifPanel: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      marginHorizontal: 20,
      marginTop: 10,
      overflow: "hidden",
    },
    notifTitle: {
      borderBottomColor: colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    notifScroll: {
      maxHeight: 320,
    },
    notifEmpty: {
      color: colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      paddingHorizontal: 14,
      paddingVertical: 20,
      textAlign: "center",
    },
    notifRow: {
      alignItems: "flex-start",
      borderBottomColor: colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    notifRowPressed: {
      backgroundColor: colors.surfaceMuted,
    },
    notifUnread: {
      backgroundColor: colors.primary,
      borderRadius: 4,
      height: 8,
      marginTop: 6,
      width: 8,
    },
    notifRead: {
      backgroundColor: "transparent",
    },
    notifBody: {
      flex: 1,
      gap: 2,
    },
    notifRowTitle: {
      color: colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 14,
    },
    notifRowSub: {
      color: colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13,
    },
    scroll: {
      flexGrow: 1,
      gap: 14,
      paddingHorizontal: 20,
      paddingTop: 16,
    },
    centered: {
      alignItems: "center",
      gap: 12,
      paddingTop: 40,
    },
    pressed: {
      opacity: 0.85,
    },
    heroCard: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 18,
      flexDirection: "row",
      gap: 14,
      padding: 18,
      ...theme.shadows.primary,
    },
    heroIcon: {
      alignItems: "center",
      backgroundColor: `${colors.background}2E`,
      borderRadius: 22,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    heroCopy: {
      flex: 1,
      gap: 2,
    },
    heroTitle: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 17,
    },
    heroSub: {
      color: colors.background,
      fontFamily: F.medium,
      fontSize: 13,
      opacity: 0.75,
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 18,
      borderWidth: 1,
      overflow: "hidden",
    },
    cardHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    cardHeaderLeft: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    cardTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    cardEmpty: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
      paddingBottom: 14,
      paddingHorizontal: 16,
    },
    cardRow: {
      alignItems: "center",
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 11,
    },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 17,
      height: 34,
      justifyContent: "center",
      width: 34,
    },
    avatarText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    rowBody: {
      flex: 1,
      gap: 1,
      minWidth: 0,
    },
    rowName: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    rowSub: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
    },
    countBadge: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 10,
      height: 20,
      justifyContent: "center",
      minWidth: 20,
      paddingHorizontal: 6,
    },
    countBadgeText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 11,
    },
    reviewPill: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    reviewPillText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 11,
    },
    viewAllText: {
      color: colors.primaryBright,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 13,
      textAlign: "center",
    },
    countPill: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 10,
      height: 20,
      justifyContent: "center",
      minWidth: 20,
      paddingHorizontal: 6,
    },
    countPillText: {
      color: colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 11,
    },
    clientName: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 14,
    },
    loadMoreFooter: {
      alignItems: "center",
      paddingVertical: 16,
    },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 14,
      textAlign: "center",
    },
    retry: {
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    retryText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13,
    },
  });
}
