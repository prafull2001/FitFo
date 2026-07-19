import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { NativeCoachChatScreen } from "./coachhub/NativeCoachChatScreen";
import {
  getCoachingChatSnapshot,
  type CoachingChatSnapshotChannel,
  type CoachingHubEntitlement,
} from "../lib/api";
import { formatCoachDisplayName } from "../lib/coachingCommunityDisplay";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

export type CommunityInboxCoach = CoachingHubEntitlement["coach"];

type InboxRow = {
  coachId: string;
  coachName: string;
  avatarUrl: string | null;
  preview: string;
  createdAt: string | null;
};

function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!Number.isFinite(s) || s < 0) return "";
  if (s < 60) return "now";
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)}m`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)}h`;
  const d = h / 24;
  if (d < 7) return `${Math.floor(d)}d`;
  return `${Math.floor(d / 7)}w`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  }
  return (name.trim().slice(0, 2) || "?").toUpperCase();
}

interface CommunityCoachInboxProps {
  accessToken: string;
  userId: string;
  coaches: CommunityInboxCoach[];
  themeMode?: ThemeMode;
  /** Deep-link into a specific thread when the Coach tab opens. */
  initialCoachId?: string | null;
  /** True while a DM thread is open (parent can hide Community chrome). */
  onThreadActiveChange?: (active: boolean) => void;
}

