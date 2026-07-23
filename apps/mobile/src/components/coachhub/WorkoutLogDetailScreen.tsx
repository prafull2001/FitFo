import { useCallback, useEffect, useState } from "react";
import {
  validateLiftWeightLbs,
} from "../../lib/liftWeightLimits";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  getCoachingWorkoutLogs,
  updateCoachingWorkoutLog,
  type CoachingWorkoutLogEntry,
} from "../../lib/api";
import { HubScreenHeader } from "./HubScreenHeader";

interface WorkoutLogDetailScreenProps {
  accessToken: string;
  sessionId: string;
  themeMode: ThemeMode;
  onBack: () => void;
}

interface DraftState {
  weight: string;
  reps: string;
  saving: boolean;
  error: string | null;
}

function draftFromLog(log: CoachingWorkoutLogEntry): DraftState {
  return {
    weight: log.weight_lbs != null ? String(log.weight_lbs) : "",
    reps: log.reps != null ? String(log.reps) : "",
    saving: false,
    error: null,
  };
}

/**
 * Lets a coaching client self-edit a logged set's weight/reps after
 * submission (e.g. fixing a typo'd 495lb squat that should read 395lb).
 * Edits are audit-logged server-side (original_* + edited_at) so the coach
 * dashboard can still see what changed.
 */
