import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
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
  onOpenClientById?: (clientId: string, tab?: "intake" | "about" | "program" | "logs" | "checkins") => void;
  onOpenPlanReview?: (clientId: string) => void;
  onOpenClientChat?: (client: CohortClient) => void;
  onGoLive?: () => void;
  onOpenInbox?: () => void;
  onOpenPrograms?: () => void;
  onOpenClients?: () => void;
  onOpenProfile?: () => void;
  themeMode?: ThemeMode;
}

const CLIENTS_PAGE_SIZE = 10;
const RESPOND_PREVIEW_COUNT = 5;
const PAGE_GAP = 16;
// More stays mounted while the coach uses other tabs — re-poll so the live
// card and approval badge don't go stale between pull-to-refreshes.
const STATUS_POLL_MS = 60_000;

/**
 * Coach More hub — shortcuts (live, clients, messages, programs) plus
 * the top clients waiting on a reply.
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
  onOpenClientById,
  onOpenPlanReview,
  onOpenClientChat,
  onGoLive,
  onOpenInbox,
  onOpenPrograms,
  onOpenClients,
  onOpenProfile,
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
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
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
  const previewClients = clients.slice(0, 3);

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

  return (
    <View style={[styles.container, { paddingTop: 8 }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Overview</Text>
        <View style={styles.headerActions}>
          <Pressable
            accessibilityLabel="Notifications"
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
          <Pressable
            accessibilityLabel="Profile"
            hitSlop={8}
            onPress={onOpenProfile}
            style={styles.iconBtn}
          >
            <Ionicons color={theme.colors.textMuted} name="person-outline" size={19} />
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

            <View style={styles.hubBlock}>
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
                      ? `${live?.audience_count ?? 0} watching`
                      : "Start a session"}
                  </Text>
                </View>
                <Ionicons color={theme.colors.background} name="chevron-forward" size={20} />
              </Pressable>

              <Pressable
                onPress={onOpenClients}
                style={({ pressed }) => [styles.clientsCta, pressed ? styles.pressed : null]}
              >
                <View style={styles.clientsCtaLeft}>
                  <View style={styles.clientsIcon}>
                    <Ionicons color={theme.colors.primary} name="people" size={20} />
                  </View>
                  <View style={styles.clientsCopy}>
                    <Text style={styles.clientsTitle}>Clients</Text>
                    <Text translate={false} style={styles.clientsSub}>
                      {totalClients === 0 ? "Add your first" : `${totalClients} on roster`}
                    </Text>
                  </View>
                </View>
                {previewClients.length > 0 ? (
                  <View style={styles.facepile}>
                    {previewClients.map((client, index) => {
                      const name = client.preferred_name || client.name || "?";
                      return (
                        <View
                          key={client.id}
                          style={[
                            styles.face,
                            index > 0 ? styles.faceOverlap : null,
                            { zIndex: previewClients.length - index },
                          ]}
                        >
                          <Text translate={false} style={styles.faceText}>
                            {name.trim().charAt(0).toUpperCase() || "?"}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
                <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
              </Pressable>

              <View style={styles.actionGrid}>
                <Pressable
                  onPress={onOpenInbox}
                  style={({ pressed }) => [
                    styles.actionTile,
                    styles.messagesTile,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <View style={styles.actionTileTop}>
                    <View style={styles.messagesIcon}>
                      <Ionicons color="#FFFFFF" name="chatbubble" size={16} />
                    </View>
                    {unreadTotal > 0 ? (
                      <View style={styles.countBadge}>
                        <Text translate={false} style={styles.countBadgeText}>
                          {unreadTotal}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.actionTileTitle}>Messages</Text>
                  <Text style={styles.actionTileSub}>
                    {unreadTotal > 0 ? "Needs reply" : "All clear"}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={onOpenPrograms}
                  style={({ pressed }) => [
                    styles.actionTile,
                    styles.programsTile,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <View style={styles.actionTileTop}>
                    <View style={styles.programsIcon}>
                      <Ionicons color={theme.colors.primary} name="document-text" size={16} />
                    </View>
                    {reviews.length > 0 ? (
                      <View style={styles.countBadge}>
                        <Text translate={false} style={styles.countBadgeText}>
                          {reviews.length}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.actionTileTitle}>Programs</Text>
                  <Text style={styles.actionTileSub}>
                    {reviews.length > 0 ? "Ready to review" : "All clear"}
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.respondBlock}>
              <View style={styles.sectionTitleRow}>
                <View style={styles.sectionIcon}>
                  <Ionicons color={theme.colors.primary} name="flash" size={14} />
                </View>
                <Text style={styles.sectionTitle}>Respond</Text>
                {unreadClients.length > 0 ? (
                  <View style={styles.countBadge}>
                    <Text translate={false} style={styles.countBadgeText}>
                      {unreadClients.length}
                    </Text>
                  </View>
                ) : null}
              </View>

              {unreadClients.length === 0 ? (
                <View style={styles.respondEmpty}>
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="checkmark-circle"
                    size={26}
                  />
                  <Text style={styles.respondEmptyText}>Caught up</Text>
                </View>
              ) : (
                <View style={styles.respondList}>
                  {unreadClients.slice(0, RESPOND_PREVIEW_COUNT).map((client) => {
                    const name = client.preferred_name || client.name || "Client";
                    const preview = client.pending_message_preview?.trim() || null;
                    return (
                      <Pressable
                        key={client.id}
                        onPress={
                          onOpenClientChat ? () => onOpenClientChat(client) : undefined
                        }
                        style={({ pressed }) => [
                          styles.respondRow,
                          pressed ? styles.pressed : null,
                        ]}
                      >
                        <View style={styles.respondAvatar}>
                          <Text translate={false} style={styles.respondAvatarText}>
                            {name.trim().charAt(0).toUpperCase() || "?"}
                          </Text>
                        </View>
                        <View style={styles.respondCopy}>
                          <Text numberOfLines={1} style={styles.respondName}>
                            {name}
                          </Text>
                          {preview ? (
                            <Text numberOfLines={1} style={styles.respondPreview}>
                              {preview}
                            </Text>
                          ) : (
                            <Text style={styles.respondPreview}>Needs a reply</Text>
                          )}
                        </View>
                        <View style={styles.countBadge}>
                          <Text translate={false} style={styles.countBadgeText}>
                            {client.unread_message_count}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                  {unreadClients.length > RESPOND_PREVIEW_COUNT ? (
                    <Pressable
                      onPress={onOpenInbox}
                      style={({ pressed }) => [
                        styles.respondMore,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      <Text style={styles.respondMoreText}>Inbox</Text>
                      <Ionicons
                        color={theme.colors.primary}
                        name="chevron-forward"
                        size={16}
                      />
                    </Pressable>
                  ) : null}
                </View>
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
      gap: 28,
      paddingHorizontal: 20,
      paddingTop: 18,
    },
    hubBlock: {
      gap: PAGE_GAP,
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
      borderRadius: 20,
      flexDirection: "row",
      gap: 14,
      minHeight: 76,
      paddingHorizontal: 16,
      paddingVertical: 16,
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
    clientsCta: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 20,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 10,
      minHeight: 76,
      paddingHorizontal: 14,
      paddingVertical: 16,
    },
    clientsCtaLeft: {
      alignItems: "center",
      flex: 1,
      flexDirection: "row",
      gap: 12,
      minWidth: 0,
    },
    clientsIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255, 111, 34, 0.14)",
      borderRadius: 14,
      height: 42,
      justifyContent: "center",
      width: 42,
    },
    clientsCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    clientsTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    clientsSub: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
    },
    facepile: {
      flexDirection: "row",
      marginRight: 2,
    },
    face: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.surface,
      borderRadius: 12,
      borderWidth: 2,
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    faceOverlap: {
      marginLeft: -8,
    },
    faceText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 11,
    },
    actionGrid: {
      flexDirection: "row",
      gap: PAGE_GAP,
    },
    actionTile: {
      borderRadius: 20,
      flex: 1,
      gap: 8,
      minHeight: 112,
      minWidth: 0,
      padding: 16,
    },
    messagesTile: {
      backgroundColor: colors.surface,
      borderColor: "rgba(255, 111, 34, 0.28)",
      borderWidth: 1,
    },
    programsTile: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderWidth: 1,
    },
    actionTileTop: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    messagesIcon: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 10,
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    programsIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255, 111, 34, 0.12)",
      borderRadius: 10,
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    actionTileTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    actionTileSub: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
    },
    respondBlock: {
      gap: PAGE_GAP,
    },
    sectionTitleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    sectionIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 9,
      height: 26,
      justifyContent: "center",
      width: 26,
    },
    sectionTitle: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 16,
    },
    respondEmpty: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 18,
      gap: 6,
      paddingVertical: 28,
    },
    respondEmptyText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
    },
    respondList: {
      gap: 10,
    },
    respondRow: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 12,
      minHeight: 64,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    respondAvatar: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.16)",
      borderRadius: 18,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    respondAvatarText: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    respondCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    respondName: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    respondPreview: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    respondMore: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
      justifyContent: "center",
      paddingVertical: 8,
    },
    respondMoreText: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 13,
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
