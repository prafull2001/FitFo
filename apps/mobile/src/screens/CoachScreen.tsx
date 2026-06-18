import { useCallback, useMemo, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePostHog } from "posthog-react-native";

import CoachChatView from "../components/CoachChatView";
import {
  generateConversationTitle,
  makeLastMessagePreview,
} from "../lib/coachConversationStorage";
import { F } from "../lib/fonts";
import { getTheme, radii, type ThemeMode } from "../theme";
import type { CoachChatMessage, CoachConversation } from "../types";
import type { Dispatch, SetStateAction } from "react";

interface CoachScreenProps {
  conversations: CoachConversation[];
  onConversationsChange: (next: CoachConversation[]) => void;
  /** Live messages from an active workout session. Null when no workout is in progress. */
  activeWorkoutMessages: CoachChatMessage[] | null;
  /** Called when the user sends a message while viewing the active workout conversation. */
  onActiveWorkoutMessagesChange?: Dispatch<SetStateAction<CoachChatMessage[]>>;
  themeMode?: ThemeMode;
  userId?: string | null;
  accessToken?: string | null;
  onOpenSuggestFeatures?: () => void;
}

type DetailTarget =
  | { kind: "conversation"; id: string }
  | { kind: "active_workout" };

export function CoachScreen({
  conversations,
  onConversationsChange,
  activeWorkoutMessages,
  onActiveWorkoutMessagesChange,
  themeMode = "dark",
  userId = null,
  accessToken = null,
  onOpenSuggestFeatures,
}: CoachScreenProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(theme, insets.top), [theme, insets.top]);

  const [detail, setDetail] = useState<DetailTarget | null>(null);

  const selectedConversation = useMemo(() => {
    if (!detail || detail.kind !== "conversation") return null;
    return conversations.find((c) => c.id === detail.id) ?? null;
  }, [detail, conversations]);

  const handleNewChat = useCallback(() => {
    const id = `general-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const newConv: CoachConversation = {
      id,
      title: `Chat – ${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })}`,
      lastMessagePreview: "",
      updatedAt: now,
      messages: [],
      type: "general",
    };
    onConversationsChange([newConv, ...conversations]);
    posthog.capture("coach_new_chat_started");
    setDetail({ kind: "conversation", id });
  }, [conversations, onConversationsChange, posthog]);

  const handleMessagesChange = useCallback(
    (update: CoachChatMessage[] | ((prev: CoachChatMessage[]) => CoachChatMessage[])) => {
      if (!detail || detail.kind !== "conversation") return;
      const convId = detail.id;
      const conv = conversations.find((c) => c.id === convId);
      if (!conv) return;
      const prevMessages = conv.messages;
      const nextMessages = typeof update === "function" ? update(prevMessages) : update;
      const updatedAt = new Date().toISOString();
      const title =
        conv.title.startsWith("Chat – ") && nextMessages.length > 0
          ? generateConversationTitle(nextMessages, conv.workoutTitle, conv.type)
          : conv.title;
      const updatedConv: CoachConversation = {
        ...conv,
        messages: nextMessages,
        title,
        lastMessagePreview: makeLastMessagePreview(nextMessages),
        updatedAt,
      };
      const next = conversations.map((c) => (c.id === convId ? updatedConv : c));
      onConversationsChange(next);
    },
    [conversations, detail, onConversationsChange],
  );

  // --- Detail view ---
  if (detail) {
    const isActiveWorkout = detail.kind === "active_workout";
    const detailMessages = isActiveWorkout
      ? (activeWorkoutMessages ?? [])
      : (selectedConversation?.messages ?? []);
    const detailTitle = isActiveWorkout ? "Active Workout" : (selectedConversation?.title ?? "Coach");
    const detailSetMessages = isActiveWorkout
      ? (onActiveWorkoutMessagesChange ?? (() => {}))
      : handleMessagesChange;

    return (
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <View style={styles.detailHeader}>
          <Pressable
            onPress={() => setDetail(null)}
            hitSlop={12}
            style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
          >
            <Ionicons name="chevron-back" size={22} color={theme.colors.textPrimary} />
          </Pressable>
          <Text style={styles.detailTitle} numberOfLines={1}>
            {detailTitle}
          </Text>
          <View style={styles.backButton} />
        </View>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.flex}
          keyboardVerticalOffset={0}
        >
          <CoachChatView
            workout={null}
            messages={detailMessages}
            setMessages={detailSetMessages as Dispatch<SetStateAction<CoachChatMessage[]>>}
            isActive
            themeMode={themeMode}
            userId={userId}
            accessToken={accessToken}
            onOpenSuggestFeatures={onOpenSuggestFeatures}
          />
        </KeyboardAvoidingView>
      </View>
    );
  }

  // --- List view ---
  const hasActiveWorkout =
    activeWorkoutMessages !== null && activeWorkoutMessages.length > 0;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.listHeader}>
        <Text style={styles.listTitle}>Coach</Text>
        <Pressable
          onPress={handleNewChat}
          hitSlop={8}
          style={({ pressed }) => [styles.newChatButton, pressed && styles.newChatButtonPressed]}
          accessibilityLabel="New chat"
          accessibilityRole="button"
        >
          <Ionicons name="create-outline" size={22} color={theme.colors.textPrimary} />
        </Pressable>
      </View>

      <FlatList
        data={conversations}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + 100 },
        ]}
        ListHeaderComponent={
          hasActiveWorkout ? (
            <Pressable
              onPress={() => setDetail({ kind: "active_workout" })}
              style={({ pressed }) => [styles.activeRow, pressed && styles.rowPressed]}
            >
              <View style={styles.activeRowLeft}>
                <View style={styles.activeDot} />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>Active Workout</Text>
                  <Text style={styles.rowPreview} numberOfLines={1}>
                    {makeLastMessagePreview(activeWorkoutMessages!)}
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.textMuted} />
            </Pressable>
          ) : null
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => setDetail({ kind: "conversation", id: item.id })}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <View style={styles.rowTexts}>
              <Text style={styles.rowTitle} numberOfLines={1}>{item.title}</Text>
              <Text style={styles.rowMeta} numberOfLines={1}>
                {item.lastMessagePreview || "No messages yet"}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.colors.textMuted} />
          </Pressable>
        )}
        ListEmptyComponent={
          !hasActiveWorkout ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>No conversations yet</Text>
              <Text style={styles.emptySub}>Tap the compose button to start a new chat.</Text>
            </View>
          ) : null
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
      />
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, _topInset: number) {
  const { colors } = theme;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    flex: { flex: 1 },
    listHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 10,
    },
    listTitle: { color: colors.textPrimary, fontSize: 22, fontFamily: F.bold, letterSpacing: -0.4 },
    newChatButton: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
    newChatButtonPressed: { opacity: 0.6 },
    listContent: { paddingHorizontal: 0 },
    activeRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      paddingVertical: 14,
      backgroundColor: theme.mode === "dark" ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.02)",
      marginBottom: 8,
    },
    activeRowLeft: { flexDirection: "row", alignItems: "center", flex: 1, gap: 12, minWidth: 0 },
    activeDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success, flexShrink: 0 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      paddingVertical: 14,
    },
    rowPressed: { opacity: 0.7 },
    rowTexts: { flex: 1, minWidth: 0, gap: 3, marginRight: 8 },
    rowTitle: { color: colors.textPrimary, fontSize: 15, fontFamily: F.semiBold, letterSpacing: -0.1 },
    rowPreview: { color: colors.textSecondary, fontSize: 13, fontFamily: F.regular },
    rowMeta: { color: colors.textSecondary, fontSize: 13, fontFamily: F.regular },
    separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.borderSoft, marginLeft: 18 },
    emptyState: { paddingHorizontal: 18, paddingTop: 48, alignItems: "center", gap: 8 },
    emptyTitle: { color: colors.textPrimary, fontSize: 16, fontFamily: F.semiBold, textAlign: "center" },
    emptySub: { color: colors.textSecondary, fontSize: 14, fontFamily: F.regular, textAlign: "center", lineHeight: 20 },
    detailHeader: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 8,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderSoft,
    },
    backButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: radii.medium },
    backButtonPressed: { opacity: 0.6 },
    detailTitle: { flex: 1, color: colors.textPrimary, fontSize: 16, fontFamily: F.bold, letterSpacing: -0.2, textAlign: "center" },
  });
}
