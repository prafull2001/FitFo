import { useMemo, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import type { WorkoutGroupParticipant, WorkoutGroupResponse } from "../../types";

const C = darkColors;

function participantLabel(participant: WorkoutGroupParticipant): string {
  if (participant.username?.trim()) {
    return `@${participant.username.replace(/^@/, "")}`;
  }
  return participant.full_name?.trim() || "Athlete";
}

function ParticipantRow({
  participant,
  expanded,
  onToggle,
}: {
  participant: WorkoutGroupParticipant;
  expanded: boolean;
  onToggle: () => void;
}) {
  const total = participant.total_set_count ?? 0;
  const done = participant.completed_set_count ?? 0;
  const progress = total > 0 ? done / total : 0;
  const detail =
    participant.current_exercise_name && participant.current_set_number
      ? `${participant.current_exercise_name} · Set ${participant.current_set_number}`
      : total > 0
        ? `${done}/${total} sets`
        : "Getting started";

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onToggle}
      style={({ pressed }) => [
        styles.participantCard,
        expanded ? styles.participantCardExpanded : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.participantHeader}>
        {participant.avatar_url ? (
          <Image source={{ uri: participant.avatar_url }} style={styles.avatar} />
        ) : (
          <View style={styles.avatarFallback}>
            <Ionicons color={C.textMuted} name="person" size={14} />
          </View>
        )}
        <View style={styles.participantCopy}>
          <Text numberOfLines={1} style={styles.participantName} translate={false}>
            {participantLabel(participant)}
            {participant.is_host ? " · Host" : ""}
            {participant.is_paused ? " · Paused" : ""}
          </Text>
          <View style={styles.progressTrack}>
            <View
              style={[styles.progressFill, { width: `${Math.max(0, Math.min(progress, 1)) * 100}%` }]}
            />
          </View>
        </View>
      </View>
      {expanded ? (
        <Text numberOfLines={2} style={styles.participantDetail} translate={false}>
          {detail}
        </Text>
      ) : (
        <Text numberOfLines={1} style={styles.participantHint} translate={false}>
          {detail}
        </Text>
      )}
    </Pressable>
  );
}

export function WorkoutGroupPanel({
  group,
  viewerUserId = null,
  onSendMessage,
  isSending = false,
  bottomInset = 0,
}: {
  group: WorkoutGroupResponse | null;
  viewerUserId?: string | null;
  onSendMessage: (body: string) => Promise<void>;
  isSending?: boolean;
  bottomInset?: number;
}) {
  const insets = useSafeAreaInsets();
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [chatVisible, setChatVisible] = useState(false);
  const [draft, setDraft] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);

  const participants = useMemo(
    () => group?.participants ?? [],
    [group?.participants],
  );

  if (!group || participants.length === 0) {
    return null;
  }

  const handleSend = async () => {
    const body = draft.trim();
    if (!body) {
      return;
    }
    setChatError(null);
    try {
      await onSendMessage(body);
      setDraft("");
    } catch (error) {
      setChatError(
        error instanceof Error ? error.message : "Unable to send message.",
      );
    }
  };

  return (
    <>
      <View style={styles.stripWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.stripContent}
        >
          {participants.map((participant) => (
            <ParticipantRow
              key={participant.user_id}
              expanded={expandedUserId === participant.user_id}
              onToggle={() =>
                setExpandedUserId((current) =>
                  current === participant.user_id ? null : participant.user_id,
                )
              }
              participant={participant}
            />
          ))}
        </ScrollView>
      </View>

      <Pressable
        accessibilityLabel="Open group chat"
        accessibilityRole="button"
        onPress={() => setChatVisible(true)}
        style={[
          styles.chatFab,
          { bottom: Math.max(bottomInset, insets.bottom) + 16 },
        ]}
      >
        <Ionicons color="#FFFFFF" name="chatbubble-ellipses" size={22} />
      </Pressable>

      <FitFoModal
        animationType="slide"
        onRequestClose={() => setChatVisible(false)}
        transparent
        visible={chatVisible}
      >
        <View style={styles.chatBackdrop}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setChatVisible(false)}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.chatSheet, { paddingBottom: Math.max(insets.bottom, 12) }]}>
            <View style={styles.chatHandle} />
            <Text style={styles.chatTitle}>Workout chat</Text>
            <ScrollView contentContainerStyle={styles.chatMessages}>
              {(group.messages ?? []).length === 0 ? (
                <Text style={styles.chatEmpty}>Say hi to your training crew.</Text>
              ) : (
                group.messages.map((message) => {
                  const mine = viewerUserId != null && message.user_id === viewerUserId;
                  const label =
                    message.username?.trim()
                      ? `@${message.username.replace(/^@/, "")}`
                      : message.full_name?.trim() || "Friend";
                  return (
                    <View
                      key={message.id}
                      style={[styles.chatBubble, mine ? styles.chatBubbleMine : null]}
                    >
                      {!mine ? (
                        <Text style={styles.chatAuthor} translate={false}>
                          {label}
                        </Text>
                      ) : null}
                      <Text style={styles.chatBody} translate={false}>
                        {message.body}
                      </Text>
                    </View>
                  );
                })
              )}
            </ScrollView>
            {chatError ? <Text style={styles.chatError}>{chatError}</Text> : null}
            <View style={styles.chatComposer}>
              <TextInput
                editable={!isSending}
                onChangeText={setDraft}
                placeholder="Message your crew"
                placeholderTextColor={C.textMuted}
                style={styles.chatInput}
                value={draft}
              />
              <Pressable
                accessibilityLabel="Send message"
                accessibilityRole="button"
                disabled={isSending || !draft.trim()}
                onPress={() => void handleSend()}
                style={({ pressed }) => [
                  styles.chatSend,
                  pressed ? styles.pressed : null,
                  isSending || !draft.trim() ? styles.chatSendDisabled : null,
                ]}
              >
                <Ionicons color="#FFFFFF" name="send" size={16} />
              </Pressable>
            </View>
          </View>
        </View>
      </FitFoModal>
    </>
  );
}

