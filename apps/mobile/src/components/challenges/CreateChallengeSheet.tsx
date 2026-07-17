import { useEffect, useMemo, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { ChallengeExercisePickerSheet } from "./ChallengeExercisePickerSheet";
import { useEntitlements } from "../../context/EntitlementsContext";
import { CHALLENGE_PRESETS, challengeModeLabel } from "../../lib/challenges";
import { getTheme, type ThemeMode } from "../../theme";
import type {
  ChallengeCreateRequest,
  ChallengeLogicMode,
  ChallengeMetricType,
  FriendEntry,
} from "../../types";

interface CreateChallengeSheetProps {
  visible: boolean;
  onDismiss: () => void;
  friends: FriendEntry[];
  canCreate: boolean;
  hostedCount: number;
  createLimit: number | null;
  isSubmitting?: boolean;
  onSubmit: (body: ChallengeCreateRequest) => Promise<void>;
  /** Preselect one friend when opened from their profile's "Challenge" button. */
  preselectedFriendId?: string | null;
  themeMode?: ThemeMode;
}

const DURATIONS: { key: string; label: string; days: number | null }[] = [
  { key: "none", label: "No deadline", days: null },
  { key: "7", label: "1 week", days: 7 },
  { key: "30", label: "1 month", days: 30 },
  { key: "custom", label: "Custom", days: null },
];

export function CreateChallengeSheet({
  visible,
  onDismiss,
  friends,
  canCreate,
  hostedCount,
  createLimit,
  isSubmitting = false,
  onSubmit,
  preselectedFriendId = null,
  themeMode = "light",
}: CreateChallengeSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, insets.bottom);
  const { promptUpgrade } = useEntitlements();

  const [presetKey, setPresetKey] = useState(CHALLENGE_PRESETS[0].key);
  const [title, setTitle] = useState("");
  const [exercises, setExercises] = useState<string[]>([]);
  const [anyExercise, setAnyExercise] = useState(false);
  const [targetValue, setTargetValue] = useState("");
  const [durationKey, setDurationKey] = useState("none");
  const [customDays, setCustomDays] = useState("");
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preset = useMemo(
    () => CHALLENGE_PRESETS.find((p) => p.key === presetKey) ?? CHALLENGE_PRESETS[0],
    [presetKey],
  );
  const isExerciseMetric =
    preset.metricType === "exercise_pr" || preset.metricType === "total_volume";
  const anyLabel =
    preset.metricType === "total_volume" ? "All exercises" : "Any exercise";

  // Reset the whole form each time the sheet opens (predictable + no stale state).
  useEffect(() => {
    if (visible) {
      const first = CHALLENGE_PRESETS[0];
      setPresetKey(first.key);
      setExercises(first.targetExercises ?? []);
      setAnyExercise(false);
      setTargetValue(first.targetValue != null ? String(first.targetValue) : "");
      setTitle("");
      setDurationKey("none");
      setCustomDays("");
      setVerificationRequired(false);
      setSelectedIds(preselectedFriendId ? [preselectedFriendId] : []);
      setError(null);
    }
  }, [visible, preselectedFriendId]);

  const remaining =
    createLimit == null ? null : Math.max(0, createLimit - hostedCount);

  const toggleFriend = (userId: string) => {
    setSelectedIds((cur) =>
      cur.includes(userId) ? cur.filter((id) => id !== userId) : [...cur, userId],
    );
  };

  const applyPreset = (key: string) => {
    const p = CHALLENGE_PRESETS.find((x) => x.key === key);
    setPresetKey(key);
    if (p) {
      const presetExercises = p.targetExercises ?? [];
      setExercises(presetExercises);
      // total_volume with no preset exercises starts as "all"; PR presets start specific.
      setAnyExercise(p.metricType !== "workout_count" && presetExercises.length === 0);
      setTargetValue(p.targetValue != null ? String(p.targetValue) : "");
    }
  };

  const addExercise = (name: string) => {
    setExercises((cur) => (cur.includes(name) ? cur : [...cur, name]));
  };

  const handleSubmit = async () => {
    if (!canCreate) {
      promptUpgrade("friend_challenges");
      return;
    }
    if (selectedIds.length === 0) {
      setError("Pick at least one friend.");
      return;
    }
    const metricType: ChallengeMetricType = preset.metricType;
    const logicMode: ChallengeLogicMode = preset.logicMode;

    let targetNum: number | null = null;
    if (metricType !== "workout_count" || preset.targetValue != null) {
      const parsed = Number(targetValue);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setError("Enter a valid target.");
        return;
      }
      targetNum = parsed;
    }

    // Empty list = any/all; workout_count never tracks exercises.
    const targetExercises =
      metricType === "workout_count" || anyExercise ? [] : exercises;
    if (isExerciseMetric && !anyExercise && targetExercises.length === 0) {
      setError(`Add an exercise, or choose ${anyLabel.toLowerCase()}.`);
      return;
    }

    let endAt: string | null = null;
    if (durationKey === "custom") {
      const days = Number(customDays);
      if (!Number.isFinite(days) || days <= 0) {
        setError("Enter a valid number of days for the deadline.");
        return;
      }
      endAt = new Date(Date.now() + days * 86400000).toISOString();
    } else {
      const duration = DURATIONS.find((d) => d.key === durationKey);
      if (duration?.days != null) {
        endAt = new Date(Date.now() + duration.days * 86400000).toISOString();
      }
    }

    setError(null);
    try {
      await onSubmit({
        title: title.trim() || preset.title,
        logic_mode: logicMode,
        metric_type: metricType,
        target_exercises: targetExercises,
        target_value: targetNum,
        end_at: endAt,
        verification_required: verificationRequired,
        participant_user_ids: selectedIds,
      });
      onDismiss();
      setSelectedIds([]);
      setTitle("");
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Unable to create challenge.",
      );
    }
  };

  return (
    <FitFoModal animationType="slide" onRequestClose={onDismiss} transparent visible={visible}>
      <View style={styles.modalRoot}>
        <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" onPress={onDismiss} style={styles.backdropTap} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.topBar}>
            <Pressable
              accessibilityLabel="Back"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onDismiss}
              style={styles.backButton}
            >
              <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.eyebrow}>NEW CHALLENGE</Text>
            <Text style={styles.title}>Challenge your friends</Text>
            <Text style={styles.body}>
              {remaining == null
                ? "Pro members can create unlimited challenges."
                : `${remaining} free challenge${remaining === 1 ? "" : "s"} left to create.`}
            </Text>

            <Text style={styles.sectionLabel}>Pick a format</Text>
            <Text style={styles.sectionHint}>
              Each format is a template — set the exercise and target below.
            </Text>
            {CHALLENGE_PRESETS.map((p) => {
              const selected = p.key === presetKey;
              return (
                <Pressable
                  key={p.key}
                  onPress={() => applyPreset(p.key)}
                  style={[styles.presetCard, selected ? styles.presetCardActive : null]}
                >
                  <View style={styles.presetTop}>
                    <Text style={styles.presetTitle}>{p.title}</Text>
                    <Text style={styles.presetTag}>{challengeModeLabel(p.logicMode)}</Text>
                  </View>
                  <Text style={styles.presetBody}>{p.description}</Text>
                </Pressable>
              );
            })}

            <Text style={styles.sectionLabel}>Name (optional)</Text>
            <TextInput
              onChangeText={setTitle}
              placeholder={preset.title}
              placeholderTextColor={theme.colors.textMuted}
              style={styles.input}
              value={title}
            />

            {isExerciseMetric ? (
              <>
                <Text style={styles.sectionLabel}>Exercises</Text>
                <View style={styles.segmentRow}>
                  <Pressable
                    onPress={() => setAnyExercise(false)}
                    style={[styles.segment, !anyExercise ? styles.segmentActive : null]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        !anyExercise ? styles.segmentTextActive : null,
                      ]}
                    >
                      Specific
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setAnyExercise(true)}
                    style={[styles.segment, anyExercise ? styles.segmentActive : null]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        anyExercise ? styles.segmentTextActive : null,
                      ]}
                    >
                      {anyLabel}
                    </Text>
                  </Pressable>
                </View>
                {anyExercise ? (
                  <Text style={styles.helperText}>
                    {preset.metricType === "total_volume"
                      ? "Every logged set counts toward the goal."
                      : "Your best lift on any exercise counts."}
                  </Text>
                ) : (
                  <View style={styles.exerciseWrap}>
                    {exercises.map((name) => (
                      <View key={name} style={styles.exerciseChip}>
                        <Text style={styles.exerciseChipText}>{name}</Text>
                        <Pressable
                          hitSlop={8}
                          onPress={() =>
                            setExercises((cur) => cur.filter((n) => n !== name))
                          }
                        >
                          <Ionicons color={theme.colors.textMuted} name="close" size={15} />
                        </Pressable>
                      </View>
                    ))}
                    <Pressable
                      onPress={() => setPickerVisible(true)}
                      style={styles.addExerciseBtn}
                    >
                      <Ionicons color={theme.colors.primary} name="add" size={18} />
                      <Text style={styles.addExerciseText}>
                        {exercises.length === 0 ? "Add exercise" : "Add another"}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </>
            ) : null}

            <Text style={styles.sectionLabel}>Target</Text>
            <TextInput
              keyboardType="decimal-pad"
              onChangeText={setTargetValue}
              placeholder={preset.targetValue != null ? String(preset.targetValue) : "e.g. 50"}
              placeholderTextColor={theme.colors.textMuted}
              style={styles.input}
              value={targetValue}
            />

            <Text style={styles.sectionLabel}>Time limit</Text>
            <View style={styles.durationRow}>
              {DURATIONS.map((d) => {
                const selected = d.key === durationKey;
                return (
                  <Pressable
                    key={d.key}
                    onPress={() => setDurationKey(d.key)}
                    style={[styles.durationChip, selected ? styles.durationChipActive : null]}
                  >
                    <Text
                      style={[
                        styles.durationText,
                        selected ? styles.durationTextActive : null,
                      ]}
                    >
                      {d.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {durationKey === "custom" ? (
              <View style={styles.customDaysRow}>
                <TextInput
                  keyboardType="number-pad"
                  onChangeText={setCustomDays}
                  placeholder="30"
                  placeholderTextColor={theme.colors.textMuted}
                  style={[styles.input, styles.customDaysInput]}
                  value={customDays}
                />
                <Text style={styles.customDaysLabel}>days from now</Text>
              </View>
            ) : null}

            <View style={styles.verifyRow}>
              <View style={styles.verifyCopy}>
                <Text style={styles.verifyTitle}>Require video/photo proof</Text>
                <Text style={styles.verifySub}>
                  Attempts need group approval (majority vote) to count.
                </Text>
              </View>
              <Switch
                onValueChange={setVerificationRequired}
                value={verificationRequired}
                trackColor={{ true: theme.colors.primary }}
              />
            </View>

            <Text style={styles.sectionLabel}>Invite friends</Text>
            <View style={styles.friendList}>
              {friends.length === 0 ? (
                <Text style={styles.emptyFriends}>Add friends from the leaderboard first.</Text>
              ) : (
                friends.map((friend) => {
                  const selected = selectedIds.includes(friend.user_id);
                  const label = friend.username?.trim()
                    ? `@${friend.username.replace(/^@/, "")}`
                    : friend.full_name?.trim() || "Friend";
                  return (
                    <Pressable
                      key={friend.user_id}
                      onPress={() => toggleFriend(friend.user_id)}
                      style={[styles.friendRow, selected ? styles.friendRowActive : null]}
                    >
                      <Text style={styles.friendRowText}>{label}</Text>
                      <Ionicons
                        color={selected ? theme.colors.primary : theme.colors.textMuted}
                        name={selected ? "checkmark-circle" : "ellipse-outline"}
                        size={20}
                      />
                    </Pressable>
                  );
                })
              )}
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <Pressable
              disabled={isSubmitting}
              onPress={() => void handleSubmit()}
              style={({ pressed }) => [
                styles.primaryButton,
                pressed ? styles.primaryButtonPressed : null,
                !canCreate ? styles.primaryButtonLocked : null,
              ]}
            >
              <Ionicons color="#FFFFFF" name={canCreate ? "flash-outline" : "lock-closed"} size={16} />
              <Text style={styles.primaryButtonText}>
                {isSubmitting
                  ? "Creating..."
                  : canCreate
                    ? "Create challenge"
                    : "Unlock with Pro"}
              </Text>
            </Pressable>
          </ScrollView>
        </View>
        </View>
        <ChallengeExercisePickerSheet
          embedded
          excludeNames={exercises}
          onDismiss={() => setPickerVisible(false)}
          onSelect={addExercise}
          themeMode={themeMode}
          visible={pickerVisible}
        />
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, bottomInset: number) =>
  StyleSheet.create({
    modalRoot: { flex: 1 },
    backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.55)" },
    backdropTap: { flex: 1 },
    sheet: {
      maxHeight: "92%",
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
      marginBottom: 8,
    },
    topBar: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingBottom: 4,
    },
    backButton: {
      alignItems: "center",
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    content: {
      paddingHorizontal: 20,
      paddingBottom: Math.max(bottomInset, 20) + 12,
      gap: 10,
    },
    eyebrow: { color: theme.colors.primary, fontSize: 11, fontWeight: "700", letterSpacing: 1 },
    title: { color: theme.colors.textPrimary, fontSize: 24, fontWeight: "700" },
    body: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 20, marginBottom: 4 },
    sectionLabel: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: "700", marginTop: 6 },
    sectionHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 17,
      marginTop: -4,
      marginBottom: 2,
    },
    presetCard: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      padding: 12,
      backgroundColor: theme.colors.surface,
      gap: 4,
    },
    presetCardActive: { borderColor: theme.colors.primary },
    presetTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
    presetTitle: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: "700", flex: 1 },
    presetTag: {
      color: theme.colors.primary,
      fontSize: 11,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    presetBody: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 18 },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 0,
      height: 48,
      color: theme.colors.textPrimary,
      fontSize: 16,
      backgroundColor: theme.colors.surface,
      textAlignVertical: "center",
    },
    segmentRow: {
      flexDirection: "row",
      gap: 6,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      padding: 4,
    },
    segment: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 9,
      borderRadius: 10,
    },
    segmentActive: { backgroundColor: theme.colors.primary },
    segmentText: { color: theme.colors.textSecondary, fontSize: 14, fontWeight: "700" },
    segmentTextActive: { color: "#FFFFFF" },
    helperText: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      paddingHorizontal: 2,
    },
    exerciseWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
    exerciseChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingLeft: 12,
      paddingRight: 8,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: `${theme.colors.primary}14`,
      borderWidth: 1,
      borderColor: theme.colors.primary,
    },
    exerciseChipText: { color: theme.colors.textPrimary, fontSize: 13, fontWeight: "700" },
    addExerciseBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderStyle: "dashed",
      backgroundColor: theme.colors.surface,
    },
    addExerciseText: { color: theme.colors.primary, fontSize: 13, fontWeight: "700" },
    customDaysRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8 },
    customDaysInput: { flex: 0, width: 90, textAlign: "center" },
    customDaysLabel: { color: theme.colors.textSecondary, fontSize: 14 },
    durationRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    durationChip: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
      backgroundColor: theme.colors.surface,
    },
    durationChipActive: { borderColor: theme.colors.primary, backgroundColor: `${theme.colors.primary}14` },
    durationText: { color: theme.colors.textSecondary, fontSize: 13, fontWeight: "600" },
    durationTextActive: { color: theme.colors.primary },
    verifyRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 8,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      padding: 12,
      backgroundColor: theme.colors.surface,
    },
    verifyCopy: { flex: 1, gap: 2 },
    verifyTitle: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: "700" },
    verifySub: { color: theme.colors.textSecondary, fontSize: 12, lineHeight: 16 },
    friendList: { gap: 8 },
    emptyFriends: { color: theme.colors.textMuted, fontSize: 13 },
    friendRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: theme.colors.surface,
    },
    friendRowActive: { borderColor: theme.colors.primary, backgroundColor: `${theme.colors.primary}10` },
    friendRowText: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: "600" },
    error: { color: theme.colors.error, fontSize: 13 },
    primaryButton: {
      marginTop: 8,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      paddingVertical: 14,
    },
    primaryButtonPressed: { opacity: 0.9 },
    primaryButtonLocked: { opacity: 0.85 },
    primaryButtonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  });
