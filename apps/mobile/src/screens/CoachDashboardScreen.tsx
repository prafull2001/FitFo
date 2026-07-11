import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";

import { Text } from "../components/LocalizedText";
import { F } from "../lib/fonts";
import { useTabBarScrollPadding, useCoachTabBarFooterInset } from "../lib/tabBarLayout";
import {
  dedupeWelcomeClients,
  formatWelcomePendingLabel,
  isClientNeedingWelcome,
  applyWelcomeSentToClients,
} from "../lib/coachWelcome";
import {
  buildReengagementMessage,
  getInactiveClients,
  inactivityReasonLabel,
  INACTIVE_HEADLINE,
  INACTIVE_NOTE,
  type InactiveClientSnapshot,
} from "../lib/coachClientActivity";
import { getTheme, type ThemeMode } from "../theme";
import {
  CoachApiError,
  getCohort,
  markCoachNotificationsRead,
  sendAutoWelcome,
  type CoachNotification,
  type CohortClient,
  type CohortLead,
  type CohortOverview,
  type CoachSession,
  type LaunchCalendar,
} from "../lib/coachApi";
import { syncLaunchCalendarReminders } from "../lib/notifications";
import { AddClientModal } from "./coach/AddClientModal";
import { LaunchCalendarCard } from "./coach/LaunchCalendarCard";

interface CoachDashboardScreenProps {
  session: CoachSession;
  onSignOut: () => void;
  onOpenClient?: (client: CohortClient) => void;
  onOpenClientById?: (clientId: string, tab?: "intake" | "about" | "program" | "logs" | "checkins") => void;
  onOpenPlanReview?: (clientId: string) => void;
  onReengageClient?: (client: CohortClient, message: string) => void;
  themeMode?: ThemeMode;
}

