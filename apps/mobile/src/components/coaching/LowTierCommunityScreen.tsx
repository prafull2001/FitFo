import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { NativeCoachChatScreen } from "../coachhub/NativeCoachChatScreen";
import type { CoachingChatKind } from "../../lib/api";

/**
 * The demo (fitfo.app/demo) members room, ported to mobile: a channel switcher
 * over the real coaching chat. "Community" maps to the general channel and
 * "Form checks" to the ask channel; the announcement/News channel and the
 * call-first hub grid are intentionally dropped in favor of this feed. Live
 * calls are a higher-tier perk, so there is no Calls surface here and coach
 * meeting links are stripped of their join button in-chat.
 */
const CHANNELS: { key: CoachingChatKind; label: string; hint: string }[] = [
  { key: "general", label: "Community", hint: "The main room" },
  { key: "ask", label: "Form checks", hint: "Ask about a lift — it shapes your week" },
];

export interface LowTierCommunityScreenProps {
  accessToken: string;
  coachId: string;
  coachName?: string | null;
  userId: string;
  themeMode?: ThemeMode;
  initialChannel?: CoachingChatKind;
}

export function LowTierCommunityScreen({
  accessToken,
  coachId,
  coachName,
  userId,
  themeMode = "dark",
  initialChannel = "general",
}: LowTierCommunityScreenProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [channel, setChannel] = useState<CoachingChatKind>(
    CHANNELS.some((c) => c.key === initialChannel) ? initialChannel : "general",
  );

  const roomSubtitle = coachName?.trim() ? `${coachName.trim()}'s members room` : "Your members room";

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Community</Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {roomSubtitle}
          </Text>
        </View>
      </View>

      <View style={styles.pills}>
        {CHANNELS.map((c) => {
          const active = c.key === channel;
          return (
            <Pressable
              key={c.key}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setChannel(c.key)}
              style={({ pressed }) => [
                styles.pill,
                active ? styles.pillActive : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Text style={[styles.pillText, active ? styles.pillTextActive : null]}>
                {c.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.chatWrap}>
        <NativeCoachChatScreen
          key={channel}
          accessToken={accessToken}
          coachId={coachId}
          coachName={coachName || "Your coach"}
          kind={channel}
          themeMode={themeMode}
          userId={userId}
          onBack={() => {}}
          embedded
          hideMeetingLinks
        />
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 10,
    },
    headerCopy: { flex: 1, minWidth: 0 },
    title: {
      fontFamily: F.bold,
      fontSize: 24,
      lineHeight: 30,
      letterSpacing: -0.6,
      color: theme.colors.textPrimary,
    },
    subtitle: {
      marginTop: 2,
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textMuted,
    },
    pills: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 16,
      paddingBottom: 10,
    },
    pill: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 9,
      borderRadius: 12,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    pillActive: {
      backgroundColor: "rgba(255,111,34,0.16)",
      borderColor: "rgba(255,111,34,0.5)",
    },
    pillText: { fontFamily: F.bold, fontSize: 12, color: theme.colors.textSecondary },
    pillTextActive: { color: theme.colors.primary },
    pressed: { opacity: 0.85 },
    chatWrap: { flex: 1 },
  });
