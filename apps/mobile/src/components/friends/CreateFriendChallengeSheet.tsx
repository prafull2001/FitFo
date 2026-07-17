import { useMemo, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { useEntitlements } from "../../context/EntitlementsContext";
import { CHALLENGE_PRESETS } from "../../lib/friendChallenges";
import { remainingFriendChallengeSends } from "../../lib/freemium";
import { getTheme, type ThemeMode } from "../../theme";
import type {
  FriendChallengeCreateRequest,
  FriendChallengeType,
  FriendEntry,
} from "../../types";

interface CreateFriendChallengeSheetProps {
  visible: boolean;
  onDismiss: () => void;
  friends: FriendEntry[];
  sentCount: number;
  canSendMore: boolean;
  isSubmitting?: boolean;
  onSubmit: (body: FriendChallengeCreateRequest) => Promise<void>;
  preselectedFriendId?: string | null;
  themeMode?: ThemeMode;
}

export function CreateFriendChallengeSheet({
  visible,
  onDismiss,
  friends,
  sentCount,
  canSendMore,
  isSubmitting = false,
  onSubmit,
  preselectedFriendId = null,
  themeMode = "light",
}: CreateFriendChallengeSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, insets.bottom);
  const { isPro, promptUpgrade } = useEntitlements();

  const [friendId, setFriendId] = useState<string | null>(preselectedFriendId);
  const [selectedType, setSelectedType] = useState<FriendChallengeType>(
    "workout_count_week",
  );
  const [exerciseName, setExerciseName] = useState("Bench Press");
  const [targetWeight, setTargetWeight] = useState("225");
  const [targetPercent, setTargetPercent] = useState("25");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  const remainingSends = remainingFriendChallengeSends({ sentCount, isPro });

  const presets = useMemo(
    () =>
      CHALLENGE_PRESETS.map((preset) => ({
        ...preset,
        key: `${preset.type}-${preset.label}`,
      })),
    [],
  );

  const applyPreset = (preset: (typeof CHALLENGE_PRESETS)[number]) => {
    setSelectedType(preset.type);
    if (preset.exerciseName) {
      setExerciseName(preset.exerciseName);
    }
    if (preset.targetWeightLbs != null) {
      setTargetWeight(String(preset.targetWeightLbs));
    }
    if (preset.targetPercentIncrease != null) {
      setTargetPercent(String(preset.targetPercentIncrease));
    }
  };

  const handleSubmit = async () => {
    if (!canSendMore) {
      promptUpgrade("friend_challenges");
      return;
    }
    if (!friendId) {
      setError("Pick a friend to challenge.");
      return;
    }

    const body: FriendChallengeCreateRequest = {
      challenged_user_id: friendId,
      challenge_type: selectedType,
      message: message.trim() || null,
    };

    if (selectedType !== "workout_count_week") {
      body.exercise_name = exerciseName.trim() || null;
    }
    if (selectedType === "exercise_weight") {
      const weight = Number(targetWeight);
      if (!Number.isFinite(weight) || weight <= 0) {
        setError("Enter a valid target weight.");
        return;
      }
      body.target_weight_lbs = weight;
    }
    if (selectedType === "exercise_pr_percent") {
      const percent = Number(targetPercent);
      if (!Number.isFinite(percent) || percent <= 0) {
        setError("Enter a valid PR percentage.");
        return;
      }
      body.target_percent_increase = percent;
    }

    setError(null);
    try {
      await onSubmit(body);
      onDismiss();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Unable to send challenge.",
      );
    }
  };

  return (
    <FitFoModal animationType="slide" onRequestClose={onDismiss} transparent visible={visible}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close"
          accessibilityRole="button"
          onPress={onDismiss}
          style={styles.backdropTap}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />

          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.eyebrow}>FRIEND CHALLENGE</Text>
              <Text style={styles.title}>Challenge a friend</Text>
            </View>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onDismiss}
              style={({ pressed }) => [
                styles.closeButton,
                pressed ? styles.closeButtonPressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textSecondary} name="close" size={20} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
          >
            <Text style={styles.body}>
              {remainingSends == null
                ? "Pro members can send unlimited challenges."
                : `${remainingSends} free challenge${remainingSends === 1 ? "" : "s"} left to send.`}
            </Text>

            <Text style={styles.sectionLabel}>Friend</Text>
            <View style={styles.friendList}>
              {friends.length === 0 ? (
                <Text style={styles.emptyFriends}>Add friends from the leaderboard first.</Text>
              ) : (
                friends.map((friend) => {
                  const selected = friendId === friend.user_id;
                  const label =
                    friend.username?.trim()
                      ? `@${friend.username.replace(/^@/, "")}`
                      : friend.full_name?.trim() || "Friend";
                  return (
                    <Pressable
                      key={friend.user_id}
                      onPress={() => setFriendId(friend.user_id)}
                      style={[styles.friendChip, selected ? styles.friendChipActive : null]}
                    >
                      <Text
                        style={[
                          styles.friendChipText,
                          selected ? styles.friendChipTextActive : null,
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>

            <Text style={styles.sectionLabel}>Challenge type</Text>
            <View style={styles.presetList}>
              {presets.map((preset) => {
                const selected =
                  preset.type === selectedType &&
                  (preset.type === "workout_count_week" ||
                    preset.exerciseName === exerciseName);
                return (
                  <Pressable
                    key={preset.key}
                    onPress={() => applyPreset(preset)}
                    style={[styles.presetCard, selected ? styles.presetCardActive : null]}
                  >
                    <View style={styles.presetTextWrap}>
                      <Text style={styles.presetTitle}>{preset.label}</Text>
                      <Text style={styles.presetBody}>{preset.description}</Text>
                    </View>
                    <View
                      style={[styles.radio, selected ? styles.radioActive : null]}
                    >
                      {selected ? (
                        <Ionicons color="#FFFFFF" name="checkmark" size={13} />
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {selectedType !== "workout_count_week" ? (
              <>
                <Text style={styles.sectionLabel}>Exercise</Text>
                <TextInput
                  onChangeText={setExerciseName}
                  placeholder="Bench Press"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.input}
                  value={exerciseName}
                />
              </>
            ) : null}

            {selectedType === "exercise_weight" ? (
              <>
                <Text style={styles.sectionLabel}>Target weight (lbs)</Text>
                <TextInput
                  keyboardType="decimal-pad"
                  onChangeText={setTargetWeight}
                  placeholder="225"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.input}
                  value={targetWeight}
                />
              </>
            ) : null}

            {selectedType === "exercise_pr_percent" ? (
              <>
                <Text style={styles.sectionLabel}>PR increase (%)</Text>
                <TextInput
                  keyboardType="decimal-pad"
                  onChangeText={setTargetPercent}
                  placeholder="25"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.input}
                  value={targetPercent}
                />
              </>
            ) : null}

            <Text style={styles.sectionLabel}>Message (optional)</Text>
            <TextInput
              onChangeText={setMessage}
              placeholder="Let's go!"
              placeholderTextColor={theme.colors.textMuted}
              style={styles.input}
              value={message}
            />

            {error ? <Text style={styles.error}>{error}</Text> : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              disabled={isSubmitting}
              onPress={() => void handleSubmit()}
              style={({ pressed }) => [
                styles.primaryButton,
                pressed ? styles.primaryButtonPressed : null,
                !canSendMore ? styles.primaryButtonLocked : null,
              ]}
            >
              <Ionicons color="#FFFFFF" name={canSendMore ? "flash" : "lock-closed"} size={16} />
              <Text style={styles.primaryButtonText}>
                {isSubmitting
                  ? "Sending..."
                  : canSendMore
                    ? "Send challenge"
                    : "Unlock with Pro"}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  bottomInset: number,
) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    backdropTap: { flex: 1 },
    sheet: {
      maxHeight: "90%",
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: theme.colors.background,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      width: 42,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 12,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
      gap: 12,
    },
    headerText: {
      flex: 1,
      gap: 4,
    },
    closeButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
    },
    closeButtonPressed: { opacity: 0.7 },
    scroll: {
      flexShrink: 1,
    },
    content: {
      paddingHorizontal: 20,
      paddingTop: 14,
      paddingBottom: 16,
      gap: 10,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontWeight: "700",
      letterSpacing: -0.3,
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
    },
    sectionLabel: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontWeight: "700",
      letterSpacing: -0.1,
      marginTop: 8,
    },
    friendList: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    emptyFriends: {
      color: theme.colors.textMuted,
      fontSize: 13,
    },
    friendChip: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: theme.colors.surface,
    },
    friendChipActive: {
      borderColor: theme.colors.primary,
      backgroundColor: `${theme.colors.primary}14`,
    },
    friendChipText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontWeight: "600",
    },
    friendChipTextActive: {
      color: theme.colors.primary,
    },
    presetList: {
      gap: 8,
    },
    presetCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      padding: 14,
      backgroundColor: theme.colors.surface,
    },
    presetCardActive: {
      borderColor: theme.colors.primary,
      backgroundColor: `${theme.colors.primary}12`,
    },
    presetTextWrap: {
      flex: 1,
      gap: 3,
    },
    presetTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontWeight: "700",
    },
    presetBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
    },
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    radioActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.primary,
    },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: theme.colors.textPrimary,
      fontSize: 16,
      backgroundColor: theme.colors.surface,
    },
    error: {
      color: theme.colors.error,
      fontSize: 13,
    },
    footer: {
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: Math.max(bottomInset, 16),
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    primaryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      paddingVertical: 15,
    },
    primaryButtonPressed: { opacity: 0.9 },
    primaryButtonLocked: { opacity: 0.85 },
    primaryButtonText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontWeight: "700",
    },
  });
