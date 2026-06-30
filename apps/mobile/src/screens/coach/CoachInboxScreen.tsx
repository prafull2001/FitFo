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

import { Text } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../../theme";
import { CoachApiError, getCohort, type CohortClient, type CoachSession } from "../../lib/coachApi";

type Theme = ReturnType<typeof getTheme>;

interface CoachInboxScreenProps {
  session: CoachSession;
  onOpenClient: (client: CohortClient) => void;
  themeMode?: ThemeMode;
}

/**
 * Inbox — coach message triage. Surfaces every client with their latest
 * message preview and unread count (from `/coaching/me-cohort`), unread first.
 * Tapping a thread opens the client where the conversation lives.
 */
export function CoachInboxScreen({ session, onOpenClient, themeMode = "dark" }: CoachInboxScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();

  const [clients, setClients] = useState<CohortClient[]>([]);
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
        setClients(data.clients ?? []);
      } catch (err) {
        setError(err instanceof CoachApiError ? err.message : "Couldn’t load messages.");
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

  const threads = useMemo(() => {
    return [...clients].sort((a, b) => {
      // Unread first, then by most recent pending message.
      if ((b.unread_message_count > 0 ? 1 : 0) !== (a.unread_message_count > 0 ? 1 : 0)) {
        return b.unread_message_count - a.unread_message_count;
      }
      const ta = new Date(a.last_activity_at || 0).getTime();
      const tb = new Date(b.last_activity_at || 0).getTime();
      return tb - ta;
    });
  }, [clients]);

  const totalUnread = useMemo(
    () => clients.reduce((sum, c) => sum + (c.unread_message_count || 0), 0),
    [clients],
  );

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: 8 }]}>
        <Text style={styles.title}>
          Inbox{totalUnread > 0 ? <Text style={styles.titleCount}>{`  ${totalUnread}`}</Text> : null}
        </Text>
      </View>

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
          </View>
        ) : threads.length === 0 ? (
          <View style={styles.centered}>
            <Text style={styles.emptyText}>No conversations yet.</Text>
          </View>
        ) : (
          threads.map((c) => {
            const name = c.preferred_name || c.name || "Client";
            const preview = c.pending_message_preview || "No messages yet";
            const unread = c.unread_message_count > 0;
            return (
              <Pressable
                key={c.id}
                onPress={() => onOpenClient(c)}
                style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
              >
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{name.trim().charAt(0).toUpperCase() || "?"}</Text>
                </View>
                <View style={styles.rowBody}>
                  <Text numberOfLines={1} style={[styles.rowName, unread ? styles.rowNameUnread : null]}>
                    {name}
                  </Text>
                  <Text numberOfLines={1} style={[styles.preview, unread ? styles.previewUnread : null]}>
                    {preview}
                  </Text>
                </View>
                {unread ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{c.unread_message_count}</Text>
                  </View>
                ) : (
                  <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
                )}
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: { gap: 4, paddingHorizontal: 22, paddingTop: 12 },
    title: { color: colors.textPrimary, fontFamily: F.display, fontSize: 30, letterSpacing: -0.6 },
    titleCount: { color: colors.primary, fontFamily: F.display, fontSize: 22 },
    scroll: { gap: 8, paddingHorizontal: 16, paddingTop: 16 },
    centered: { alignItems: "center", paddingTop: 64 },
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
    rowPressed: { opacity: 0.85 },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 20,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    avatarText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 16 },
    rowBody: { flex: 1, gap: 2 },
    rowName: { color: colors.textPrimary, fontFamily: F.medium, fontSize: 15 },
    rowNameUnread: { fontFamily: F.bold },
    preview: { color: colors.textMuted, fontFamily: F.medium, fontSize: 13 },
    previewUnread: { color: colors.textSecondary },
    badge: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 10,
      justifyContent: "center",
      minWidth: 20,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    badgeText: { color: colors.background, fontFamily: F.bold, fontSize: 11 },
    emptyText: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 15 },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 15, textAlign: "center" },
  });
}