const styles = StyleSheet.create({
  stripWrap: {
    borderBottomWidth: 1,
    borderBottomColor: C.borderSoft,
    backgroundColor: "rgba(18, 18, 20, 0.96)",
  },
  stripContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  participantCard: {
    width: 168,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  participantCardExpanded: {
    borderColor: C.primary,
    backgroundColor: "rgba(255, 111, 34, 0.08)",
  },
  participantHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  avatarFallback: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.surface,
  },
  participantCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  participantName: {
    fontFamily: F.bold,
    fontSize: 11,
    color: C.textPrimary,
  },
  progressTrack: {
    height: 4,
    borderRadius: 999,
    backgroundColor: C.surface,
    overflow: "hidden",
  },
  progressFill: {
    height: 4,
    borderRadius: 999,
    backgroundColor: C.primary,
  },
  participantHint: {
    fontFamily: F.medium,
    fontSize: 10,
    color: C.textMuted,
  },
  participantDetail: {
    fontFamily: F.bold,
    fontSize: 11,
    color: C.primary,
  },
  chatFab: {
    position: "absolute",
    right: 16,
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.primary,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
    zIndex: 20,
  },
  chatBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  chatSheet: {
    maxHeight: "72%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: C.background,
    borderTopWidth: 1,
    borderColor: C.borderSoft,
    paddingTop: 10,
    paddingHorizontal: 16,
    gap: 10,
  },
  chatHandle: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: C.borderSoft,
  },
  chatTitle: {
    fontFamily: F.bold,
    fontSize: 18,
    color: C.textPrimary,
  },
  chatMessages: {
    gap: 8,
    paddingBottom: 8,
  },
  chatEmpty: {
    fontFamily: F.medium,
    fontSize: 14,
    color: C.textMuted,
  },
  chatBubble: {
    alignSelf: "flex-start",
    maxWidth: "86%",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: C.surfaceMuted,
    gap: 2,
  },
  chatBubbleMine: {
    alignSelf: "flex-end",
    backgroundColor: "rgba(255, 111, 34, 0.18)",
  },
  chatAuthor: {
    fontFamily: F.bold,
    fontSize: 11,
    color: C.textMuted,
  },
  chatBody: {
    fontFamily: F.medium,
    fontSize: 14,
    color: C.textPrimary,
  },
  chatComposer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 4,
  },
  chatInput: {
    flex: 1,
    minHeight: 42,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderSoft,
    paddingHorizontal: 12,
    fontFamily: F.medium,
    fontSize: 15,
    color: C.textPrimary,
    backgroundColor: C.surface,
  },
  chatSend: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.primary,
  },
  chatSendDisabled: {
    opacity: 0.45,
  },
  chatError: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.error,
  },
  pressed: {
    opacity: 0.88,
  },
});
