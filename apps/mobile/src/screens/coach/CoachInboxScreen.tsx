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
import type { ComponentProps } from "react";

import { Text } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { useTabBarScrollPadding, useCoachTabBarFooterInset } from "../../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  fetchCoachChatConfig,
  getCohort,
  listCoachChatRooms,
  type CoachChatRoom,
  type CohortClient,
  type CoachSession,
} from "../../lib/coachApi";

type Theme = ReturnType<typeof getTheme>;
type IoniconName = ComponentProps<typeof Ionicons>["name"];

const ROOM_TYPE_ORDER: Record<CoachChatRoom["room_type"], number> = {
  announcement: 0,
  general: 1,
  ask: 2,
  community: 3,
  private: 4,
  group: 5,
};

function sortRooms(rooms: CoachChatRoom[]): CoachChatRoom[] {
  return [...rooms].sort((a, b) => {
    const orderDiff = (ROOM_TYPE_ORDER[a.room_type] ?? 99) - (ROOM_TYPE_ORDER[b.room_type] ?? 99);
    if (orderDiff !== 0) return orderDiff;
    return a.name.localeCompare(b.name);
  });
}

function roomIcon(roomType: CoachChatRoom["room_type"]): IoniconName {
  if (roomType === "announcement") return "megaphone-outline";
  if (roomType === "ask") return "help-circle-outline";
  if (roomType === "private") return "person-outline";
  if (roomType === "community") return "people-outline";
  return "chatbubbles-outline";
}

function roomSubtitle(room: CoachChatRoom): string {
  if (room.room_type === "announcement") return "Broadcast to your community";
  if (room.room_type === "ask") return "Member questions";
  if (room.room_type === "general") return "General chat";
  if (room.room_type === "community") return "Community channel";
  if (room.room_type === "private") return "Direct message";
  return "Group chat";
}

interface CoachInboxScreenProps {
  session: CoachSession;
  onOpenClient: (client: CohortClient) => void;
  onOpenRoom: (room: CoachChatRoom) => void;
  themeMode?: ThemeMode;
}

/**
 * Inbox — community channels, shared chat rooms, and 1:1 client threads.
 * Mirrors the web coach Messages panel: rooms from `/me/chat/rooms` plus
 * private DMs from the cohort roster.
 */
export function CoachInboxScreen({
  session,
  onOpenClient,
  onOpenRoom,
  themeMode = "dark",
}: CoachInboxScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const coachTabBarPad = useCoachTabBarFooterInset();
  const scrollBottomPad = Math.max(tabBarScrollPad, coachTabBarPad);

  const [clients, setClients] = useState<CohortClient[]>([]);
  const [rooms, setRooms] = useState<CoachChatRoom[]>([]);
  const [chatEnabled, setChatEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
        const [cohort, chatConfig, chatRooms] = await Promise.all([
          getCohort(session.token),
          fetchCoachChatConfig(session.token).catch(() => ({ enabled: false, can_create_rooms: false })),
          listCoachChatRooms(session.token).catch(() => ({ rooms: [] as CoachChatRoom[] })),
        ]);
        setClients(cohort.clients ?? []);
        setChatEnabled(chatConfig.enabled);
        // Shared rooms may not have a Whop channel yet (it's provisioned lazily
        // on first open), so don't require whop_channel_id here.
        const shared = (chatRooms.rooms ?? []).filter(
          (r) => r.room_type !== "private" && !r.archived_at,
        );
        setRooms(sortRooms(shared));
      } catch (err) {
        setError(err instanceof CoachApiError ? err.message : "Couldn't load messages.");
      } finally {
        hasLoadedOnce.current = true;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session.token],
  );

  useEffect(() => {
    void load("initial");
  }, [load]);

  const privateClients = useMemo(() => {
    const seen = new Set<string>();
    const unique = clients.filter((client) => {
      if (seen.has(client.id)) return false;
      seen.add(client.id);
      return true;
    });
    return [...unique].sort((a, b) => {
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

  const hasThreads = rooms.length > 0 || privateClients.length > 0;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: 8 }]}>
        <Text style={styles.title}>
          Inbox{totalUnread > 0 ? <Text style={styles.titleCount}>{`  ${totalUnread}`}</Text> : null}
        </Text>
      </View>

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
          </View>
        ) : !hasThreads ? (
          <View style={styles.centered}>
            <Text style={styles.emptyText}>
              {chatEnabled
                ? "No conversations yet."
                : "No conversations yet. Messaging will appear here once chat is enabled."}
            </Text>
          </View>
        ) : (
          <>
            {rooms.length > 0 ? (
              <View style={styles.section}>
                <Text translate={false} style={styles.sectionLabel}>
                  COMMUNITY
                </Text>
                {rooms.map((room) => (
                  <Pressable
                    key={room.id}
                    onPress={() => onOpenRoom(room)}
                    style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
                  >
                    <View style={styles.iconWrap}>
                      <Ionicons color={theme.colors.primary} name={roomIcon(room.room_type)} size={18} />
                    </View>
                    <View style={styles.rowBody}>
                      <Text numberOfLines={1} style={styles.rowName}>
                        {room.name}
                      </Text>
                      <Text numberOfLines={1} style={styles.preview}>
                        {roomSubtitle(room)}
                      </Text>
                    </View>
                    <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
                  </Pressable>
                ))}
              </View>
            ) : null}

            {privateClients.length > 0 ? (
              <View style={styles.section}>
                <Text translate={false} style={styles.sectionLabel}>
                  DIRECT MESSAGES
                </Text>
                {privateClients.map((c) => {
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
                })}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: { gap: 4, paddingBottom: 8, paddingHorizontal: 20, paddingTop: 4 },
    title: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 26, letterSpacing: -0.5 },
    titleCount: { color: colors.primary, fontFamily: F.bold, fontSize: 20 },
    scroll: { gap: 12, paddingHorizontal: 20, paddingTop: 8 },
    section: { gap: 8 },
    sectionLabel: {
      color: colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1,
      paddingHorizontal: 4,
    },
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
    iconWrap: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 20,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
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
    emptyText: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      paddingHorizontal: 24,
      textAlign: "center",
    },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 15, textAlign: "center" },
  });
}