export function CommunityCoachInbox({
  accessToken,
  userId,
  coaches,
  themeMode = "dark",
  initialCoachId = null,
  onThreadActiveChange,
}: CommunityCoachInboxProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [channels, setChannels] = useState<CoachingChatSnapshotChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedCoachId, setSelectedCoachId] = useState<string | null>(
    initialCoachId?.trim() || null,
  );

  useEffect(() => {
    const next = initialCoachId?.trim() || null;
    if (next) {
      setSelectedCoachId(next);
    }
  }, [initialCoachId]);

  useEffect(() => {
    onThreadActiveChange?.(Boolean(selectedCoachId));
    return () => onThreadActiveChange?.(false);
  }, [onThreadActiveChange, selectedCoachId]);

  const load = useCallback(
    async (background = false) => {
      if (background) setRefreshing(true);
      else setLoading(true);
      try {
        const snap = await getCoachingChatSnapshot(accessToken);
        setChannels(
          (snap.channels ?? []).filter((channel) => channel.kind === "direct"),
        );
      } catch {
        setChannels([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [accessToken],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo((): InboxRow[] => {
    const byCoach = new Map(
      channels.map((channel) => [channel.coach_id, channel] as const),
    );
    const fromHub = coaches
      .filter((coach) => Boolean(coach?.id))
      .map((coach) => {
        const channel = byCoach.get(coach.id);
        const coachName = formatCoachDisplayName({
          coachName: coach.name,
          brandName: null,
          handle: coach.handle,
        });
        return {
          coachId: coach.id,
          coachName,
          avatarUrl: coach.avatarUrl ?? null,
          preview: channel?.preview?.trim() || "Say hi",
          createdAt: channel?.created_at ?? null,
        };
      });

    // Include Direct threads that appear in snapshot but aren't in hub yet.
    const seen = new Set(fromHub.map((row) => row.coachId));
    for (const channel of channels) {
      if (seen.has(channel.coach_id)) continue;
      fromHub.push({
        coachId: channel.coach_id,
        coachName: channel.coach_name?.trim() || "Message",
        avatarUrl: null,
        preview: channel.preview?.trim() || "Say hi",
        createdAt: channel.created_at ?? null,
      });
    }

    return fromHub.sort((a, b) => {
      const at = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bt = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return bt - at;
    });
  }, [channels, coaches]);

  const selected =
    rows.find((row) => row.coachId === selectedCoachId) ??
    (selectedCoachId
      ? (() => {
          const coach = coaches.find((item) => item.id === selectedCoachId);
          return {
            coachId: selectedCoachId,
            coachName: coach
              ? formatCoachDisplayName({
                  coachName: coach.name,
                  brandName: null,
                  handle: coach.handle,
                })
              : "Message",
            avatarUrl: coach?.avatarUrl ?? null,
            preview: "",
            createdAt: null,
          };
        })()
      : null);

  if (selected) {
    return (
      <NativeCoachChatScreen
        accessToken={accessToken}
        coachId={selected.coachId}
        coachName={selected.coachName}
        kind="direct"
        onBack={() => setSelectedCoachId(null)}
        presentation="inbound"
        themeMode={themeMode}
        userId={userId}
      />
    );
  }

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.list}
      data={rows}
      keyExtractor={(row) => row.coachId}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load(true)}
          tintColor={theme.colors.primary}
        />
      }
      contentContainerStyle={[
        styles.content,
        rows.length === 0 ? styles.contentEmpty : null,
      ]}
      ListHeaderComponent={
        <View style={styles.headerBlock}>
          <Text style={styles.eyebrow}>Messages</Text>
          <Text style={styles.title}>Your DMs</Text>
          <Text style={styles.subtitle}>
            Replies from coaches who messaged you after a live or webinar.
          </Text>
        </View>
      }
      ListEmptyComponent={
        <View style={styles.empty}>
          <Ionicons
            name="chatbubble-ellipses-outline"
            size={28}
            color={theme.colors.textMuted}
          />
          <Text style={styles.emptyTitle}>No messages yet</Text>
          <Text style={styles.emptyBody}>
            When a coach DMs you, the conversation shows up here.
          </Text>
        </View>
      }
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open message with ${item.coachName}`}
          onPress={() => setSelectedCoachId(item.coachId)}
          style={({ pressed }) => [
            styles.row,
            pressed ? styles.rowPressed : null,
          ]}
        >
          {item.avatarUrl ? (
            <Image source={{ uri: item.avatarUrl }} style={styles.avatar} />
          ) : (
            <View style={styles.avatarFallback}>
              <Text style={styles.avatarInitials} translate={false}>
                {initials(item.coachName)}
              </Text>
            </View>
          )}
          <View style={styles.rowCopy}>
            <View style={styles.rowTop}>
              <Text style={styles.rowName} numberOfLines={1}>
                {item.coachName}
              </Text>
              {item.createdAt ? (
                <Text style={styles.rowTime} translate={false}>
                  {timeAgo(item.createdAt)}
                </Text>
              ) : null}
            </View>
            <Text style={styles.rowPreview} numberOfLines={1}>
              {item.preview}
            </Text>
          </View>
          <Ionicons
            name="chevron-forward"
            size={16}
            color={theme.colors.textMuted}
          />
        </Pressable>
      )}
    />
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    list: { flex: 1 },
    content: {
      paddingHorizontal: 16,
      paddingBottom: 28,
      gap: 8,
    },
    contentEmpty: { flexGrow: 1 },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    headerBlock: {
      gap: 4,
      paddingTop: 8,
      paddingBottom: 12,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
      color: theme.colors.primaryBright,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.4,
      color: theme.colors.textPrimary,
    },
    subtitle: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
      marginTop: 2,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(255,255,255,0.08)",
      backgroundColor: "rgba(255,255,255,0.04)",
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    rowPressed: { opacity: 0.82 },
    avatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: theme.colors.surfaceMuted,
    },
    avatarFallback: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    avatarInitials: {
      fontFamily: F.bold,
      fontSize: 14,
      color: theme.colors.textPrimary,
    },
    rowCopy: { flex: 1, minWidth: 0, gap: 3 },
    rowTop: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    rowName: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textPrimary,
    },
    rowTime: {
      fontFamily: F.medium,
      fontSize: 12,
      color: theme.colors.textMuted,
    },
    rowPreview: {
      fontFamily: F.regular,
      fontSize: 13,
      color: theme.colors.textSecondary,
    },
    empty: {
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 48,
      paddingHorizontal: 24,
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.colors.textPrimary,
    },
    emptyBody: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      textAlign: "center",
      color: theme.colors.textMuted,
    },
  });
