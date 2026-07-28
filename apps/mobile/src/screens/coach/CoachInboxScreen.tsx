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

const BENTO_TYPES = ["announcement", "general", "ask"] as const;
type BentoRoomType = (typeof BENTO_TYPES)[number];

function sortRooms(rooms: CoachChatRoom[]): CoachChatRoom[] {
  return [...rooms].sort((a, b) => {
    const orderDiff =
      (ROOM_TYPE_ORDER[a.room_type] ?? 99) - (ROOM_TYPE_ORDER[b.room_type] ?? 99);
    if (orderDiff !== 0) return orderDiff;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

/** Page size for inbox roster — unpaginated me-cohort times out on large lists. */
const INBOX_PAGE_SIZE = 100;
const INBOX_MAX_PAGES = 50;

function roomIcon(roomType: CoachChatRoom["room_type"]): IoniconName {
  if (roomType === "announcement") return "megaphone";
  if (roomType === "ask") return "help-circle";
  if (roomType === "private") return "person";
  if (roomType === "community") return "people";
  if (roomType === "general") return "chatbubbles";
  return "chatbubbles";
}

function shortRoomLabel(room: CoachChatRoom): string {
  if (room.room_type === "announcement") return "Announce";
  if (room.room_type === "ask") return "Ask";
  if (room.room_type === "general") return "General";
  return room.name?.trim() || "Chat";
}

interface CoachInboxScreenProps {
  session: CoachSession;
  onOpenClient: (client: CohortClient) => void;
  onOpenRoom: (room: CoachChatRoom) => void;
  themeMode?: ThemeMode;
}

/**
 * Inbox — community channels in a bento grid, plus 1:1 client threads.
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

      const [chatConfig, chatRooms] = await Promise.all([
        fetchCoachChatConfig(session.token).catch(() => ({
          enabled: false,
          can_create_rooms: false,
        })),
        listCoachChatRooms(session.token).catch(() => ({ rooms: [] as CoachChatRoom[] })),
      ]);
      setChatEnabled(chatConfig.enabled);
      const shared = (chatRooms.rooms ?? []).filter(
        (r) => r.room_type !== "private" && !r.archived_at,
      );
      setRooms(sortRooms(shared));
      hasLoadedOnce.current = true;
      setLoading(false);

      try {
        const merged: CohortClient[] = [];
        const seen = new Set<string>();
        let offset = 0;
        let hasMore = true;
        let page = 0;
        while (hasMore && page < INBOX_MAX_PAGES) {
          page += 1;
          const cohort = await getCohort(session.token, {
            limit: INBOX_PAGE_SIZE,
            offset,
            with_leads: false,
          });
          for (const client of cohort.clients ?? []) {
            if (seen.has(client.id)) continue;
            seen.add(client.id);
            merged.push(client);
          }
          hasMore = Boolean(cohort.clients_pagination?.has_more);
          offset = merged.length;
          if ((cohort.clients?.length ?? 0) < INBOX_PAGE_SIZE) {
            hasMore = false;
          }
          setClients([...merged]);
        }
      } catch (err) {
        if (shared.length === 0) {
          setError(err instanceof CoachApiError ? err.message : "Couldn't load messages.");
        }
      } finally {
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

  const { bentoRooms, otherRooms } = useMemo(() => {
    const byType = new Map<BentoRoomType, CoachChatRoom>();
    const rest: CoachChatRoom[] = [];
    for (const room of rooms) {
      if ((BENTO_TYPES as readonly string[]).includes(room.room_type)) {
        const key = room.room_type as BentoRoomType;
        if (!byType.has(key)) byType.set(key, room);
        else rest.push(room);
      } else {
        rest.push(room);
      }
    }
    return {
      bentoRooms: {
        announcement: byType.get("announcement") ?? null,
        general: byType.get("general") ?? null,
        ask: byType.get("ask") ?? null,
      },
      otherRooms: rest,
    };
  }, [rooms]);

  const hasBento = Boolean(
    bentoRooms.announcement || bentoRooms.general || bentoRooms.ask,
  );
  const totalUnread = useMemo(
    () => clients.reduce((sum, c) => sum + (c.unread_message_count || 0), 0),
    [clients],
  );
  const hasThreads = rooms.length > 0 || privateClients.length > 0;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: 8 }]}>
        <Text style={styles.title}>Inbox</Text>
        {totalUnread > 0 ? (
          <View style={styles.titleBadge}>
            <Text translate={false} style={styles.titleBadgeText}>
              {totalUnread}
            </Text>
          </View>
        ) : null}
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
            <Ionicons
              color={theme.colors.textMuted}
              name="chatbubble-ellipses-outline"
              size={32}
            />
            <Text style={styles.emptyText}>
              {chatEnabled ? "No chats yet" : "Chat off"}
            </Text>
          </View>
        ) : (
          <>
            {hasBento ? (
              <View style={styles.panel}>
                <View style={styles.sectionTitleRow}>
                  <View style={styles.sectionIcon}>
                    <Ionicons color={theme.colors.primary} name="people" size={14} />
                  </View>
                  <Text style={styles.sectionTitle}>Community</Text>
                </View>
                <View style={styles.bento}>
                  {bentoRooms.announcement ? (
                    <Pressable
                      accessibilityLabel="Announcements"
                      onPress={() => onOpenRoom(bentoRooms.announcement!)}
                      style={({ pressed }) => [
                        styles.bentoHero,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      <View style={styles.bentoHeroIcon}>
                        <Ionicons
                          color={theme.colors.background}
                          name={roomIcon("announcement")}
                          size={24}
                        />
                      </View>
                      <Text style={styles.bentoHeroLabel}>
                        {shortRoomLabel(bentoRooms.announcement)}
                      </Text>
                    </Pressable>
                  ) : (
                    <View style={[styles.bentoHero, styles.bentoPlaceholder]} />
                  )}
                  <View style={styles.bentoSide}>
                    {bentoRooms.general ? (
                      <Pressable
                        accessibilityLabel="General"
                        onPress={() => onOpenRoom(bentoRooms.general!)}
                        style={({ pressed }) => [
                          styles.bentoTile,
                          styles.bentoTileGeneral,
                          pressed ? styles.pressed : null,
                        ]}
                      >
                        <View style={styles.bentoTileIcon}>
                          <Ionicons
                            color={theme.colors.background}
                            name={roomIcon("general")}
                            size={18}
                          />
                        </View>
                        <Text style={styles.bentoTileLabel}>
                          {shortRoomLabel(bentoRooms.general)}
                        </Text>
                      </Pressable>
                    ) : null}
                    {bentoRooms.ask ? (
                      <Pressable
                        accessibilityLabel="Ask"
                        onPress={() => onOpenRoom(bentoRooms.ask!)}
                        style={({ pressed }) => [
                          styles.bentoTile,
                          styles.bentoTileAsk,
                          pressed ? styles.pressed : null,
                        ]}
                      >
                        <View style={styles.bentoTileIconAsk}>
                          <Ionicons
                            color={theme.colors.primary}
                            name={roomIcon("ask")}
                            size={18}
                          />
                        </View>
                        <Text style={styles.bentoTileLabel}>
                          {shortRoomLabel(bentoRooms.ask)}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </View>
            ) : null}

            {otherRooms.length > 0 ? (
              <View style={styles.panel}>
                <View style={styles.dmList}>
                  {otherRooms.map((room, index) => (
                    <Pressable
                      key={room.id}
                      onPress={() => onOpenRoom(room)}
                      style={({ pressed }) => [
                        styles.dmRow,
                        index > 0 ? styles.dmRowBorder : null,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      <View style={styles.otherRoomIcon}>
                        <Ionicons
                          color={theme.colors.primary}
                          name={roomIcon(room.room_type)}
                          size={16}
                        />
                      </View>
                      <Text numberOfLines={1} style={styles.dmName}>
                        {room.name}
                      </Text>
                      <Ionicons
                        color={theme.colors.textMuted}
                        name="chevron-forward"
                        size={16}
                      />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {privateClients.length > 0 ? (
              <View style={styles.panel}>
                <View style={styles.sectionTitleRow}>
                  <View style={[styles.sectionIcon, styles.sectionIconMuted]}>
                    <Ionicons
                      color={theme.colors.textSecondary}
                      name="chatbubble"
                      size={13}
                    />
                  </View>
                  <Text style={styles.sectionTitle}>DMs</Text>
                </View>
                <View style={styles.dmList}>
                  {privateClients.map((c, index) => {
                    const name = c.preferred_name || c.name || "Client";
                    const preview = c.pending_message_preview?.trim() || null;
                    const unread = c.unread_message_count > 0;
                    return (
                      <Pressable
                        key={c.id}
                        onPress={() => onOpenClient(c)}
                        style={({ pressed }) => [
                          styles.dmRow,
                          index > 0 ? styles.dmRowBorder : null,
                          pressed ? styles.pressed : null,
                        ]}
                      >
                        <View style={[styles.avatar, unread ? styles.avatarUnread : null]}>
                          <Text translate={false} style={styles.avatarText}>
                            {name.trim().charAt(0).toUpperCase() || "?"}
                          </Text>
                        </View>
                        <View style={styles.dmBody}>
                          <Text
                            numberOfLines={1}
                            style={[styles.dmName, unread ? styles.dmNameUnread : null]}
                          >
                            {name}
                          </Text>
                          {preview ? (
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.dmPreview,
                                unread ? styles.dmPreviewUnread : null,
                              ]}
                            >
                              {preview}
                            </Text>
                          ) : null}
                        </View>
                        {unread ? (
                          <View style={styles.badge}>
                            <Text translate={false} style={styles.badgeText}>
                              {c.unread_message_count}
                            </Text>
                          </View>
                        ) : (
                          <Ionicons
                            color={theme.colors.textMuted}
                            name="chevron-forward"
                            size={16}
                          />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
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
  const GAP = 16;
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: {
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
      paddingBottom: 8,
      paddingHorizontal: 20,
      paddingTop: 8,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 26,
      letterSpacing: -0.5,
    },
    titleBadge: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 11,
      height: 22,
      justifyContent: "center",
      minWidth: 22,
      paddingHorizontal: 7,
    },
    titleBadgeText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 12,
    },
    scroll: {
      gap: 20,
      paddingHorizontal: 20,
      paddingTop: 12,
    },
    panel: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 22,
      borderWidth: StyleSheet.hairlineWidth,
      gap: GAP,
      padding: GAP,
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
    sectionIconMuted: {
      backgroundColor: colors.surfaceMuted,
    },
    sectionTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    centered: {
      alignItems: "center",
      gap: 10,
      paddingTop: 64,
    },
    pressed: { opacity: 0.86 },
    bento: {
      flexDirection: "row",
      gap: GAP,
      minHeight: 168,
    },
    bentoHero: {
      backgroundColor: colors.primary,
      borderRadius: 18,
      flex: 1.1,
      gap: 12,
      justifyContent: "flex-end",
      padding: 16,
    },
    bentoPlaceholder: {
      backgroundColor: colors.surfaceMuted,
      opacity: 0.35,
    },
    bentoHeroIcon: {
      alignItems: "center",
      backgroundColor: "rgba(0,0,0,0.2)",
      borderRadius: 16,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    bentoHeroLabel: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.3,
    },
    bentoSide: {
      flex: 1,
      gap: GAP,
    },
    bentoTile: {
      borderRadius: 18,
      flex: 1,
      gap: 8,
      justifyContent: "flex-end",
      padding: 14,
    },
    bentoTileGeneral: {
      backgroundColor: "rgba(255,111,34,0.18)",
      borderColor: "rgba(255,111,34,0.4)",
      borderWidth: 1,
    },
    bentoTileAsk: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderWidth: 1,
    },
    bentoTileIcon: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 12,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    bentoTileIconAsk: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 12,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    bentoTileLabel: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    otherRoomIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.12)",
      borderRadius: 14,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    dmList: {
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: "hidden",
    },
    dmRow: {
      alignItems: "center",
      backgroundColor: colors.background,
      flexDirection: "row",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    dmRowBorder: {
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 16,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    avatarUnread: {
      backgroundColor: "rgba(255,111,34,0.18)",
    },
    avatarText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    dmBody: { flex: 1, gap: 2, minWidth: 0 },
    dmName: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 15,
      minWidth: 0,
    },
    dmNameUnread: { fontFamily: F.bold },
    dmPreview: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    dmPreviewUnread: { color: colors.textSecondary },
    badge: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 10,
      height: 20,
      justifyContent: "center",
      minWidth: 20,
      paddingHorizontal: 6,
    },
    badgeText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 11,
    },
    emptyText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      textAlign: "center",
    },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 15,
      textAlign: "center",
    },
  });
}
