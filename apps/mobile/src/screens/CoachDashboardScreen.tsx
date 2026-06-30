import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import {
  CoachApiError,
  getCohort,
  type CohortClient,
  type CohortOverview,
  type CoachSession,
} from "../lib/coachApi";

interface CoachDashboardScreenProps {
  session: CoachSession;
  onSignOut: () => void;
  /** Opens the single-client view. Omit until that surface is wired up. */
  onOpenClient?: (client: CohortClient) => void;
  themeMode?: ThemeMode;
}

/**
 * The coach roster — the landing screen after sign-in and the first of the
 * v1 coach surfaces (roster -> single-client -> messaging). Hydrates from
 * `/coaching/me-cohort` with the stored coach token and lists the coach's
 * active clients; tapping a row opens the single-client view.
 */
export function CoachDashboardScreen({
  session,
  onSignOut,
  onOpenClient,
  themeMode = "dark",
}: CoachDashboardScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();

  const [overview, setOverview] = useState<CohortOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          err instanceof CoachApiError ? err.message : "Couldn’t load your roster.",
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

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text translate={false} style={styles.eyebrow}>
            FITFO // COACH
          </Text>
          <Text style={styles.title}>{coachName}</Text>
        </View>
        <Pressable onPress={onSignOut} hitSlop={8} style={styles.signOut}>
          <Ionicons color={theme.colors.textMuted} name="log-out-outline" size={20} />
        </Pressable>
      </View>

      {overview ? (
        <View style={styles.statsRow}>
          <StatCard label="Clients" value={overview.stats.active_clients} theme={theme} />
          <StatCard label="Hit yday" value={overview.stats.hit_yesterday} theme={theme} />
          <StatCard label="Unread" value={overview.stats.unread_messages} theme={theme} />
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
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
        ) : clients.length === 0 ? (
          <View style={styles.centered}>
            <Text style={styles.emptyText}>No clients yet.</Text>
          </View>
        ) : (
          <View style={styles.list}>
            <Text translate={false} style={styles.sectionLabel}>
              ROSTER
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
        )}
      </ScrollView>
    </View>
  );
}

function StatCard({
  label,
  value,
  theme,
}: {
  label: string;
  value: number;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.statCard}>
      <Text style={styles.statValue}>{value}</Text>
      <Text translate={false} style={styles.statLabel}>
        {label}
      </Text>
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
      paddingHorizontal: 22,
      paddingTop: 12,
    },
    headerText: {
      flex: 1,
      gap: 4,
    },
    eyebrow: {
      color: colors.textMuted,
      fontFamily: MONO,
      fontSize: 11,
      letterSpacing: 1,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 30,
      letterSpacing: -0.6,
    },
    signOut: {
      padding: 4,
    },
    statsRow: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 22,
      paddingTop: 16,
    },
    statCard: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      flex: 1,
      gap: 2,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    statValue: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 22,
    },
    statLabel: {
      color: colors.textMuted,
      fontFamily: MONO,
      fontSize: 10,
      letterSpacing: 0.6,
    },
    scroll: {
      flexGrow: 1,
      paddingTop: 20,
    },
    centered: {
      alignItems: "center",
      gap: 14,
      paddingTop: 64,
    },
    list: {
      gap: 8,
      paddingHorizontal: 22,
    },
    sectionLabel: {
      color: colors.textMuted,
      fontFamily: MONO,
      fontSize: 11,
      letterSpacing: 1,
      marginBottom: 2,
    },
    row: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    rowPressed: {
      opacity: 0.85,
    },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 20,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    avatarText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    rowBody: {
      flex: 1,
      gap: 2,
    },
    rowTop: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    rowName: {
      color: colors.textPrimary,
      flexShrink: 1,
      fontFamily: F.bold,
      fontSize: 16,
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
    emptyText: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
    },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 15,
      textAlign: "center",
    },
    retry: {
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      paddingHorizontal: 18,
      paddingVertical: 10,
    },
    retryText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
  });
}
