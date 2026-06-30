import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { F } from "../lib/fonts";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import {
  CoachApiError,
  getCohort,
  type CohortClient,
  type CohortLead,
  type CohortOverview,
  type CoachSession,
} from "../lib/coachApi";
import { AddClientModal } from "./coach/AddClientModal";

interface CoachDashboardScreenProps {
  session: CoachSession;
  onSignOut: () => void;
  onOpenClient?: (client: CohortClient) => void;
  themeMode?: ThemeMode;
}

function leadLabel(lead: CohortLead): string {
  return lead.name?.trim() || lead.phone?.trim() || "Unknown";
}

function leadSubtitle(lead: CohortLead): string {
  if (lead.launch_paid_at) return "Paid";
  if (lead.pipeline_status === "needs_help") return "Needs help";
  if (lead.kind === "2on1_presale") {
    if (!lead.texted_in_at) return "Needs first text";
    if (lead.texted_in_at) return "In conversation";
  }
  if (lead.status === "presale") return "Presale signup";
  return lead.phone?.trim() || lead.email?.trim() || "Signup";
}

/**
 * Coach roster — clients plus community/presale signups from `/coaching/me-cohort`.
 */
export function CoachDashboardScreen({
  session,
  onSignOut,
  onOpenClient,
  themeMode = "dark",
}: CoachDashboardScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();

  const [overview, setOverview] = useState<CohortOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  const load = useCallback(
    async (mode: "initial" | "refresh") => {
      if (mode === "refresh") setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const data = await getCohort(session.token);
        setOverview(data);
      } catch (err) {
        setError(
          err instanceof CoachApiError ? err.message : "Couldn't load your roster.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session.token],
  );

  useEffect(() => {
    void load("initial");
  }, [load]);

  const coachName =
    overview?.coach?.name || session.profile?.name || session.profile?.handle || "Coach";
  const clients = overview?.clients ?? [];
  const leads = overview?.leads ?? [];
  const launch = overview?.stats?.launch;
  const channels = overview?.community_channels ?? [];

  const signupCount = useMemo(
    () => launch?.total ?? overview?.stats?.leads?.total ?? leads.length,
    [launch?.total, overview?.stats?.leads?.total, leads.length],
  );

  return (
    <View style={[styles.container, { paddingTop: 8 }]}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>{coachName}</Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable onPress={() => setShowAdd(true)} hitSlop={8} style={styles.signOut}>
            <Ionicons color={theme.colors.primary} name="person-add-outline" size={20} />
          </Pressable>
          <Pressable onPress={onSignOut} hitSlop={8} style={styles.signOut}>
            <Ionicons color={theme.colors.textMuted} name="log-out-outline" size={20} />
          </Pressable>
        </View>
      </View>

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
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: tabBarScrollPad }]}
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

            {leads.length > 0 ? (
              <View style={styles.section}>
                <Text translate={false} style={styles.sectionLabel}>
                  {launch ? "LAUNCH SIGNUPS" : "COMMUNITY SIGNUPS"} ({leads.length})
                </Text>
                {leads.slice(0, 50).map((lead) => (
                  <LeadRow key={lead.id} lead={lead} theme={theme} />
                ))}
                {leads.length > 50 ? (
                  <Text style={styles.moreText}>+{leads.length - 50} more signups</Text>
                ) : null}
              </View>
            ) : null}

            {clients.length > 0 ? (
              <View style={styles.section}>
                <Text translate={false} style={styles.sectionLabel}>
                  CLIENTS ({clients.length})
                </Text>
                {clients.map((client) => (
                  <ClientRow
                    key={client.id}
                    client={client}
                    onPress={onOpenClient ? () => onOpenClient(client) : undefined}
                    theme={theme}
                  />
                ))}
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
}: {
  label: string;
  value: number;
  theme: ReturnType<typeof getTheme>;
  accent?: boolean;
}) {
  const styles = createStyles(theme);
  return (
    <View style={[styles.statCard, accent ? styles.statCardAccent : null]}>
      <Text style={[styles.statValue, accent ? styles.statValueAccent : null]}>{value}</Text>
      <Text translate={false} style={styles.statLabel}>
        {label}
      </Text>
    </View>
  );
}

function LeadRow({ lead, theme }: { lead: CohortLead; theme: ReturnType<typeof getTheme> }) {
  const styles = createStyles(theme);
  const name = leadLabel(lead);
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  const paid = Boolean(lead.launch_paid_at);

  return (
    <View style={styles.row}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initial}</Text>
      </View>
      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={styles.rowName}>
          {name}
        </Text>
        <Text numberOfLines={1} style={styles.rowSub}>
          {leadSubtitle(lead)}
        </Text>
      </View>
      {paid ? (
        <View style={styles.paidBadge}>
          <Text style={styles.paidBadgeText}>Paid</Text>
        </View>
      ) : null}
    </View>
  );
}

function ClientRow({
  client,
  onPress,
  theme,
}: {
  client: CohortClient;
  onPress?: () => void;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const name = client.preferred_name || client.name || "Unnamed client";
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  const adherence = client.adherence?.workout_adherence_pct;
  const subtitle =
    adherence != null
      ? `${Math.round(adherence)}% adherence`
      : client.goal_statement || client.email || "No recent activity";

  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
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
        <Text numberOfLines={1} style={styles.rowSub}>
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
      fontFamily: F.display,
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
    statValue: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 20,
    },
    statValueAccent: {
      color: colors.primary,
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
      borderRadius: 4,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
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
    moreText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      paddingTop: 4,
      textAlign: "center",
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
  });
}