function leadLabel(lead: CohortLead): string {
  const raw = lead.name?.trim() || lead.phone?.trim() || "Unknown";
  if (raw === "Unknown" || raw.startsWith("+")) return raw;
  return raw
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function leadStatusBadge(lead: CohortLead): {
  label: string;
  tone: "paid" | "help" | "active" | "muted";
} | null {
  if (lead.launch_paid_at) return { label: "Paid", tone: "paid" };
  if (lead.pipeline_status === "needs_help") return { label: "Needs help", tone: "help" };
  if (lead.texted_in_at) return { label: "In conversation", tone: "active" };
  if (lead.kind === "2on1_presale") return { label: "Presale", tone: "muted" };
  if (lead.status === "presale") return { label: "Presale", tone: "muted" };
  return null;
}

const LEADS_PAGE_SIZE = 10;
const CLIENTS_PAGE_SIZE = 10;

/**
 * Coach roster — clients plus community/presale signups from `/coaching/me-cohort`.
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
  onSignOut,
  onOpenClient,
  onOpenClientById,
  onOpenPlanReview,
  onReengageClient,
  themeMode = "dark",
}: CoachDashboardScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const coachTabBarPad = useCoachTabBarFooterInset();
  const scrollBottomPad = Math.max(tabBarScrollPad, coachTabBarPad);

  const [overview, setOverview] = useState<CohortOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMoreClients, setLoadingMoreClients] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [visibleLeadCount, setVisibleLeadCount] = useState(LEADS_PAGE_SIZE);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const hasLoadedOnce = useRef(false);

  const load = useCallback(
    async (mode: "initial" | "refresh") => {
      if (mode === "refresh") {
        setRefreshing(true);
      } else if (!hasLoadedOnce.current) {
        setLoading(true);
      }
      setError(null);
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
          err instanceof CoachApiError ? err.message : "Couldn't load your roster.",
        );
      } finally {
        hasLoadedOnce.current = true;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session.token],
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
  const welcomeClients = useMemo(() => dedupeWelcomeClients(clients), [clients]);
  const leads = overview?.leads ?? [];
  const launch = overview?.stats?.launch;
  const channels = overview?.community_channels ?? [];

  useEffect(() => {
    setVisibleLeadCount(LEADS_PAGE_SIZE);
  }, [leads]);

  const visibleLeads = useMemo(
    () => leads.slice(0, visibleLeadCount),
    [leads, visibleLeadCount],
  );
  const hasMoreLeads = visibleLeadCount < leads.length;

  const loadMoreLeads = useCallback(() => {
    setVisibleLeadCount((count) => Math.min(leads.length, count + LEADS_PAGE_SIZE));
  }, [leads.length]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
      const distanceFromBottom =
        contentSize.height - layoutMeasurement.height - contentOffset.y;

      if (hasMoreClients && distanceFromBottom < 360) {
        void loadMoreClients();
      }
    },
    [hasMoreClients, loadMoreClients],
  );

  const signupCount = useMemo(
    () => launch?.total ?? overview?.stats?.leads?.total ?? leads.length,
    [launch?.total, overview?.stats?.leads?.total, leads.length],
  );

  const needingWelcome = useMemo(
    () => welcomeClients.filter(isClientNeedingWelcome),
    [welcomeClients],
  );

  const inactiveSource = overview?.inactive_clients?.length
    ? overview.inactive_clients
    : clients;
  const inactiveClients = useMemo(() => getInactiveClients(inactiveSource), [inactiveSource]);
  const atRiskCount = overview?.stats?.at_risk ?? inactiveClients.length;

  const inactiveByClientId = useMemo(() => {
    const map = new Map<string, InactiveClientSnapshot>();
    for (const row of inactiveClients) map.set(row.client.id, row);
    return map;
  }, [inactiveClients]);

  return (
    <View style={[styles.container, { paddingTop: 8 }]}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>Overview</Text>
        </View>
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
            style={styles.signOut}
          >
            <Ionicons color={theme.colors.textMuted} name="notifications-outline" size={20} />
            {(overview?.notifications_unread ?? 0) > 0 ? <View style={styles.notifDot} /> : null}
          </Pressable>
          <Pressable onPress={() => setShowAdd(true)} hitSlop={8} style={styles.signOut}>
            <Ionicons color={theme.colors.primary} name="person-add-outline" size={20} />
          </Pressable>
          <Pressable onPress={onSignOut} hitSlop={8} style={styles.signOut}>
            <Ionicons color={theme.colors.textMuted} name="log-out-outline" size={20} />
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

      <AddClientModal
        token={session.token}
        visible={showAdd}
        onClose={() => setShowAdd(false)}
        onAdded={() => void load("refresh")}
        themeMode={themeMode}
      />

      {overview ? (
        <View style={styles.statsRow}>
          <StatCard label="Signups" value={signupCount} theme={theme} accent />
          <StatCard
            label="Paid"
            value={launch?.paid ?? clients.filter((c) => c.status === "active").length}
            theme={theme}
          />
          <StatCard label="Clients" value={overview.stats.active_clients} theme={theme} />
          <StatCard
            label="At risk"
            value={atRiskCount}
            theme={theme}
            warn={atRiskCount > 0}
          />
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
            {needingWelcome.length > 0 ? (
              <View style={styles.welcomeBanner}>
                <View style={styles.welcomeIcon}>
                  <Ionicons color={theme.colors.primary} name="chatbubble-outline" size={18} />
                </View>
                <View style={styles.welcomeCopy}>
                  <Text translate={false} style={styles.welcomeTitle}>
                    {formatWelcomePendingLabel(needingWelcome)}
                  </Text>
                  <Text style={styles.welcomeSub}>Automatic. Nothing for you to do.</Text>
                </View>
              </View>
            ) : null}

            {overview?.launch_calendar ? (
              <LaunchCalendarCard
                calendar={overview.launch_calendar}
                onChange={(next: LaunchCalendar) =>
                  setOverview((prev) => (prev ? { ...prev, launch_calendar: next } : prev))
                }
                themeMode={themeMode}
                token={session.token}
              />
            ) : null}

            {inactiveClients.length > 0 && onReengageClient ? (
              <InactiveClientsCard
                items={inactiveClients}
                onReengage={onReengageClient}
                theme={theme}
              />
            ) : null}

            {channels.length > 0 ? (
              <View style={styles.section}>
                <Text translate={false} style={styles.sectionLabel}>
                  COMMUNITY
                </Text>
                {channels.map((ch) => (
                  <View key={ch.id} style={styles.channelRow}>
                    <Ionicons color={theme.colors.primary} name="people-outline" size={18} />
                    <View style={styles.channelCopy}>
                      <Text style={styles.channelName}>{ch.name}</Text>
                      {ch.description ? (
                        <Text numberOfLines={1} style={styles.channelSub}>
                          {ch.description}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {clients.length > 0 ? (
              <View style={styles.section}>
                <Text translate={false} style={styles.sectionLabel}>
                  CLIENTS ({totalClients})
                </Text>
                {clients.map((client) => {
                  const inactive = inactiveByClientId.get(client.id);
                  return (
                  <ClientRow
                    key={client.id}
                    client={client}
                    inactive={inactive}
                    onPress={onOpenClient ? () => onOpenClient(client) : undefined}
                    onReengage={
                      inactive && onReengageClient
                        ? () =>
                            onReengageClient(
                              client,
                              buildReengagementMessage(client, inactive.primaryReason),
                            )
                        : undefined
                    }
                    theme={theme}
                  />
                  );
                })}
                {hasMoreClients && loadingMoreClients ? (
                  <View style={styles.loadMoreFooter}>
                    <ActivityIndicator color={theme.colors.textMuted} size="small" />
                  </View>
                ) : null}
              </View>
            ) : null}

            {leads.length > 0 ? (
              <View style={styles.section}>
                <Text translate={false} style={styles.sectionLabel}>
                  {launch ? "LAUNCH SIGNUPS" : "COMMUNITY SIGNUPS"} ({leads.length})
                </Text>
                <Text translate={false} style={styles.sectionSub}>
                  Showing {visibleLeads.length} of {leads.length}
                </Text>
                {visibleLeads.map((lead) => (
                  <LeadRow key={lead.id} lead={lead} theme={theme} />
                ))}
                {hasMoreLeads ? (
                  <Pressable
                    onPress={loadMoreLeads}
                    style={({ pressed }) => [styles.loadMoreBtn, pressed ? styles.rowPressed : null]}
                  >
                    <Text style={styles.loadMoreBtnText}>
                      Load {Math.min(LEADS_PAGE_SIZE, leads.length - visibleLeads.length)} more
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {clients.length === 0 && leads.length === 0 ? (
              <View style={styles.centered}>
                <Text style={styles.emptyText}>No signups or clients yet.</Text>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function StatCard({
  label,
  value,
  theme,
  accent,
  warn,
}: {
  label: string;
  value: number;
  theme: ReturnType<typeof getTheme>;
  accent?: boolean;
  warn?: boolean;
}) {
  const styles = createStyles(theme);
  return (
    <View
      style={[
        styles.statCard,
        accent ? styles.statCardAccent : null,
        warn ? styles.statCardWarn : null,
      ]}
    >
      <Text
        style={[
          styles.statValue,
          accent ? styles.statValueAccent : null,
          warn ? styles.statValueWarn : null,
        ]}
      >
        {value}
      </Text>
      <Text translate={false} style={styles.statLabel}>
        {label}
      </Text>
    </View>
  );
}

function InactiveClientsCard({
  items,
  onReengage,
  theme,
}: {
  items: InactiveClientSnapshot[];
  onReengage: (client: CohortClient, message: string) => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);

  return (
    <View style={styles.inactiveCard}>
      <Text translate={false} style={styles.inactiveHeadline}>
        {INACTIVE_HEADLINE.toUpperCase()}
      </Text>
      <Text style={styles.inactiveNote}>{INACTIVE_NOTE}</Text>
      <Text translate={false} style={styles.inactiveSub}>
        {items.length === 1
          ? "1 client needs a nudge"
          : `${items.length} clients need a nudge`}
      </Text>

      {items.slice(0, 8).map(({ client, reasons, primaryReason }) => {
        const name = client.preferred_name || client.name || "Client";
        const message = buildReengagementMessage(client, primaryReason);
        const isReply = primaryReason === "waiting_on_you";
        return (
          <View key={client.id} style={styles.inactiveRow}>
            <View style={styles.inactiveRowCopy}>
              <Text numberOfLines={1} style={styles.inactiveName}>
                {name}
              </Text>
              <View style={styles.reasonRow}>
                {reasons.slice(0, 3).map((reason) => (
                  <View key={reason} style={styles.reasonPill}>
                    <Text translate={false} style={styles.reasonPillText}>
                      {inactivityReasonLabel(reason)}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
            <Pressable
              onPress={() => onReengage(client, message)}
              style={({ pressed }) => [
                styles.inactiveBtn,
                isReply ? styles.inactiveBtnReply : null,
                pressed ? styles.welcomeBtnPressed : null,
              ]}
            >
              <Ionicons
                color={isReply ? theme.colors.textPrimary : "#000"}
                name="chatbubble-outline"
                size={14}
              />
              <Text
                translate={false}
                style={[styles.inactiveBtnText, isReply ? styles.inactiveBtnTextReply : null]}
              >
                {isReply ? "Open chat" : "Copy & message"}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

function LeadRow({ lead, theme }: { lead: CohortLead; theme: ReturnType<typeof getTheme> }) {
  const styles = createStyles(theme);
  const name = leadLabel(lead);
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  const status = leadStatusBadge(lead);
  const detail =
    status?.label ||
    lead.phone?.trim() ||
    lead.email?.trim() ||
    "Signup";

  return (
    <View style={styles.row}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initial}</Text>
      </View>
      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={styles.rowName}>
          {name}
        </Text>
        {!status ? (
          <Text numberOfLines={1} style={styles.rowSub}>
            {detail}
          </Text>
        ) : null}
      </View>
      {status ? (
        <View
          style={[
            styles.leadStatusBadge,
            status.tone === "help"
              ? styles.leadStatusHelp
              : status.tone === "paid"
                ? styles.leadStatusPaid
                : status.tone === "active"
                  ? styles.leadStatusActive
                  : styles.leadStatusMuted,
          ]}
        >
          <Text
            translate={false}
            style={[
              styles.leadStatusText,
              status.tone === "help" ? styles.leadStatusTextHelp : null,
              status.tone === "paid" ? styles.leadStatusTextPaid : null,
              status.tone === "active" ? styles.leadStatusTextActive : null,
            ]}
          >
            {status.label}
          </Text>
        </View>
      ) : null}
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

function ClientRow({
  client,
  onPress,
  onReengage,
  inactive,
  theme,
}: {
  client: CohortClient;
  onPress?: () => void;
  onReengage?: () => void;
  inactive?: InactiveClientSnapshot;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const name = client.preferred_name || client.name || "Unnamed client";
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  const adherence = client.adherence?.workout_adherence_pct;
  const inactiveLabel = inactive
    ? inactive.reasons.slice(0, 2).map(inactivityReasonLabel).join(" · ")
    : null;
  const subtitle =
    inactiveLabel ||
    (adherence != null
      ? `${Math.round(adherence)}% adherence`
      : client.goal_statement || client.email || "No recent activity");

  return (
    <View style={styles.row}>
      <Pressable
        disabled={!onPress}
        onPress={onPress}
        style={({ pressed }) => [styles.rowMain, pressed ? styles.rowPressed : null]}
      >
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <View style={styles.rowBody}>
          <View style={styles.rowTop}>
            <Text numberOfLines={1} style={styles.rowName}>
              {name}
            </Text>
            {client.hit_yesterday ? <View style={styles.dot} /> : null}
          </View>
          <Text numberOfLines={1} style={[styles.rowSub, inactive ? styles.rowSubWarn : null]}>
            {subtitle}
          </Text>
        </View>
        {client.unread_message_count > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{client.unread_message_count}</Text>
          </View>
        ) : null}
        {onPress ? (
          <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
        ) : null}
      </Pressable>
      {onReengage ? (
        <Pressable
          onPress={onReengage}
          style={({ pressed }) => [styles.inactivePill, pressed ? styles.welcomeBtnPressed : null]}
        >
          <Text translate={false} style={styles.inactivePillText}>
            Nudge
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });
  return StyleSheet.create({
    container: {
      backgroundColor: colors.background,
      flex: 1,
    },
    header: {
      alignItems: "flex-start",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 4,
    },
    headerText: {
      flex: 1,
      gap: 2,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 26,
      letterSpacing: -0.5,
    },
    signOut: {
      padding: 4,
    },
    headerActions: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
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
    statsRow: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 20,
      paddingTop: 12,
    },
    statCard: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      flex: 1,
      gap: 2,
      paddingHorizontal: 10,
      paddingVertical: 10,
    },
    statCardAccent: {
      borderColor: colors.primary,
    },
    statCardWarn: {
      borderColor: colors.error,
    },
    statValue: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 20,
    },
    statValueAccent: {
      color: colors.primary,
    },
    statValueWarn: {
      color: colors.error,
    },
    statLabel: {
      color: colors.textMuted,
      fontFamily: MONO,
      fontSize: 9,
      letterSpacing: 0.5,
    },
    scroll: {
      flexGrow: 1,
      paddingTop: 12,
    },
    section: {
      gap: 6,
      marginBottom: 18,
      paddingHorizontal: 20,
    },
    sectionLabel: {
      color: colors.textMuted,
      fontFamily: MONO,
      fontSize: 10,
      letterSpacing: 0.8,
      marginBottom: 2,
    },
    sectionSub: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
      marginBottom: 4,
    },
    channelRow: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    channelCopy: {
      flex: 1,
      gap: 2,
    },
    channelName: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    channelSub: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
    },
    centered: {
      alignItems: "center",
      gap: 12,
      paddingTop: 40,
    },
    row: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      marginBottom: 8,
      overflow: "hidden",
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    rowMain: {
      alignItems: "center",
      flex: 1,
      flexDirection: "row",
      gap: 10,
      paddingVertical: 0,
    },
    rowPressed: {
      opacity: 0.85,
    },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 18,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    avatarText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    rowBody: {
      flex: 1,
      gap: 1,
    },
    rowTop: {
      alignItems: "center",
      flexDirection: "row",
      gap: 6,
    },
    rowName: {
      color: colors.textPrimary,
      flexShrink: 1,
      fontFamily: F.bold,
      fontSize: 15,
    },
    dot: {
      backgroundColor: colors.success,
      borderRadius: 3,
      height: 6,
      width: 6,
    },
    rowSub: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
    },
    rowSubWarn: {
      color: colors.error,
    },
    paidBadge: {
      backgroundColor: colors.primary,
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    paidBadgeText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 10,
    },
    leadStatusBadge: {
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    leadStatusHelp: {
      backgroundColor: "rgba(245,158,11,0.12)",
      borderColor: "rgba(245,158,11,0.38)",
    },
    leadStatusPaid: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    leadStatusActive: {
      backgroundColor: "rgba(255,111,34,0.12)",
      borderColor: "rgba(255,111,34,0.35)",
    },
    leadStatusMuted: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
    },
    leadStatusText: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.2,
    },
    leadStatusTextHelp: {
      color: "#fbbf24",
    },
    leadStatusTextPaid: {
      color: colors.background,
    },
    leadStatusTextActive: {
      color: colors.primary,
    },
    loadMoreBtn: {
      alignItems: "center",
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      marginTop: 4,
      paddingVertical: 12,
    },
    loadMoreBtnText: {
      color: colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    badge: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 10,
      justifyContent: "center",
      minWidth: 20,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    badgeText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 11,
    },
    loadMoreFooter: {
      alignItems: "center",
      paddingVertical: 16,
    },
    emptyText: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
    },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 14,
      textAlign: "center",
    },
    retry: {
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    retryText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    welcomeBanner: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      marginBottom: 18,
      marginHorizontal: 20,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    welcomeIcon: {
      alignItems: "center",
      backgroundColor: `${colors.primary}18`,
      borderRadius: 999,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    welcomeCopy: {
      flex: 1,
      gap: 2,
    },
    welcomeTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      lineHeight: 20,
    },
    welcomeSub: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
    },
    welcomeBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 999,
      flexDirection: "row",
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    welcomeBtnPressed: {
      opacity: 0.85,
    },
    welcomeBtnText: {
      color: "#000",
      fontFamily: F.bold,
      fontSize: 11,
    },
    inactivePill: {
      borderColor: `${colors.error}55`,
      borderRadius: 999,
      borderWidth: 1,
      marginRight: 10,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    inactivePillText: {
      color: colors.error,
      fontFamily: F.bold,
      fontSize: 11,
    },
    inactiveCard: {
      backgroundColor: `${colors.error}10`,
      borderColor: `${colors.error}35`,
      borderRadius: 8,
      borderWidth: 1,
      gap: 8,
      marginBottom: 18,
      marginHorizontal: 20,
      padding: 16,
    },
    inactiveHeadline: {
      color: colors.error,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.6,
    },
    inactiveNote: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
    },
    inactiveSub: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
      marginTop: 2,
    },
    inactiveRow: {
      alignItems: "flex-start",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 6,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    inactiveRowCopy: {
      flex: 1,
      gap: 6,
      minWidth: 0,
    },
    inactiveName: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    reasonRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 4,
    },
    reasonPill: {
      backgroundColor: `${colors.error}14`,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    reasonPillText: {
      color: colors.error,
      fontFamily: F.bold,
      fontSize: 10,
    },
    inactiveBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 999,
      flexDirection: "row",
      flexShrink: 0,
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    inactiveBtnReply: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderWidth: 1,
    },
    inactiveBtnText: {
      color: "#000",
      fontFamily: F.bold,
      fontSize: 10,
    },
    inactiveBtnTextReply: {
      color: colors.textPrimary,
    },
  });
}
