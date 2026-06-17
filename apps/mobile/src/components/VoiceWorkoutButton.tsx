import {
  useCallback,
  useEffect,
  useRef,
  useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import {
  RecordingPresets,
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";

import { F } from "../lib/fonts";
import { createVoiceWorkoutDraft } from "../lib/voiceWorkout";
import type { VoiceWorkoutDraft, VoiceWorkoutSource } from "../lib/voiceWorkout";
import { getTheme, type ThemeMode } from "../theme";
import type { WorkoutPlan } from "../types";

export type VoiceWorkoutButtonProps = {
  source: VoiceWorkoutSource;
  accessToken: string;
  /** Current plan to merge into. Only used when source is manual_workout_page. */
  existingPlan?: WorkoutPlan | null;
  onWorkoutDraftCreated: (draft: VoiceWorkoutDraft) => void;
  onError?: (error: string) => void;
  themeMode?: ThemeMode;
  /** Compact icon-only button, a labeled pill, or a column "card" tile. */
  variant?: "icon" | "pill" | "card";
  label?: string;
  labelStyle?: StyleProp<TextStyle>;
  /** Secondary line shown under the label in the "card" variant. */
  sublabel?: string;
  sublabelStyle?: StyleProp<TextStyle>;
  /** Wraps the leading icon (e.g. a colored circle) in the "card" variant. */
  iconWrapStyle?: StyleProp<ViewStyle>;
  disabled?: boolean;
  /** Override styling on the trigger button (e.g. full-width inside a modal). */
  style?: StyleProp<ViewStyle>;
};

type Phase = "idle" | "recording" | "uploading" | "followup" | "error";

// Hard cap so a forgotten recording can't balloon the upload / cost.
const MAX_RECORDING_SECONDS = 120;

function formatTimer(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${mm}:${ss.toString().padStart(2, "0")}`;
}

export function VoiceWorkoutButton({
  source,
  accessToken,
  existingPlan,
  onWorkoutDraftCreated,
  onError,
  themeMode = "dark",
  variant = "icon",
  label = "Speak workout",
  labelStyle,
  sublabel,
  sublabelStyle,
  iconWrapStyle,
  disabled = false,
  style,
}: VoiceWorkoutButtonProps) {
  const theme = getTheme(themeMode);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 250);

  const [phase, setPhase] = useState<Phase>("idle");
  const [sheetVisible, setSheetVisible] = useState(false);
  const [followUpMessage, setFollowUpMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Guards against a stopped recording resolving after the user cancelled.
  const cancelledRef = useRef(false);
  const pendingDraftRef = useRef<VoiceWorkoutDraft | null>(null);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const elapsed = (recorderState.durationMillis ?? 0) / 1000;

  const reportError = useCallback(
    (message: string) => {
      setErrorMessage(message);
      setPhase("error");
      onError?.(message);
    },
    [onError],
  );

  const clearSuccessTimer = useCallback(() => {
    if (successTimerRef.current) {
      clearTimeout(successTimerRef.current);
      successTimerRef.current = null;
    }
  }, []);

  const deliverPendingDraft = useCallback(() => {
    clearSuccessTimer();
    const draft = pendingDraftRef.current;
    pendingDraftRef.current = null;
    if (!draft || cancelledRef.current) {
      return;
    }
    onWorkoutDraftCreated(draft);
  }, [clearSuccessTimer, onWorkoutDraftCreated]);

  const finishWithDraft = useCallback(
    (draft: VoiceWorkoutDraft) => {
      pendingDraftRef.current = draft;
      setPhase("idle");
      setSheetVisible(false);

      // iOS can leave a transparent Modal layer intercepting touches if the
      // parent navigates away before the dismissal finishes. Prefer onDismiss,
      // with a small timer fallback for platforms where it is not fired.
      clearSuccessTimer();
      successTimerRef.current = setTimeout(deliverPendingDraft, 360);
    },
    [clearSuccessTimer, deliverPendingDraft],
  );

  useEffect(() => {
    return () => {
      clearSuccessTimer();
      pendingDraftRef.current = null;
    };
  }, [clearSuccessTimer]);

  const beginRecording = useCallback(async () => {
    try {
      let permission = await getRecordingPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await requestRecordingPermissionsAsync();
      }
      if (!permission.granted) {
        const msg =
          "Microphone access is off. Enable it in Settings to create a workout by voice.";
        setSheetVisible(true);
        reportError(msg);
        return;
      }

      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      cancelledRef.current = false;
      setFollowUpMessage(null);
      setErrorMessage(null);
      await recorder.prepareToRecordAsync();
      recorder.record();
      setPhase("recording");
      setSheetVisible(true);
    } catch {
      setSheetVisible(true);
      reportError("Couldn't start recording. Please try again.");
    }
  }, [recorder, reportError]);

  const uploadRecording = useCallback(
    async (uri: string) => {
      setPhase("uploading");
      try {
        const result = await createVoiceWorkoutDraft(accessToken, {
          audioUri: uri,
          source,
          existingPlan: source === "manual_workout_page" ? existingPlan ?? null : null,
        });
        if (cancelledRef.current) {
          return;
        }
        if (result.kind === "draft") {
          finishWithDraft(result.draft);
        } else {
          setFollowUpMessage(result.message);
          setPhase("followup");
        }
      } catch (error) {
        if (cancelledRef.current) {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Couldn't create that workout.";
        reportError(message);
      }
    },
    [accessToken, existingPlan, finishWithDraft, reportError, source],
  );

  const stopAndUpload = useCallback(async () => {
    try {
      await recorder.stop();
    } catch {
      reportError("Couldn't save that recording. Please try again.");
      return;
    }
    const uri = recorder.uri;
    if (!uri) {
      reportError("That recording was empty. Please try again.");
      return;
    }
    await uploadRecording(uri);
  }, [recorder, reportError, uploadRecording]);

  // Auto-stop once we hit the cap so recordings can't run away.
  useEffect(() => {
    if (phase === "recording" && elapsed >= MAX_RECORDING_SECONDS) {
      void stopAndUpload();
    }
  }, [phase, elapsed, stopAndUpload]);

  const cancelEverything = useCallback(() => {
    cancelledRef.current = true;
    clearSuccessTimer();
    pendingDraftRef.current = null;
    if (recorderState.isRecording) {
      void recorder.stop().catch(() => undefined);
    }
    setSheetVisible(false);
    setPhase("idle");
    setFollowUpMessage(null);
    setErrorMessage(null);
  }, [clearSuccessTimer, recorder, recorderState.isRecording]);

  const styles = makeStyles(theme);

  const renderSheetBody = () => {
    if (phase === "uploading") {
      return (
        <View style={styles.sheetBody}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <Text style={styles.sheetTitle}>Creating workout…</Text>
          <Text style={styles.sheetSubtitle}>
            Transcribing what you said and building a draft.
          </Text>
        </View>
      );
    }

    if (phase === "followup") {
      return (
        <View style={styles.sheetBody}>
          <Ionicons name="help-circle-outline" size={36} color={theme.colors.primary} />
          <Text style={styles.sheetTitle}>One more thing</Text>
          <Text style={styles.sheetSubtitle}>{followUpMessage}</Text>
          <View style={styles.actionRow}>
            <Pressable style={[styles.actionBtn, styles.secondaryBtn]} onPress={cancelEverything}>
              <Text style={styles.secondaryBtnText}>Close</Text>
            </Pressable>
            <Pressable style={[styles.actionBtn, styles.primaryBtn]} onPress={() => void beginRecording()}>
              <Text style={styles.primaryBtnText}>Try again</Text>
            </Pressable>
          </View>
        </View>
      );
    }

    if (phase === "error") {
      return (
        <View style={styles.sheetBody}>
          <Ionicons name="alert-circle-outline" size={36} color={theme.colors.error} />
          <Text style={styles.sheetTitle}>Didn't work</Text>
          <Text style={styles.sheetSubtitle}>{errorMessage}</Text>
          <View style={styles.actionRow}>
            <Pressable style={[styles.actionBtn, styles.secondaryBtn]} onPress={cancelEverything}>
              <Text style={styles.secondaryBtnText}>Close</Text>
            </Pressable>
            <Pressable style={[styles.actionBtn, styles.primaryBtn]} onPress={() => void beginRecording()}>
              <Text style={styles.primaryBtnText}>Try again</Text>
            </Pressable>
          </View>
        </View>
      );
    }

    // recording
    return (
      <View style={styles.sheetBody}>
        <View style={styles.recordingDotRow}>
          <View style={styles.recordingDot} />
          <Text style={styles.recordingLabel}>Recording</Text>
        </View>
        <Text style={styles.timer}>{formatTimer(elapsed)}</Text>
        <Text style={styles.sheetSubtitle}>
          Say what you want — e.g. “a 45 minute chest and triceps workout with dumbbells.”
        </Text>
        <View style={styles.actionRow}>
          <Pressable style={[styles.actionBtn, styles.secondaryBtn]} onPress={cancelEverything}>
            <Text style={styles.secondaryBtnText}>Cancel</Text>
          </Pressable>
          <Pressable style={[styles.actionBtn, styles.stopBtn]} onPress={() => void stopAndUpload()}>
            <Ionicons name="stop" size={18} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>Stop</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <>
      {variant === "card" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          disabled={disabled}
          onPress={() => void beginRecording()}
          style={({ pressed }) => [
            styles.cardBtn,
            disabled && styles.disabled,
            pressed && styles.pressed,
            style,
          ]}
        >
          <View style={iconWrapStyle}>
            <Ionicons name="mic" size={24} color={theme.colors.primary} />
          </View>
          <Text style={labelStyle}>{label}</Text>
          {sublabel ? <Text style={sublabelStyle}>{sublabel}</Text> : null}
        </Pressable>
      ) : variant === "pill" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          disabled={disabled}
          onPress={() => void beginRecording()}
          style={({ pressed }) => [
            styles.pill,
            disabled && styles.disabled,
            pressed && styles.pressed,
            style,
          ]}
        >
          <Ionicons name="mic" size={18} color={theme.colors.primary} />
          <Text style={[styles.pillLabel, labelStyle]}>{label}</Text>
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          disabled={disabled}
          onPress={() => void beginRecording()}
          style={({ pressed }) => [
            styles.iconBtn,
            disabled && styles.disabled,
            pressed && styles.pressed,
            style,
          ]}
        >
          <Ionicons name="mic" size={22} color={theme.colors.primary} />
        </Pressable>
      )}

      <Modal
        visible={sheetVisible}
        transparent
        animationType="fade"
        onDismiss={deliverPendingDraft}
        onRequestClose={cancelEverything}
      >
        <Pressable
          style={styles.backdrop}
          onPress={phase === "recording" || phase === "uploading" ? undefined : cancelEverything}
        >
          <Pressable style={styles.sheet} onPress={() => undefined}>
            {renderSheetBody()}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

function makeStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  return StyleSheet.create({
    iconBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.borderSoft,
    },
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.borderSoft,
    },
    cardBtn: {
      alignItems: "center",
      justifyContent: "center",
    },
    pillLabel: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.4 },

    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.55)",
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 24,
      paddingTop: 20,
      paddingBottom: 40,
      borderWidth: 1,
      borderColor: colors.borderSoft,
    },
    sheetBody: {
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
    },
    sheetTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 20,
    },
    sheetSubtitle: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      textAlign: "center",
      lineHeight: 20,
    },
    recordingDotRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    recordingDot: {
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.error,
    },
    recordingLabel: {
      color: colors.error,
      fontFamily: F.bold,
      fontSize: 14,
      textTransform: "uppercase",
      letterSpacing: 1,
    },
    timer: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 44,
      fontVariant: ["tabular-nums"],
    },
    actionRow: {
      flexDirection: "row",
      gap: 12,
      marginTop: 8,
      width: "100%",
    },
    actionBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 14,
      borderRadius: 14,
    },
    primaryBtn: { backgroundColor: colors.primary },
    stopBtn: { backgroundColor: colors.error },
    secondaryBtn: {
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.borderSoft,
    },
    primaryBtnText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 16,
    },
    secondaryBtnText: {
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
    },
  });
}
