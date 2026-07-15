import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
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

import { useScreenTopInset } from "../lib/appInsets";

import CoachChatView from "../components/CoachChatView";
import { AiCoachPicker } from "../components/coaching/AiCoachPicker";
import { DeleteChatConfirmModal } from "../components/DeleteChatConfirmModal";
import { ProLock } from "../components/ProLock";
import { useEntitlements } from "../context/EntitlementsContext";
import { useAiCoachSelection } from "../hooks/useAiCoachSelection";
import { useHardwareBackHandler } from "../hooks/useHardwareBackHandler";
import { getProPitch } from "../lib/fitfoProContent";
import {
  generateConversationTitle,
  isDefaultChatTitle,
  makeLastMessagePreview,
  normalizeConversationTitle,
} from "../lib/coachConversationStorage";
import { F } from "../lib/fonts";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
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
  /** When set, shows a back control that returns to the hub (or other parent). */
  onBack?: () => void;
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
  onBack,
}: CoachScreenProps) {
  const posthog = usePostHog();
  const { isPro, promptUpgrade } = useEntitlements();
  const proPitch = useMemo(() => getProPitch("coach"), []);
  const theme = getTheme(themeMode);
  const accent = theme.colors.primary;
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(0);
  const tabBarScrollPad = useTabBarScrollPadding();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const {
    selection: aiCoachSelection,
    setSelection: setAiCoachSelection,
    loading: aiCoachLoading,
    hasSelection: hasAiCoachSelection,
  } = useAiCoachSelection(accessToken, isPro);

  const coachDisplayName = aiCoachSelection?.coach_name ?? "Coach";

  const openDetail = useCallback(
    (target: DetailTarget) => {
      if (!isPro) {
        promptUpgrade("coach");
        return;
      }
      if (!hasAiCoachSelection) {
        return;
      }
      setDetail(target);
    },
    [hasAiCoachSelection, isPro, promptUpgrade],
  );

  const [detail, setDetail] = useState<DetailTarget | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CoachConversation | null>(null);
  const [showCoachPicker, setShowCoachPicker] = useState(false);

  const selectedConversation = useMemo(() => {
    if (!detail || detail.kind !== "conversation") return null;
    return conversations.find((c) => c.id === detail.id) ?? null;
  }, [detail, conversations]);

  const deleteConversation = useCallback(
    (conversation: CoachConversation) => {
      onConversationsChange(conversations.filter((entry) => entry.id !== conversation.id));
      if (detail?.kind === "conversation" && detail.id === conversation.id) {
        setDetail(null);
      }
      posthog.capture("coach_chat_deleted", {
        message_count: conversation.messages.length,
        conversation_type: conversation.type,
      });
    },
    [conversations, detail, onConversationsChange, posthog],
  );

  const confirmDeleteConversation = useCallback((conversation: CoachConversation) => {
    setPendingDelete(conversation);
  }, []);

  const handleConfirmDelete = useCallback(() => {
    if (!pendingDelete) return;
    deleteConversation(pendingDelete);
    setPendingDelete(null);
  }, [deleteConversation, pendingDelete]);

  useHardwareBackHandler(() => {
    if (detail && isPro) {
      setDetail(null);
      return true;
    }
    if (onBack) {
      onBack();
      return true;
    }
    return false;
  });

  const handleNewChat = useCallback(() => {
    if (!isPro) {
      promptUpgrade("coach");
      return;
    }
    if (!hasAiCoachSelection) {
      return;
    }
    const id = `general-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const newConv: CoachConversation = {
      id,
      title: "New chat",
      lastMessagePreview: "",
      updatedAt: now,
      messages: [],
      type: "general",
    };
    onConversationsChange([newConv, ...conversations]);
    posthog.capture("coach_new_chat_started");
    openDetail({ kind: "conversation", id });
  }, [conversations, hasAiCoachSelection, isPro, onConversationsChange, openDetail, posthog, promptUpgrade]);

  const handleMessagesChange: Dispatch<SetStateAction<CoachChatMessage[]>> = useCallback(
    (update: SetStateAction<CoachChatMessage[]>) => {
      if (!detail || detail.kind !== "conversation") return;
      const convId = detail.id;
      const conv = conversations.find((c) => c.id === convId);
      if (!conv) return;
      const prevMessages = conv.messages;
      const nextMessages =
        typeof update === "function"
          ? (update as (prev: CoachChatMessage[]) => CoachChatMessage[])(prevMessages)
          : update;
      const updatedAt = new Date().toISOString();
      const title =
        isDefaultChatTitle(conv.title) && nextMessages.length > 0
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
  if (detail && isPro && hasAiCoachSelection) {
    const isActiveWorkout = detail.kind === "active_workout";
    const detailMessages = isActiveWorkout
      ? (activeWorkoutMessages ?? [])
      : (selectedConversation?.messages ?? []);
    const detailTitle = isActiveWorkout
      ? "Active Workout"
      : normalizeConversationTitle(selectedConversation?.title ?? "Coach");
    const detailSetMessages = isActiveWorkout
      ? (onActiveWorkoutMessagesChange ?? (() => {}))
      : handleMessagesChange;

    return (
      <View style={[styles.screen, { paddingTop: topInset }]}>
        <View style={styles.detailHeader}>
          <Pressable
            onPress={() => setDetail(null)}
            hitSlop={12}
            style={({ pressed }) => [styles.headerIconButton, pressed && styles.headerIconButtonPressed]}
            accessibilityLabel="Back to chats"
            accessibilityRole="button"
          >
            <Ionicons name="chevron-back" size={22} color={theme.colors.textPrimary} />
          </Pressable>
          <Text style={styles.detailTitle} numberOfLines={1}>
            {detailTitle}
          </Text>
          <View style={styles.headerIconButton} />
        </View>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.flex}
        >
          <CoachChatView
            workout={null}
            messages={detailMessages}
            setMessages={detailSetMessages}
            isActive
            themeMode={themeMode}
            userId={userId}
            accessToken={accessToken}
            coachName={coachDisplayName}
            onOpenSuggestFeatures={onOpenSuggestFeatures}
            composerBottomInsetOverride={tabBarScrollPad}
          />
        </KeyboardAvoidingView>
      </View>
    );
  }

  // --- List view ---
  const hasActiveWorkout =
    activeWorkoutMessages !== null && activeWorkoutMessages.length > 0;

  return (
    <View style={styles.screen}>
      <View style={[styles.flex, { paddingTop: topInset }]}>
      <View style={styles.navHeader}>
        {onBack ? (
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onBack}
            style={styles.navSideButton}
          >
            <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
          </Pressable>
        ) : (
          <View style={styles.navSideButton} />
        )}
        <Text style={styles.navTitle}>
          {hasAiCoachSelection ? coachDisplayName : "Coach"}
        </Text>
        <Pressable
          accessibilityLabel={hasAiCoachSelection ? "New chat" : "Pick AI coach"}
          accessibilityRole="button"
          hitSlop={10}
          onPress={hasAiCoachSelection ? handleNewChat : undefined}
          style={({ pressed }) => [
            styles.navSideButton,
            pressed && hasAiCoachSelection && styles.navSideButtonPressed,
          ]}
        >
          {hasAiCoachSelection ? (
            <Ionicons color={accent} name="create-outline" size={22} />
          ) : (
            <View style={styles.navSideButton} />
          )}
        </Pressable>
      </View>

      <ProLock
        locked={!isPro}
        minHeight={420}
        overlayPosition="top"
        onUnlock={() => promptUpgrade("coach")}
        subtitle={proPitch.subtitle}
        themeMode={themeMode}
        title={proPitch.title}
      >
      {isPro && aiCoachLoading ? (
        <View style={styles.selectionLoading}>
          <ActivityIndicator color={accent} size="small" />
        </View>
      ) : isPro && (!hasAiCoachSelection || showCoachPicker) ? (
        <AiCoachPicker
          accessToken={accessToken}
          currentSelection={aiCoachSelection}
          themeMode={themeMode}
          onSelected={(next) => {
            setAiCoachSelection(next);
            setShowCoachPicker(false);
            posthog.capture("ai_coach_selected", {
              coach_id: next.coach_id,
              creator_id: next.creator_id,
              coach_name: next.coach_name,
            });
          }}
        />
      ) : (
      <FlatList
        data={conversations}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + 100 },
        ]}
        ListHeaderComponent={
          <>
            {aiCoachSelection?.can_switch ? (
              <Pressable
                onPress={() => setShowCoachPicker(true)}
                style={({ pressed }) => [styles.switchCoachRow, pressed && styles.rowPressed]}
              >
                <Ionicons color={accent} name="swap-horizontal" size={16} />
                <Text style={styles.switchCoachText}>Switch coach</Text>
              </Pressable>
            ) : null}
            {hasActiveWorkout ? (
            <Pressable
              onPress={() => openDetail({ kind: "active_workout" })}
              style={({ pressed }) => [styles.activeRow, pressed && styles.rowPressed]}
            >
              <View style={styles.activeRowLeft}>
                <View style={styles.activeDot} />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>Active Workout</Text>
                  <Text style={styles.rowPreview} numberOfLines={1}>
                    {makeLastMessagePreview(activeWorkoutMessages ?? [])}
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.textMuted} />
            </Pressable>
            ) : null}
          </>
        }
        renderItem={({ item }) => {
          const title = normalizeConversationTitle(item.title);
          return (
            <View style={styles.row}>
              <Pressable
                onPress={() => openDetail({ kind: "conversation", id: item.id })}
                style={({ pressed }) => [styles.rowMain, pressed && styles.rowPressed]}
                accessibilityRole="button"
                accessibilityLabel={`Open ${title}`}
              >
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {title}
                  </Text>
                  <Text style={styles.rowPreview} numberOfLines={1}>
                    {item.lastMessagePreview || "No messages yet"}
                  </Text>
                </View>
              </Pressable>
              <Pressable
                onPress={() => confirmDeleteConversation(item)}
                hitSlop={8}
                style={({ pressed }) => [styles.deleteBtn, pressed && styles.rowPressed]}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${title}`}
              >
                <Ionicons
                  color={theme.colors.textMuted}
                  name="trash-outline"
                  size={18}
                />
              </Pressable>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.textMuted} />
            </View>
          );
        }}
        ListEmptyComponent={
          !hasActiveWorkout ? (
            <View style={styles.emptyState}>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.88}
                numberOfLines={1}
                style={styles.emptySub}
              >
                Training advice with your history and goals built in.
              </Text>
              <Text style={styles.emptyHint}>Tap + to start.</Text>
            </View>
          ) : null
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
      />
      )}
      </ProLock>
      </View>

      <DeleteChatConfirmModal
        chatTitle={
          pendingDelete ? normalizeConversationTitle(pendingDelete.title) : null
        }
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        themeMode={themeMode}
        visible={pendingDelete != null}
      />
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    flex: { flex: 1 },
    selectionLoading: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      minHeight: 240,
    },
    switchCoachRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 4,
      marginBottom: 4,
    },
    switchCoachText: {
      fontFamily: F.medium,
      fontSize: 14,
      color: colors.primary,
    },
    navHeader: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 8,
    },
    navSideButton: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    navSideButtonPressed: { opacity: 0.7 },
    navTitle: {
      flex: 1,
      textAlign: "center",
      color: colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.3,
    },
    listContent: { paddingHorizontal: 0 },
    activeRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingVertical: 14,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.02)",
      marginBottom: 8,
    },
    activeRowLeft: {
      flexDirection: "row",
      alignItems: "center",
      flex: 1,
      gap: 12,
      minWidth: 0,
    },
    activeDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.success,
      flexShrink: 0,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 20,
      paddingVertical: 14,
      gap: 8,
    },
    rowMain: {
      flex: 1,
      minWidth: 0,
    },
    deleteBtn: {
      width: 34,
      height: 34,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 17,
    },
    rowPressed: { opacity: 0.7 },
    rowTexts: { flex: 1, minWidth: 0, gap: 3 },
    rowTitle: {
      color: colors.textPrimary,
      fontSize: 15,
      fontFamily: F.semiBold,
      letterSpacing: -0.1,
    },
    rowPreview: {
      color: colors.textSecondary,
      fontSize: 13,
      fontFamily: F.regular,
    },
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderSoft,
      marginLeft: 20,
    },
    emptyState: {
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 28,
      paddingTop: 40,
    },
    emptySub: {
      color: colors.textSecondary,
      fontSize: 14,
      fontFamily: F.regular,
      lineHeight: 18,
      width: "100%",
      textAlign: "center",
    },
    emptyHint: {
      color: colors.textMuted,
      fontSize: 13,
      fontFamily: F.medium,
      lineHeight: 18,
      marginTop: 4,
      textAlign: "center",
    },
    detailHeader: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 8,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderSoft,
    },
    headerIconButton: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.medium,
    },
    headerIconButtonPressed: { opacity: 0.6 },
    detailTitle: {
      flex: 1,
      color: colors.textPrimary,
      fontSize: 16,
      fontFamily: F.bold,
      letterSpacing: -0.2,
      textAlign: "center",
    },
  });
}