export function WorkoutLogDetailScreen({
  accessToken,
  sessionId,
  themeMode,
  onBack,
}: WorkoutLogDetailScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const insets = useSafeAreaInsets();
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;

  const [logs, setLogs] = useState<CoachingWorkoutLogEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { logs: fetched } = await getCoachingWorkoutLogs(accessToken, sessionId);
      setLogs(fetched);
      const nextDrafts: Record<string, DraftState> = {};
      for (const log of fetched) {
        nextDrafts[log.id] = draftFromLog(log);
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Couldn't load logged sets.",
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const updateDraft = (logId: string, patch: Partial<DraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [logId]: { ...prev[logId], ...patch },
    }));
  };

  const saveLog = async (log: CoachingWorkoutLogEntry) => {
    const draft = drafts[log.id];
    if (!draft) return;

    const currentWeight = log.weight_lbs != null ? String(log.weight_lbs) : "";
    const currentReps = log.reps != null ? String(log.reps) : "";

    // This endpoint can only set a new value, not clear one. If the client
    // empties a field and taps away, snap it back to the last known value
    // instead of leaving a blank box that looks like the edit vanished.
    const effectiveWeight = draft.weight.trim() || currentWeight;
    const effectiveReps = draft.reps.trim() || currentReps;
    if (effectiveWeight !== draft.weight || effectiveReps !== draft.reps) {
      updateDraft(log.id, { weight: effectiveWeight, reps: effectiveReps });
    }

    const weightChanged = effectiveWeight !== currentWeight;
    const repsChanged = effectiveReps !== currentReps;
    if (!weightChanged && !repsChanged) {
      return;
    }

    const patch: { weight_lbs?: number; reps?: number } = {};
    if (weightChanged) {
      const parsed = Number(effectiveWeight);
      if (Number.isNaN(parsed)) {
        updateDraft(log.id, { error: "Enter a valid weight." });
        return;
      }
      const weightCheck = validateLiftWeightLbs(log.exercise_name, parsed);
      if (!weightCheck.ok) {
        updateDraft(log.id, { error: weightCheck.message });
        return;
      }
      patch.weight_lbs = parsed;
    }
    if (repsChanged) {
      const parsed = Number(effectiveReps);
      if (!Number.isInteger(parsed)) {
        updateDraft(log.id, { error: "Enter a whole number of reps." });
        return;
      }
      patch.reps = parsed;
    }
    if (Object.keys(patch).length === 0) {
      return;
    }

    updateDraft(log.id, { saving: true, error: null });
    try {
      const updated = await updateCoachingWorkoutLog(accessToken, log.id, patch);
      setLogs((prev) =>
        prev ? prev.map((entry) => (entry.id === log.id ? updated : entry)) : prev,
      );
      updateDraft(log.id, draftFromLog(updated));
    } catch (err) {
      updateDraft(log.id, {
        saving: false,
        error: err instanceof Error ? err.message : "Couldn't save — try again.",
      });
    }
  };

  return (
    <View style={s.root}>
      <HubScreenHeader themeMode={themeMode} title="Logged sets" onBack={onBack} />
      {loading ? (
        <View style={s.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : loadError ? (
        <View style={s.center}>
          <Text style={s.errorText}>{loadError}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={s.retryBtn}
          >
            <Text style={s.retryBtnText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            s.scrollContent,
            { paddingBottom: 32 + androidBottomInset },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={s.subtitle}>
            Tap a value to fix a logged weight or rep count. Your coach can see
            what changed.
          </Text>
          {(logs ?? []).map((log) => {
            const draft = drafts[log.id] ?? draftFromLog(log);
            const isEdited = Boolean(log.edited_at);
            return (
              <View key={log.id} style={s.card}>
                <View style={s.cardHeader}>
                  <Text style={s.exerciseName} numberOfLines={1}>
                    {log.exercise_name}
                  </Text>
                  <Text style={s.setNumber}>Set {log.set_number}</Text>
                </View>
                <View style={s.fieldRow}>
                  <View style={s.field}>
                    <Text style={s.fieldLabel}>Weight (lbs)</Text>
                    <TextInput
                      keyboardType="decimal-pad"
                      onBlur={() => void saveLog(log)}
                      onChangeText={(value) =>
                        updateDraft(log.id, { weight: value, error: null })
                      }
                      style={s.input}
                      value={draft.weight}
                    />
                  </View>
                  <View style={s.field}>
                    <Text style={s.fieldLabel}>Reps</Text>
                    <TextInput
                      keyboardType="number-pad"
                      onBlur={() => void saveLog(log)}
                      onChangeText={(value) =>
                        updateDraft(log.id, { reps: value, error: null })
                      }
                      style={s.input}
                      value={draft.reps}
                    />
                  </View>
                  {draft.saving ? (
                    <ActivityIndicator color={theme.colors.primary} size="small" />
                  ) : null}
                </View>
                {draft.error ? <Text style={s.errorText}>{draft.error}</Text> : null}
                {isEdited ? (
                  <Text style={s.editedTag}>
                    Edited
                    {log.original_weight_lbs != null
                      ? ` · was ${log.original_weight_lbs} lbs`
                      : ""}
                    {log.original_reps != null
                      ? ` · was ${log.original_reps} reps`
                      : ""}
                  </Text>
                ) : null}
              </View>
            );
          })}
          {(logs ?? []).length === 0 ? (
            <Text style={s.emptyText}>No logged sets for this session.</Text>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const createStyles = (themeMode: ThemeMode) => {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: c.background,
    },
    center: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      padding: 24,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 8,
      gap: 12,
    },
    subtitle: {
      color: c.textSecondary,
      fontSize: 13,
      fontFamily: F.medium,
      lineHeight: 18,
      marginBottom: 4,
    },
    card: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      padding: 14,
      gap: 10,
    },
    cardHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    exerciseName: {
      flexShrink: 1,
      color: c.textPrimary,
      fontSize: 15,
      fontFamily: F.semiBold,
    },
    setNumber: {
      color: c.textMuted,
      fontSize: 12,
      fontFamily: F.medium,
    },
    fieldRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 12,
    },
    field: {
      flex: 1,
      gap: 4,
    },
    fieldLabel: {
      color: c.textMuted,
      fontSize: 11,
      fontFamily: F.medium,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
    input: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: c.textPrimary,
      fontSize: 15,
      fontFamily: F.semiBold,
    },
    errorText: {
      color: c.error,
      fontSize: 12,
      fontFamily: F.medium,
    },
    editedTag: {
      color: c.textMuted,
      fontSize: 11,
      fontFamily: F.medium,
      fontStyle: "italic",
    },
    retryBtn: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: c.primary,
    },
    retryBtnText: {
      color: c.surface,
      fontSize: 14,
      fontFamily: F.semiBold,
    },
    emptyText: {
      color: c.textMuted,
      fontSize: 13,
      fontFamily: F.medium,
      textAlign: "center",
      marginTop: 24,
    },
  });
};
