import { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useScreenTopInset } from "../lib/appInsets";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import type {
  InboxNotification,
  InboxNotificationAction,
  InboxNotificationCategory,
} from "../lib/notificationInbox";
import { getTheme, type ThemeMode } from "../theme";

interface NotificationsScreenProps {
  notifications: InboxNotification[];
  onBack: () => void;
  onMarkAllRead?: () => void;
  onOpenNotification: (notification: InboxNotification) => void;
  themeMode?: ThemeMode;
}

function categoryMeta(category: InboxNotificationCategory): {
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
} {
  switch (category) {
    case "social":
      return { icon: "people-outline", tint: "#6366F1" };
    case "coach":
      return { icon: "chatbubbles-outline", tint: "#0EA5E9" };
    case "workout":
      return { icon: "barbell-outline", tint: "#FF6F22" };
    case "system":
    default:
      return { icon: "notifications-outline", tint: "#71717A" };
  }
}

function formatRelativeTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";

  const diffMs = Date.now() - parsed.getTime();
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 1) return "Just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function groupNotifications(items: InboxNotification[]) {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const today: InboxNotification[] = [];
  const earlier: InboxNotification[] = [];

  for (const item of items) {
    const created = new Date(item.createdAt);
    if (!Number.isNaN(created.getTime()) && created >= startOfToday) {
      today.push(item);
    } else {
      earlier.push(item);
    }
  }

  return { today, earlier };
}

function NotificationRow({
  item,
  unread,
  onPress,
  themeMode,
}: {
  item: InboxNotification;
  unread: boolean;
  onPress: () => void;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const meta = categoryMeta(item.category);
  const isUnread = unread;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        isUnread ? styles.rowUnread : null,
        pressed ? styles.rowPressed : null,
      ]}
    >
      <View
        style={[
          styles.iconWrap,
          { backgroundColor: `${meta.tint}18`, borderColor: `${meta.tint}33` },
        ]}
      >
        <Ionicons color={meta.tint} name={meta.icon} size={18} />
      </View>
      <View style={styles.copy}>
        <View style={styles.titleLine}>
          <Text
            numberOfLines={1}
            style={[styles.title, isUnread ? styles.titleUnread : null]}
          >
            {item.title}
          </Text>
          {isUnread ? <View style={styles.unreadDot} /> : null}
        </View>
        <Text numberOfLines={2} style={styles.body}>
          {item.body}
        </Text>
        <Text style={styles.time}>{formatRelativeTime(item.createdAt)}</Text>
      </View>
      <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
    </Pressable>
  );
}

function EmptyState({ themeMode }: { themeMode: ThemeMode }) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <View style={styles.emptyWrap}>
      <View style={styles.emptyIconRing}>
        <Ionicons color={theme.colors.primary} name="notifications-off-outline" size={34} />
      </View>
      <Text style={styles.emptyTitle}>You're all caught up</Text>
      <Text style={styles.emptyBody}>
        Workout updates, coach messages, and announcements will show up here when
        there's something new.
      </Text>
    </View>
  );
}

export function NotificationsScreen({
  notifications,
  onBack,
  onMarkAllRead,
  onOpenNotification,
  themeMode = "light",
}: NotificationsScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const topInset = useScreenTopInset(8);
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const groups = useMemo(() => groupNotifications(notifications), [notifications]);

  // Snapshot which notifications were unread at the moment the screen opened so
  // they keep their "new" highlight for this viewing session, even though we
  // immediately mark everything read below (which clears the header bell dot).
  const [sessionUnreadIds] = useState(
    () =>
      new Set(notifications.filter((item) => !item.readAt).map((item) => item.id)),
  );

  // Opening the inbox counts as reading it — no manual "mark all read".
  useEffect(() => {
    onMarkAllRead?.();
    // Run once when the screen opens; onMarkAllRead is idempotent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingTop: topInset, paddingBottom: tabBarScrollPad },
        notifications.length === 0 ? styles.contentEmpty : null,
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={styles.backButton}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
        </Pressable>
        <Text style={styles.headerTitle}>Notifications</Text>
        <View style={styles.headerSpacer} />
      </View>

      {notifications.length === 0 ? (
        <EmptyState themeMode={themeMode} />
      ) : (
        <View style={styles.feed}>
          {groups.today.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Today</Text>
              <View style={styles.sectionList}>
                {groups.today.map((item) => (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    unread={sessionUnreadIds.has(item.id)}
                    onPress={() => onOpenNotification(item)}
                    themeMode={themeMode}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {groups.earlier.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Earlier</Text>
              <View style={styles.sectionList}>
                {groups.earlier.map((item) => (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    unread={sessionUnreadIds.has(item.id)}
                    onPress={() => onOpenNotification(item)}
                    themeMode={themeMode}
                  />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      )}
    </ScrollView>
  );
}

export type { InboxNotificationAction };

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 20,
      gap: 20,
    },
    contentEmpty: {
      flexGrow: 1,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    backButton: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    headerTitle: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
      textAlign: "center",
    },
    headerSpacer: {
      width: 40,
    },
    feed: {
      gap: 18,
    },
    section: {
      gap: 10,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
      paddingHorizontal: 2,
    },
    sectionList: {
      gap: 10,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 14,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    rowUnread: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.07)"
          : "rgba(255, 111, 34, 0.05)",
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.22)"
          : "rgba(255, 111, 34, 0.18)",
    },
    rowPressed: {
      opacity: 0.78,
    },
    iconWrap: {
      width: 42,
      height: 42,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      flexShrink: 0,
    },
    copy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    titleLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    title: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    titleUnread: {
      fontWeight: "800",
    },
    unreadDot: {
      width: 8,
      height: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      flexShrink: 0,
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    time: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: 3,
    },
    emptyWrap: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
      paddingTop: 48,
      gap: 12,
    },
    emptyIconRing: {
      width: 88,
      height: 88,
      borderRadius: 44,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      marginBottom: 8,
      ...theme.shadows.softCard,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
      textAlign: "center",
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
      maxWidth: 300,
    },
  });
