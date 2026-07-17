import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";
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
import { useEntitlements } from "../context/EntitlementsContext";
import { ProBadge } from "./ProLock";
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
  /** When true, only the sheet is rendered — pair with `open` / `onOpenChange`. */
  hideTrigger?: boolean;
  /** Controlled sheet visibility from a parent icon/button. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Full page sheet (default) or a small centered card modal. */
  sheetPresentation?: "full" | "compact";
};

type Phase = "idle" | "recording" | "uploading" | "followup" | "error";

const MAX_RECORDING_SECONDS = 120;
const WAVE_BAR_COUNT = 28;

const VOICE_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  // Speech-optimized: transcription models resample to 16 kHz mono anyway, so
  // the 44.1 kHz stereo default just makes the upload ~8x slower for nothing.
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 32000,
  isMeteringEnabled: true,
};

const EXAMPLE_PHRASES = [
  "3 sets of 10 bench press at 135",
  "45-minute chest and triceps with dumbbells",
  "Leg day: squats, RDLs, and lunges",
];

function formatTimer(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${mm}:${ss.toString().padStart(2, "0")}`;
}

function normalizeMetering(metering: number | undefined): number {
  if (metering == null || Number.isNaN(metering)) {
    return 0.12;
  }
  const clamped = Math.max(-60, Math.min(0, metering));
  return 0.12 + ((clamped + 60) / 60) * 0.88;
}

function VoiceWaveform({
  active,
  metering,
  accent,
  mutedColor,
}: {
  active: boolean;
  metering?: number;
  accent: string;
  mutedColor: string;
}) {
  const [heights, setHeights] = useState<number[]>(() =>
    Array.from({ length: WAVE_BAR_COUNT }, () => 0.18),
  );
  const tickRef = useRef(0);

  useEffect(() => {
    if (!active) {
      setHeights(Array.from({ length: WAVE_BAR_COUNT }, () => 0.14));
      return;
    }

    const level = normalizeMetering(metering);
    tickRef.current += 1;
    const seed = tickRef.current;

    setHeights(
      Array.from({ length: WAVE_BAR_COUNT }, (_, index) => {
        const wave =
          0.35 +
          0.45 *
            Math.abs(
              Math.sin((index / WAVE_BAR_COUNT) * Math.PI * 2 + seed * 0.55),
            );
        const jitter = ((index * 17 + seed) % 11) / 40;
        return Math.min(1, Math.max(0.12, level * wave + jitter * level));
      }),
    );
  }, [active, metering]);

  return (
    <View accessibilityElementsHidden style={stylesWave.row}>
      {heights.map((height, index) => (
        <View
          key={index}
          style={[
            stylesWave.bar,
            {
              height: `${Math.round(height * 100)}%`,
              backgroundColor: active ? accent : mutedColor,
              opacity: active ? 0.85 + height * 0.15 : 0.35,
            },
          ]}
        />
      ))}
    </View>
  );
}

function RecordingStatusPill({
  label,
  tone,
  pulse,
}: {
  label: string;
  tone: "recording" | "paused" | "processing" | "neutral";
  pulse?: boolean;
}) {
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!pulse) {
      opacity.setValue(1);
      return;
    }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.35,
          duration: 700,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 700,
          useNativeDriver: true,
        }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [opacity, pulse]);

  const dotColor =
    tone === "recording"
      ? "#FF3B30"
      : tone === "paused"
        ? "#F59E0B"
        : tone === "processing"
          ? "#4758F0"
          : "#94A3B8";

  return (
    <View style={[stylesWave.statusPill, stylesWave[`status_${tone}`]]}>
      <Animated.View
        style={[
          stylesWave.statusDot,
          { backgroundColor: dotColor, opacity: pulse ? opacity : 1 },
        ]}
      />
      <Text style={stylesWave.statusLabel} translate={false}>
        {label}
      </Text>
    </View>
  );
}

function RecordingOrb({
  active,
  paused,
  accent,
  level,
  onPress,
  size = "default",
}: {
  active: boolean;
  paused: boolean;
  accent: string;
  level: number;
  onPress: () => void;
  size?: "default" | "compact";
}) {
  const orbMetrics =
    size === "compact"
      ? { wrap: 96, ring: 68, core: 64, icon: 28 }
      : { wrap: 168, ring: 120, core: 112, icon: 40 };
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  const breathe = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!active || paused) {
      ring1.stopAnimation();
      ring2.stopAnimation();
      breathe.stopAnimation();
      ring1.setValue(0);
      ring2.setValue(0);
      Animated.timing(breathe, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }).start();
      return;
    }

    const makeRing = (value: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(value, {
            toValue: 1,
            duration: 2000,
            useNativeDriver: true,
          }),
          Animated.timing(value, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
      );

    const a = makeRing(ring1, 0);
    const b = makeRing(ring2, 1000);
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, {
          toValue: 1.06,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(breathe, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
      ]),
    );
    a.start();
    b.start();
    pulse.start();
    return () => {
      a.stop();
      b.stop();
      pulse.stop();
    };
  }, [active, breathe, paused, ring1, ring2]);

  const ringStyle = (value: Animated.Value) => ({
    opacity: value.interpolate({
      inputRange: [0, 1],
      outputRange: [0.32, 0],
    }),
    transform: [
      {
        scale: value.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 2.3],
        }),
      },
    ],
  });

  const orbColor = paused ? "#F59E0B" : accent;
  // Subtle scale response to voice level so the orb feels reactive.
  const liveScale = active && !paused ? 1 + Math.min(0.12, level * 0.12) : 1;

  return (
    <Pressable
      accessibilityLabel={paused ? "Resume recording" : "Pause recording"}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        stylesWave.orbWrap,
        {
          width: orbMetrics.wrap,
          height: orbMetrics.wrap,
        },
        pressed ? { opacity: 0.92, transform: [{ scale: 0.98 }] } : null,
      ]}
    >
      <Animated.View
        style={[
          stylesWave.orbRing,
          {
            backgroundColor: orbColor,
            width: orbMetrics.ring,
            height: orbMetrics.ring,
            borderRadius: orbMetrics.ring / 2,
          },
          ringStyle(ring1),
        ]}
      />
      <Animated.View
        style={[
          stylesWave.orbRing,
          {
            backgroundColor: orbColor,
            width: orbMetrics.ring,
            height: orbMetrics.ring,
            borderRadius: orbMetrics.ring / 2,
          },
          ringStyle(ring2),
        ]}
      />
      <Animated.View
        style={[
          stylesWave.orbCore,
          {
            backgroundColor: orbColor,
            shadowColor: orbColor,
            width: orbMetrics.core,
            height: orbMetrics.core,
            borderRadius: orbMetrics.core / 2,
            transform: [{ scale: Animated.multiply(breathe, liveScale) }],
          },
        ]}
      >
        <Ionicons
          color="#FFFFFF"
          name={paused ? "play" : "mic"}
          size={orbMetrics.icon}
        />
      </Animated.View>
    </Pressable>
  );
}

type VoiceWorkoutRecorderBoundaryProps = VoiceWorkoutButtonProps & {
  onNativeFailure: () => void;
};

class VoiceWorkoutRecorderBoundary extends Component<
  VoiceWorkoutRecorderBoundaryProps,
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn(
      "[voiceWorkout] voice input crashed; will retry on next open:",
      error,
    );
    this.props.onNativeFailure();
  }

  render() {
    if (this.state.failed) {
      return null;
    }
    const { onNativeFailure: _onNativeFailure, ...props } = this.props;
    return <VoiceWorkoutButtonInner {...props} />;
  }
}

/**
 * expo-audio's useAudioRecorder constructs the native recorder synchronously
 * during render, and on Android that throws ERR_MISSING_ACTIVITY whenever the
 * Activity is briefly unavailable (backgrounding, activity recreation, stale
 * activity right after a reload). Two layers of defense:
 *  - the recorder-owning component (VoiceWorkoutButtonInner) only mounts once
 *    the user actually opens voice input, so merely rendering a screen with
 *    this button never touches the native module;
 *  - if construction still fails at open time, the boundary swallows the
 *    error and unmounts, so the trigger stays usable and the next tap retries
 *    fresh instead of tripping the root error boundary.
 * Once opened, the recorder component stays mounted so in-flight work (the
 * upload, the post-close draft delivery timer) survives the sheet closing.
 */
export function VoiceWorkoutButton(props: VoiceWorkoutButtonProps) {
  const {
    themeMode = "dark",
    variant = "icon",
    label = "Speak workout",
    labelStyle,
    sublabel,
    sublabelStyle,
    iconWrapStyle,
    disabled = false,
    style,
    hideTrigger = false,
    open = false,
    onOpenChange,
  } = props;
  const theme = getTheme(themeMode);
  const { isPro } = useEntitlements();
  const voiceLocked = !isPro;
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [selfOpen, setSelfOpen] = useState(false);
  const [recorderMounted, setRecorderMounted] = useState(false);

  const effectiveOpen = hideTrigger ? open : selfOpen;

  useEffect(() => {
    if (effectiveOpen) {
      setRecorderMounted(true);
    }
  }, [effectiveOpen]);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      setSelfOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );

  const handleNativeFailure = useCallback(() => {
    setRecorderMounted(false);
    setSelfOpen(false);
    onOpenChange?.(false);
  }, [onOpenChange]);

  const openVoiceInput = () => setSelfOpen(true);

  return (
    <>
      {!hideTrigger ? (
        variant === "card" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={disabled}
            onPress={openVoiceInput}
            style={({ pressed }) => [
              styles.cardBtn,
              disabled && styles.disabled,
              pressed && styles.pressed,
              style,
            ]}
          >
            <View style={iconWrapStyle}>
              <Ionicons color={theme.colors.primary} name="mic" size={24} />
            </View>
            <View style={styles.labelRow}>
              <Text style={labelStyle}>{label}</Text>
              {voiceLocked ? <ProBadge themeMode={themeMode} /> : null}
            </View>
            {sublabel ? <Text style={sublabelStyle}>{sublabel}</Text> : null}
          </Pressable>
        ) : variant === "pill" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={disabled}
            onPress={openVoiceInput}
            style={({ pressed }) => [
              styles.pill,
              disabled && styles.disabled,
              pressed && styles.pressed,
              style,
            ]}
          >
            <Ionicons color={theme.colors.primary} name="mic" size={18} />
            <Text style={[styles.pillLabel, labelStyle]}>{label}</Text>
            {voiceLocked ? <ProBadge themeMode={themeMode} /> : null}
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={disabled}
            onPress={openVoiceInput}
            style={({ pressed }) => [
              styles.iconBtn,
              disabled && styles.disabled,
              pressed && styles.pressed,
              style,
            ]}
          >
            <Ionicons color={theme.colors.primary} name="mic" size={22} />
            {voiceLocked ? (
              <View style={styles.iconProBadge}>
                <ProBadge themeMode={themeMode} />
              </View>
            ) : null}
          </Pressable>
        )
      ) : null}

      {recorderMounted || effectiveOpen ? (
        <VoiceWorkoutRecorderBoundary
          {...props}
          hideTrigger
          open={effectiveOpen}
          onOpenChange={handleOpenChange}
          onNativeFailure={handleNativeFailure}
        />
      ) : null}
    </>
  );
}

function VoiceWorkoutButtonInner({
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
  hideTrigger = false,
  open = false,
  onOpenChange,
  sheetPresentation = "full",
}: VoiceWorkoutButtonProps) {
  const theme = getTheme(themeMode);
  const { isPro, promptUpgrade } = useEntitlements();
  const voiceLocked = !isPro;
  const recorder = useAudioRecorder(VOICE_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 120);

  const [phase, setPhase] = useState<Phase>("idle");
  const [sheetVisible, setSheetVisible] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [followUpMessage, setFollowUpMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  const pendingDraftRef = useRef<VoiceWorkoutDraft | null>(null);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const elapsed = (recorderState.durationMillis ?? 0) / 1000;
  const isLiveRecording = phase === "recording" && recorderState.isRecording;
  const accent = theme.colors.primary;

  const reportError = useCallback(
    (message: string) => {
      setErrorMessage(message);
      setPhase("error");
      onError?.(message);
    },
    [onError],
  );

  const notifyClosed = useCallback(() => {
    onOpenChange?.(false);
  }, [onOpenChange]);

  const closeSheet = useCallback(() => {
    setSheetVisible(false);
    notifyClosed();
  }, [notifyClosed]);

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
      setIsPaused(false);
      closeSheet();

      clearSuccessTimer();
      successTimerRef.current = setTimeout(deliverPendingDraft, 360);
    },
    [clearSuccessTimer, closeSheet, deliverPendingDraft],
  );

  useEffect(() => {
    return () => {
      clearSuccessTimer();
      pendingDraftRef.current = null;
    };
  }, [clearSuccessTimer]);

  const beginRecording = useCallback(async () => {
    if (voiceLocked) {
      promptUpgrade("voice_workout");
      notifyClosed();
      return;
    }
    try {
      let permission = await getRecordingPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await requestRecordingPermissionsAsync();
      }
      if (!permission.granted) {
        // Denied (or permanently denied — Android stops prompting after "Don't
        // allow"). Send the user straight to the app's settings to flip it on.
        Alert.alert(
          "Microphone access needed",
          "FitFo needs microphone access to create a workout by voice. Turn it on for FitFo in Settings.",
          [
            { text: "Not now", style: "cancel" },
            {
              text: "Open Settings",
              onPress: () => void Linking.openSettings(),
            },
          ],
        );
        notifyClosed();
        return;
      }

      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      cancelledRef.current = false;
      setFollowUpMessage(null);
      setErrorMessage(null);
      setIsPaused(false);
      await recorder.prepareToRecordAsync();
      recorder.record();
      setPhase("recording");
      setSheetVisible(true);
    } catch {
      setSheetVisible(true);
      reportError("Couldn't start recording. Please try again.");
    }
  }, [notifyClosed, promptUpgrade, recorder, reportError, voiceLocked]);

  useEffect(() => {
    if (!open || sheetVisible || phase !== "idle") {
      return;
    }
    void beginRecording();
  }, [beginRecording, open, phase, sheetVisible]);

  const uploadRecording = useCallback(
    async (uri: string) => {
      setPhase("uploading");
      setIsPaused(false);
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
      if (recorderState.isRecording) {
        await recorder.stop();
      } else if (isPaused) {
        await recorder.stop();
      }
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
  }, [isPaused, recorder, recorderState.isRecording, reportError, uploadRecording]);

  useEffect(() => {
    if (phase === "recording" && !isPaused && elapsed >= MAX_RECORDING_SECONDS) {
      void stopAndUpload();
    }
  }, [elapsed, isPaused, phase, stopAndUpload]);

  const togglePause = useCallback(() => {
    if (phase !== "recording") {
      return;
    }
    if (recorderState.isRecording) {
      recorder.pause();
      setIsPaused(true);
      return;
    }
    if (isPaused) {
      recorder.record();
      setIsPaused(false);
    }
  }, [isPaused, phase, recorder, recorderState.isRecording]);

  const cancelEverything = useCallback(() => {
    cancelledRef.current = true;
    clearSuccessTimer();
    pendingDraftRef.current = null;
    if (recorderState.isRecording || isPaused) {
      void recorder.stop().catch(() => undefined);
    }
    setSheetVisible(false);
    setPhase("idle");
    setIsPaused(false);
    setFollowUpMessage(null);
    setErrorMessage(null);
    notifyClosed();
  }, [
    clearSuccessTimer,
    isPaused,
    notifyClosed,
    recorder,
    recorderState.isRecording,
  ]);

  useEffect(() => {
    if (!hideTrigger || open || !sheetVisible) {
      return;
    }
    cancelEverything();
  }, [cancelEverything, hideTrigger, open, sheetVisible]);

  const styles = useMemo(() => makeStyles(theme), [theme]);
  const insets = useScreenInsets();
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;

  const isCompactSheet = sheetPresentation === "compact";

  const renderSheetBody = (compact = false) => {
    const sheetBodyStyle = compact ? styles.sheetBodyCompact : styles.sheetBody;
    const heroStyle = compact ? styles.recordHeroCompact : styles.recordHero;
    const titleStyle = compact ? styles.sheetTitleCompact : styles.sheetTitle;
    const subtitleStyle = compact
      ? styles.processingSubtitleCompact
      : styles.processingSubtitle;
    const orbSize = compact ? "compact" : "default";

    if (phase === "uploading") {
      return (
        <View style={sheetBodyStyle}>
          <View style={compact ? styles.processingHeroCompact : styles.processingHero}>
            <View
              style={[
                compact ? styles.processingOrbCompact : styles.processingOrb,
                {
                  backgroundColor:
                    theme.mode === "dark"
                      ? "rgba(255, 111, 34, 0.12)"
                      : "rgba(71, 88, 240, 0.08)",
                  borderColor:
                    theme.mode === "dark"
                      ? "rgba(255, 111, 34, 0.28)"
                      : "rgba(71, 88, 240, 0.22)",
                  shadowColor: accent,
                },
              ]}
            >
              <ActivityIndicator size="large" color={accent} />
            </View>
            <Text style={titleStyle} translate={false}>
              Building your workout
            </Text>
            <Text style={subtitleStyle} translate={false}>
              Transcribing into a draft you can review.
            </Text>
          </View>
        </View>
      );
    }

    if (phase === "followup") {
      return (
        <View style={sheetBodyStyle}>
          <View style={compact ? styles.feedbackHeroCompact : styles.feedbackHero}>
            <View
              style={[
                compact ? styles.feedbackOrbCompact : styles.feedbackOrb,
                {
                  backgroundColor:
                    theme.mode === "dark"
                      ? "rgba(255, 111, 34, 0.12)"
                      : "rgba(71, 88, 240, 0.08)",
                  borderColor:
                    theme.mode === "dark"
                      ? "rgba(255, 111, 34, 0.28)"
                      : "rgba(71, 88, 240, 0.22)",
                  shadowColor: accent,
                },
              ]}
            >
              <Ionicons color={accent} name="mic-outline" size={compact ? 28 : 40} />
            </View>
            <Text style={titleStyle} translate={false}>
              Didn't catch that
            </Text>
            <Text style={subtitleStyle}>{followUpMessage}</Text>
            {!compact ? (
              <View style={styles.exampleList}>
                <Text style={styles.exampleEyebrow} translate={false}>
                  For example
                </Text>
                {EXAMPLE_PHRASES.slice(0, 2).map((phrase) => (
                  <Text key={phrase} style={styles.exampleLineCompact} translate={false}>
                    “{phrase}”
                  </Text>
                ))}
              </View>
            ) : null}
          </View>

          <View style={compact ? styles.controlRowCompact : styles.controlRow}>
            <Pressable
              accessibilityLabel="Close"
              onPress={cancelEverything}
              style={({ pressed }) => [
                styles.controlCancelSlot,
                pressed ? styles.controlPressed : null,
              ]}
            >
              <Text style={styles.textControlLabel} translate={false}>
                Close
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel="Try recording again"
              onPress={() => void beginRecording()}
              style={({ pressed }) => [
                styles.doneBtn,
                { backgroundColor: accent },
                pressed ? styles.controlPressed : null,
              ]}
            >
              <Ionicons color="#FFFFFF" name="mic" size={20} />
              <Text style={styles.doneBtnText} translate={false}>
                Try again
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }

    if (phase === "error") {
      return (
        <View style={sheetBodyStyle}>
          <View style={compact ? styles.feedbackHeroCompact : styles.feedbackHero}>
            <View
              style={[
                compact ? styles.feedbackOrbCompact : styles.feedbackOrb,
                {
                  backgroundColor: "rgba(255, 90, 76, 0.1)",
                  borderColor: "rgba(255, 90, 76, 0.24)",
                  shadowColor: theme.colors.error,
                },
              ]}
            >
              <Ionicons
                color={theme.colors.error}
                name="alert-circle-outline"
                size={compact ? 28 : 40}
              />
            </View>
            <Text style={titleStyle} translate={false}>
              Couldn't create workout
            </Text>
            <Text style={subtitleStyle}>{errorMessage}</Text>
          </View>

          <View style={compact ? styles.controlRowCompact : styles.controlRow}>
            <Pressable
              accessibilityLabel="Close"
              onPress={cancelEverything}
              style={({ pressed }) => [
                styles.controlCancelSlot,
                pressed ? styles.controlPressed : null,
              ]}
            >
              <Text style={styles.textControlLabel} translate={false}>
                Close
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel="Try recording again"
              onPress={() => void beginRecording()}
              style={({ pressed }) => [
                styles.doneBtn,
                { backgroundColor: accent },
                pressed ? styles.controlPressed : null,
              ]}
            >
              <Ionicons color="#FFFFFF" name="mic" size={20} />
              <Text style={styles.doneBtnText} translate={false}>
                Try again
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }

    return (
      <View style={sheetBodyStyle}>
        <View style={heroStyle}>
          <RecordingStatusPill
            label={isPaused ? "Paused" : "Listening"}
            pulse={isLiveRecording}
            tone={isPaused ? "paused" : "recording"}
          />

          <RecordingOrb
            accent={accent}
            active={isLiveRecording}
            level={normalizeMetering(recorderState.metering)}
            onPress={togglePause}
            paused={isPaused}
            size={orbSize}
          />

          <Text style={compact ? styles.timerCompact : styles.timer} translate={false}>
            {formatTimer(elapsed)}
          </Text>
          {!compact ? (
            <Text style={styles.timerCap} translate={false}>
              {formatTimer(MAX_RECORDING_SECONDS)} max
            </Text>
          ) : null}

          <View style={compact ? styles.waveStripCompact : styles.waveStrip}>
            <VoiceWaveform
              accent={accent}
              active={isLiveRecording}
              metering={recorderState.metering}
              mutedColor={theme.colors.borderSoft}
            />
          </View>

          <Text style={compact ? styles.recordHintCompact : styles.recordHint} translate={false}>
            {compact
              ? "Say exercises, sets, and reps."
              : "Speak naturally. Say exercises, sets, and reps."}
          </Text>
          {!compact ? (
            <Text style={styles.recordHintExample} translate={false}>
              “{EXAMPLE_PHRASES[1]}”
            </Text>
          ) : null}
        </View>

        <View style={compact ? styles.controlRowCompact : styles.controlRow}>
          <Pressable
            accessibilityLabel="Cancel recording"
            onPress={cancelEverything}
            style={({ pressed }) => [
              styles.controlCancelSlot,
              pressed ? styles.controlPressed : null,
            ]}
          >
            <Text style={styles.textControlLabel} translate={false}>
              Cancel
            </Text>
          </Pressable>

          <Pressable
            accessibilityLabel="Finish and create workout"
            onPress={() => void stopAndUpload()}
            style={({ pressed }) => [
              styles.doneBtn,
              { backgroundColor: accent },
              pressed ? styles.controlPressed : null,
            ]}
          >
            <Ionicons color="#FFFFFF" name="checkmark" size={20} />
            <Text style={styles.doneBtnText} translate={false}>
              Done
            </Text>
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <>
      {!hideTrigger ? (
        variant === "card" ? (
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
              <Ionicons color={theme.colors.primary} name="mic" size={24} />
            </View>
            <View style={styles.labelRow}>
              <Text style={labelStyle}>{label}</Text>
              {voiceLocked ? <ProBadge themeMode={themeMode} /> : null}
            </View>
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
            <Ionicons color={theme.colors.primary} name="mic" size={18} />
            <Text style={[styles.pillLabel, labelStyle]}>{label}</Text>
            {voiceLocked ? <ProBadge themeMode={themeMode} /> : null}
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
            <Ionicons color={theme.colors.primary} name="mic" size={22} />
            {voiceLocked ? (
              <View style={styles.iconProBadge}>
                <ProBadge themeMode={themeMode} />
              </View>
            ) : null}
          </Pressable>
        )
      ) : null}

      {isCompactSheet ? (
        <FitFoModal
          animationType="fade"
          onDismiss={deliverPendingDraft}
          onRequestClose={cancelEverything}
          transparent
          visible={sheetVisible}
        >
          <View style={styles.compactBackdrop}>
            <Pressable
              accessibilityLabel="Close voice workout"
              onPress={cancelEverything}
              style={styles.compactDismiss}
            />
            <View
              style={[
                styles.compactCard,
                {
                  marginBottom: Math.max(insets.bottom, 16),
                  borderColor: theme.colors.borderSoft,
                  backgroundColor: theme.colors.surface,
                },
              ]}
            >
              <View style={styles.compactHeader}>
                <Text style={styles.compactHeaderTitle} translate={false}>
                  Voice workout
                </Text>
                <Pressable
                  accessibilityLabel="Close"
                  hitSlop={8}
                  onPress={cancelEverything}
                  style={({ pressed }) => [
                    styles.compactCloseBtn,
                    pressed ? styles.controlPressed : null,
                  ]}
                >
                  <Ionicons color={theme.colors.textMuted} name="close" size={20} />
                </Pressable>
              </View>
              {renderSheetBody(true)}
            </View>
          </View>
        </FitFoModal>
      ) : (
        <FitFoModal
          animationType="slide"
          onDismiss={deliverPendingDraft}
          onRequestClose={cancelEverything}
          presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
          visible={sheetVisible}
        >
          <View
            style={[
              styles.sheetShell,
              androidBottomInset > 0
                ? { paddingBottom: 28 + androidBottomInset }
                : null,
            ]}
          >
            <View style={styles.handle} />
            {renderSheetBody()}
          </View>
        </FitFoModal>
      )}
    </>
  );
}

const stylesWave = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    height: 72,
    width: "100%",
  },
  bar: {
    flex: 1,
    maxWidth: 6,
    borderRadius: 999,
    minHeight: 6,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  status_recording: {
    backgroundColor: "rgba(255, 59, 48, 0.08)",
    borderColor: "rgba(255, 59, 48, 0.22)",
  },
  status_paused: {
    backgroundColor: "rgba(245, 158, 11, 0.08)",
    borderColor: "rgba(245, 158, 11, 0.24)",
  },
  status_processing: {
    backgroundColor: "rgba(71, 88, 240, 0.08)",
    borderColor: "rgba(71, 88, 240, 0.22)",
  },
  status_neutral: {
    backgroundColor: "rgba(148, 163, 184, 0.08)",
    borderColor: "rgba(148, 163, 184, 0.22)",
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
  },
  statusLabel: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.8,
    textTransform: "uppercase",
    color: "#64748B",
  },
  orbWrap: {
    width: 168,
    height: 168,
    alignItems: "center",
    justifyContent: "center",
  },
  orbRing: {
    position: "absolute",
    width: 120,
    height: 120,
    borderRadius: 60,
  },
  orbCore: {
    width: 112,
    height: 112,
    borderRadius: 56,
    alignItems: "center",
    justifyContent: "center",
    shadowOpacity: 0.4,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
});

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
    iconProBadge: {
      position: "absolute",
      top: -4,
      right: -6,
    },
    labelRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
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

    sheetShell: {
      flex: 1,
      backgroundColor: colors.background,
      paddingTop: 8,
      paddingHorizontal: 24,
      paddingBottom: Platform.OS === "ios" ? 36 : 28,
    },
    handle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 999,
      backgroundColor: colors.borderSoft,
      marginBottom: 20,
    },
    sheetBody: {
      flex: 1,
      alignItems: "center",
      gap: 14,
    },
    recordHero: {
      flex: 1,
      width: "100%",
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
    },
    processingHero: {
      flex: 1,
      width: "100%",
      alignItems: "center",
      justifyContent: "center",
      gap: 14,
      paddingBottom: 48,
    },
    processingOrb: {
      width: 112,
      height: 112,
      borderRadius: 56,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      shadowOpacity: 0.28,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 10 },
      elevation: 6,
      marginBottom: 4,
    },
    processingSubtitle: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 21,
      textAlign: "center",
      maxWidth: 280,
    },
    feedbackHero: {
      flex: 1,
      width: "100%",
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      paddingBottom: 16,
    },
    feedbackOrb: {
      width: 112,
      height: 112,
      borderRadius: 56,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      shadowOpacity: 0.24,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: 5,
      marginBottom: 4,
    },
    exampleList: {
      width: "100%",
      gap: 6,
      marginTop: 6,
      paddingHorizontal: 12,
    },
    exampleEyebrow: {
      color: colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
      textAlign: "center",
    },
    exampleLineCompact: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
      fontStyle: "italic",
    },
    waveStrip: {
      width: "100%",
      height: 48,
      justifyContent: "center",
      marginTop: 4,
    },
    recordHint: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 21,
      textAlign: "center",
      maxWidth: 300,
      marginTop: 8,
    },
    recordHintExample: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      fontStyle: "italic",
      textAlign: "center",
      maxWidth: 300,
    },
    doneBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingHorizontal: 20,
      height: 52,
      borderRadius: 26,
      shadowColor: colors.primary,
      shadowOpacity: 0.32,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: 8,
    },
    doneBtnText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 16,
    },
    sheetEyebrow: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    sheetTitle: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 26,
      letterSpacing: -0.6,
      textAlign: "center",
    },
    sheetLead: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 22,
      textAlign: "center",
      maxWidth: 320,
      marginBottom: 4,
    },
    sheetSubtitle: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      textAlign: "center",
      lineHeight: 22,
      maxWidth: 320,
    },
    timerRow: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 6,
    },
    timer: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 48,
      letterSpacing: -1.2,
      fontVariant: ["tabular-nums"],
    },
    timerCap: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 16,
      fontVariant: ["tabular-nums"],
    },
    controlRow: {
      marginTop: "auto",
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      paddingTop: 8,
    },
    controlCancelSlot: {
      height: 52,
      minWidth: 52,
      paddingHorizontal: 18,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderSoft,
    },
    textControlLabel: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
      lineHeight: 20,
    },
    stopOrb: {
      width: 72,
      height: 72,
      borderRadius: 36,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: colors.primary,
      shadowOpacity: 0.35,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: 8,
    },
    controlPressed: {
      opacity: 0.82,
      transform: [{ scale: 0.97 }],
    },
    compactBackdrop: {
      flex: 1,
      justifyContent: "flex-end",
      paddingHorizontal: 16,
      backgroundColor: "rgba(0, 0, 0, 0.52)",
    },
    compactDismiss: {
      ...StyleSheet.absoluteFillObject,
    },
    compactCard: {
      borderRadius: 22,
      borderWidth: 1,
      maxWidth: 380,
      paddingBottom: 16,
      paddingHorizontal: 16,
      paddingTop: 14,
      width: "100%",
      alignSelf: "center",
      ...theme.shadows.softCard,
    },
    compactHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 8,
    },
    compactHeaderTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.2,
    },
    compactCloseBtn: {
      alignItems: "center",
      borderRadius: 999,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    sheetBodyCompact: {
      alignItems: "center",
      gap: 10,
      width: "100%",
    },
    recordHeroCompact: {
      alignItems: "center",
      gap: 8,
      paddingBottom: 4,
      paddingTop: 2,
      width: "100%",
    },
    processingHeroCompact: {
      alignItems: "center",
      gap: 10,
      paddingBottom: 8,
      paddingTop: 8,
      width: "100%",
    },
    processingOrbCompact: {
      alignItems: "center",
      borderRadius: 36,
      borderWidth: 1,
      elevation: 4,
      height: 72,
      justifyContent: "center",
      marginBottom: 2,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.24,
      shadowRadius: 16,
      width: 72,
    },
    feedbackHeroCompact: {
      alignItems: "center",
      gap: 8,
      paddingBottom: 4,
      paddingTop: 4,
      width: "100%",
    },
    feedbackOrbCompact: {
      alignItems: "center",
      borderRadius: 32,
      borderWidth: 1,
      elevation: 4,
      height: 64,
      justifyContent: "center",
      marginBottom: 2,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.24,
      shadowRadius: 16,
      width: 64,
    },
    sheetTitleCompact: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 20,
      letterSpacing: -0.4,
      textAlign: "center",
    },
    processingSubtitleCompact: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      maxWidth: 260,
      textAlign: "center",
    },
    timerCompact: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 34,
      fontVariant: ["tabular-nums"],
      letterSpacing: -0.8,
    },
    waveStripCompact: {
      height: 36,
      justifyContent: "center",
      marginTop: 2,
      width: "100%",
    },
    recordHintCompact: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      marginTop: 2,
      maxWidth: 260,
      textAlign: "center",
    },
    controlRowCompact: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingTop: 6,
      width: "100%",
    },
  });
}
