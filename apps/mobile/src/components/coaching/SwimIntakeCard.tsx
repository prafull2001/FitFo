/**
 * Swim onboarding intake — same UI chrome as CoachingIntakeCard (welcome,
 * progress bar, option rows, footer CTA). Questions stay swim-specific via
 * `lib/swimIntake.ts`. Neither vertical renders for the other.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { FitFoModal } from "../../lib/appInsets";
import { resolveCreatorAvatarOrNull } from "../../lib/creatorWorkouts";
import { F } from "../../lib/fonts";
import { hapticLightTap } from "../../lib/haptics";
import { getTheme, type ThemeMode } from "../../theme";
import {
  EMPTY_SWIM_INTAKE,
  asStringList,
  canAdvanceSwimIntake,
  normalizeEnvironments,
  swimIntakeFromPayload,
  swimIntakeRecap,
  swimIntakeToSubmission,
  toggleInList,
  visibleSwimIntakeSteps,
  type SwimIntakeForm,
  type SwimIntakeStep,
} from "../../lib/swimIntake";
import type { SwimIntakeRow, SwimIntakeSubmission } from "../../lib/swimApi";

const SESSION_COUNTS = [1, 2, 3, 4, 5, 6];
const SESSION_MINUTES = [30, 45, 60, 75, 90];
const POOL_LENGTHS_YD = [25, 33, 50];
const POOL_LENGTHS_M = [25, 33, 50];
const RACE_WEEKS = [4, 6, 8, 10, 12, 16];
const TIME_FIELDS: { key: string; label: string }[] = [
  { key: "time_100", label: "100" },
  { key: "time_200", label: "200" },
  { key: "time_400", label: "400" },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function RiseIn({ resetKey, children }: { resetKey: string; children: ReactNode }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    t.setValue(0);
    Animated.timing(t, {
      toValue: 1,
      duration: 440,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [resetKey, t]);
  return (
    <Animated.View
      style={{
        opacity: t,
        transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

interface SwimIntakeCardProps {
  themeMode?: ThemeMode;
  coachName: string;
  coachPhotoUrl?: string | null;
  coachHandle?: string | null;
  coachId?: string | null;
  completed: boolean;
  onSubmit: (submission: SwimIntakeSubmission) => Promise<void>;
  onLoadIntake?: () => Promise<SwimIntakeRow | null>;
  onCompleted?: () => void;
  blocking?: boolean;
  forceOpen?: boolean;
  onGoToHub?: () => void;
}

export function SwimIntakeCard({
  themeMode = "dark",
  coachName,
  coachPhotoUrl,
  coachHandle,
  coachId,
  completed,
  onSubmit,
  onLoadIntake,
  onCompleted,
  blocking = false,
  forceOpen = false,
  onGoToHub,
}: SwimIntakeCardProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  const coachFirst =
    coachName.trim().split(/\s+/)[0] || coachName.trim() || "Your coach";

  const [phase, setPhase] = useState<"welcome" | "flow" | "done">(
    blocking || forceOpen ? "welcome" : "flow",
  );
  const [isOpen, setIsOpen] = useState(blocking || forceOpen || !completed);
  const [form, setForm] = useState<SwimIntakeForm>({ ...EMPTY_SWIM_INTAKE });
  const [stepIndex, setStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = useMemo(() => visibleSwimIntakeSteps(form), [form]);
  const safeIndex = Math.min(stepIndex, Math.max(steps.length - 1, 0));
  const step = steps[safeIndex];
  const isLast = safeIndex >= steps.length - 1;
  const canAdvance = step ? canAdvanceSwimIntake(step, form) : false;
  const questionNumber = safeIndex + 1;
  const questionTotal = steps.length;
  const progress =
    questionTotal > 0 ? Math.round((questionNumber / questionTotal) * 100) : 0;
  const isOptionalStep = step?.id === "times" || step?.id === "race";

  useEffect(() => {
    if (forceOpen && !completed) {
      setIsOpen(true);
      setPhase("welcome");
    }
  }, [completed, forceOpen]);

  useEffect(() => {
    if (!isOpen || phase !== "flow" || !onLoadIntake) return;
    let cancelled = false;
    setLoading(true);
    onLoadIntake()
      .then((row) => {
        if (cancelled || !row?.payload) return;
        setForm(swimIntakeFromPayload(row.payload));
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, onLoadIntake, phase]);

  // Keep step index valid when branching adds/removes steps.
  useEffect(() => {
    if (stepIndex > steps.length - 1) {
      setStepIndex(Math.max(0, steps.length - 1));
    }
  }, [stepIndex, steps.length]);

  const patch = useCallback((next: Partial<SwimIntakeForm>) => {
    setForm((prev) => ({ ...prev, ...next }));
  }, []);

  const openIntake = useCallback((resumeFlow: boolean) => {
    hapticLightTap();
    setError(null);
    setStepIndex(0);
    setPhase(resumeFlow ? "flow" : "welcome");
    setIsOpen(true);
  }, []);

  const close = useCallback(() => {
    if (blocking) return;
    setIsOpen(false);
    setPhase("welcome");
    setStepIndex(0);
    setError(null);
  }, [blocking]);

  const go = useCallback(
    (delta: number) => {
      hapticLightTap();
      setError(null);
      setStepIndex((i) => {
        const next = i + delta;
        if (next < 0) {
          setPhase("welcome");
          return 0;
        }
        return Math.min(Math.max(0, next), Math.max(steps.length - 1, 0));
      });
    },
    [steps.length],
  );

  const handleSubmit = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await onSubmit(swimIntakeToSubmission(form));
      setPhase("done");
    } catch {
      setError("Couldn't save your brief. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }, [form, onSubmit]);

  const advanceFromFooter = useCallback(async () => {
    if (!canAdvance || saving) return;
    if (isLast) {
      await handleSubmit();
      return;
    }
    go(1);
  }, [canAdvance, go, handleSubmit, isLast, saving]);

  const avatarSource = resolveCreatorAvatarOrNull({
    id: coachId ?? undefined,
    handle: coachHandle ?? undefined,
    avatarUrl: coachPhotoUrl ?? undefined,
    preferRemote: true,
  });

  const nextLabel =
    step?.kind === "recap" ? `Send to ${coachFirst}` : "Continue";

  const renderFlow = () => {
    if (phase === "welcome") {
      return (
        <View
          style={[
            styles.welcomeWrap,
            {
              paddingTop: Math.max(insets.top + 24, 80),
              paddingBottom: Math.max(insets.bottom + 20, 40),
            },
          ]}
        >
          <View style={styles.glow} pointerEvents="none" />
          {onGoToHub ? (
            <View
              style={[styles.welcomeHubTop, { top: Math.max(insets.top + 8, 16) }]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Go to hub"
                hitSlop={6}
                onPress={() => {
                  hapticLightTap();
                  onGoToHub();
                }}
                style={({ pressed }) => [
                  styles.welcomeHubBtn,
                  {
                    borderColor:
                      theme.mode === "dark"
                        ? "rgba(255,255,255,0.22)"
                        : "rgba(15,23,42,0.14)",
                    backgroundColor:
                      theme.mode === "dark"
                        ? "rgba(255,255,255,0.08)"
                        : "rgba(15,23,42,0.05)",
                  },
                  pressed ? styles.welcomeHubBtnPressed : null,
                ]}
              >
                <Ionicons
                  color={
                    theme.mode === "dark"
                      ? "rgba(255,255,255,0.78)"
                      : theme.colors.textSecondary
                  }
                  name="chevron-back"
                  size={16}
                />
                <Text
                  style={[
                    styles.welcomeHubBtnText,
                    {
                      color:
                        theme.mode === "dark"
                          ? "rgba(255,255,255,0.78)"
                          : theme.colors.textSecondary,
                    },
                  ]}
                >
                  Go to hub
                </Text>
              </Pressable>
            </View>
          ) : null}

          <View style={styles.coachAvatarWrap}>
            <View style={styles.coachAvatar}>
              {avatarSource ? (
                <Image
                  source={avatarSource}
                  style={styles.coachAvatarImage}
                  contentFit="cover"
                  transition={0}
                />
              ) : (
                <Ionicons
                  color={theme.colors.background}
                  name="person"
                  size={40}
                />
              )}
            </View>
            <View style={styles.coachBadge} pointerEvents="none">
              <Ionicons
                color={theme.colors.background}
                name="checkmark"
                size={12}
              />
            </View>
          </View>

          <Text style={styles.welcomeEyebrow}>YOUR SWIM COACH</Text>
          <Text style={styles.welcomeTitle}>
            {coachFirst} builds your plan from this.
          </Text>
          <View style={styles.welcomeBullets}>
            {[
              "Ability, goals, and pool setup in your words",
              "About 3 minutes, honest answers",
              "Only your coach sees this",
            ].map((line) => (
              <View key={line} style={styles.welcomeBullet}>
                <View style={styles.welcomeBulletDot} />
                <Text style={styles.welcomeBulletText}>{line}</Text>
              </View>
            ))}
          </View>

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              hapticLightTap();
              setPhase("flow");
              setStepIndex(0);
            }}
            style={styles.cta}
          >
            <Text style={styles.ctaText}>Let's go</Text>
            <Ionicons
              color={theme.colors.background}
              name="arrow-forward"
              size={17}
            />
          </Pressable>
        </View>
      );
    }

    if (phase === "done") {
      return (
        <View style={styles.doneWrap}>
          <View style={styles.glow} pointerEvents="none" />
          <View style={styles.doneCheck}>
            <Ionicons
              color={theme.colors.background}
              name="checkmark"
              size={40}
            />
          </View>
          <Text style={styles.doneTitle}>Sent. {coachFirst} is on it.</Text>
          <Text style={styles.doneBody}>
            Your coach reviews this and builds your swim plan, usually within 48
            hours.
          </Text>
          <View style={styles.donePill}>
            <Text style={styles.donePillText}>
              You can edit your answers anytime
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              hapticLightTap();
              if (blocking) {
                onCompleted?.();
                return;
              }
              setIsOpen(false);
              onCompleted?.();
            }}
            style={[styles.cta, styles.doneCta]}
          >
            <Text style={styles.ctaText}>Done</Text>
          </Pressable>
        </View>
      );
    }

    return (
      <View style={styles.flex}>
        <View style={[styles.progressRow, { paddingTop: insets.top + 10 }]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              if (safeIndex > 0) {
                go(-1);
                return;
              }
              setPhase("welcome");
              if (!blocking) close();
            }}
            style={styles.backBtn}
          >
            <Ionicons
              color={theme.colors.textSecondary}
              name="chevron-back"
              size={16}
            />
          </Pressable>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress}%` }]} />
          </View>
          <Text style={styles.progressCount} translate={false}>
            {step?.kind === "recap"
              ? "✓"
              : `${questionNumber} / ${questionTotal}`}
          </Text>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollBody}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.flex}
        >
          {loading ? (
            <ActivityIndicator
              color={theme.colors.primary}
              style={{ marginBottom: 16 }}
            />
          ) : null}
          {step ? (
            <RiseIn resetKey={step.id}>
              <Text style={styles.eyebrow} translate={false}>
                {step.kind === "recap"
                  ? "FINAL CHECK"
                  : `QUESTION ${String(questionNumber).padStart(2, "0")} / ${questionTotal}`}
              </Text>
              <Text style={styles.qTitle}>{step.title}</Text>
              {step.subtitle ? (
                <Text style={styles.qSub}>{step.subtitle}</Text>
              ) : null}
              <View style={styles.qBody}>
                <StepBody
                  step={step}
                  form={form}
                  patch={patch}
                  styles={styles}
                  theme={theme}
                />
              </View>
            </RiseIn>
          ) : null}
        </ScrollView>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <View style={[styles.footer, { paddingBottom: insets.bottom + 20 }]}>
          <View style={styles.footerRow}>
            {safeIndex > 0 || phase === "flow" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Go back"
                onPress={() => {
                  if (safeIndex > 0) go(-1);
                  else setPhase("welcome");
                }}
                style={styles.footerBackBtn}
              >
                <Ionicons
                  color={theme.colors.textSecondary}
                  name="arrow-back"
                  size={16}
                />
                <Text style={styles.footerBackText}>Back</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={!canAdvance || saving}
              onPress={() => void advanceFromFooter()}
              style={[
                styles.cta,
                styles.footerCta,
                !canAdvance || saving ? styles.ctaDisabled : null,
              ]}
            >
              {saving ? (
                <ActivityIndicator
                  color={theme.colors.background}
                  size="small"
                />
              ) : null}
              <Text style={styles.ctaText}>
                {saving ? "Sending…" : nextLabel}
              </Text>
              {!saving ? (
                <Ionicons
                  color={theme.colors.background}
                  name="arrow-forward"
                  size={16}
                />
              ) : null}
            </Pressable>
          </View>
          {isOptionalStep ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => go(1)}
              style={styles.skipBtn}
            >
              <Text style={styles.skipText}>Skip</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  };

  const modalContent = (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.modalRoot}
    >
      {renderFlow()}
    </KeyboardAvoidingView>
  );

  if (completed) {
    return (
      <>
        <View style={styles.completeCard}>
          <View style={styles.completeIcon}>
            <Ionicons
              color={theme.colors.background}
              name="checkmark"
              size={21}
            />
          </View>
          <View style={styles.completeCopy}>
            <View style={styles.cardEyebrowRow}>
              <Text style={styles.cardEyebrow}>BRIEF RECEIVED</Text>
            </View>
            <Text style={styles.completeTitle}>Plan in progress</Text>
            <Text style={styles.completeBody}>
              We'll notify you when it's ready.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => openIntake(true)}
              style={({ pressed }) => [
                styles.editButton,
                pressed ? styles.editButtonPressed : null,
              ]}
            >
              <Ionicons
                color={theme.colors.primary}
                name="create-outline"
                size={14}
              />
              <Text style={styles.editButtonText}>Update my brief</Text>
            </Pressable>
          </View>
        </View>
        <FitFoModal
          animationType="slide"
          presentationStyle="fullScreen"
          visible={isOpen}
          onRequestClose={close}
        >
          {modalContent}
        </FitFoModal>
      </>
    );
  }

  if (blocking && !completed) {
    return <View style={styles.blockingRoot}>{modalContent}</View>;
  }

  return (
    <>
      <Pressable
        accessibilityLabel="Start your swim intake"
        accessibilityRole="button"
        onPress={() => openIntake(false)}
        style={({ pressed }) => [
          styles.intakeCard,
          pressed ? styles.intakeCardPressed : null,
        ]}
      >
        <LinearGradient
          colors={[
            hexToRgba(theme.colors.primary, 0.24),
            hexToRgba(theme.colors.primary, 0.06),
          ]}
          pointerEvents="none"
          style={styles.intakeGlow}
        />
        <View style={styles.intakeTopRow}>
          <View style={styles.intakeIcon}>
            <Ionicons
              color={theme.colors.background}
              name="clipboard-outline"
              size={21}
            />
          </View>
          <View style={styles.requiredPill}>
            <View style={styles.requiredDot} />
            <Text style={styles.requiredText}>START HERE</Text>
          </View>
        </View>
        <Text style={styles.intakeTitle}>Tell {coachFirst} about you</Text>
        <Text style={styles.intakeBody}>
          Answer a few quick questions so {coachFirst} can build your swim plan.
        </Text>
        <View style={styles.intakeCtaRow}>
          <Text style={styles.intakeCtaText}>Start questionnaire</Text>
          <Ionicons
            color={theme.colors.primary}
            name="arrow-forward"
            size={16}
          />
        </View>
      </Pressable>
      <FitFoModal
        animationType="slide"
        presentationStyle="fullScreen"
        visible={isOpen}
        onRequestClose={close}
      >
        {modalContent}
      </FitFoModal>
    </>
  );
}

function StepBody({
  step,
  form,
  patch,
  styles,
  theme,
}: {
  step: SwimIntakeStep;
  form: SwimIntakeForm;
  patch: (next: Partial<SwimIntakeForm>) => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  if (step.kind === "single" && step.options && step.field) {
    const field = step.field;
    const value = String(form[field] ?? "");
    return (
      <View style={styles.optList}>
        {step.options.map((option) => {
          const selected = value === option.value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => {
                hapticLightTap();
                patch({ [field]: option.value } as Partial<SwimIntakeForm>);
              }}
              style={[styles.optRow, selected ? styles.optRowSelected : null]}
            >
              <View style={styles.optRowTop}>
                <Text
                  style={[styles.optText, selected ? styles.optTextSelected : null]}
                >
                  {option.label}
                </Text>
                {selected ? (
                  <Ionicons
                    color={theme.colors.primary}
                    name="checkmark"
                    size={18}
                  />
                ) : null}
              </View>
              {option.hint ? (
                <Text
                  style={[
                    styles.optHint,
                    selected ? styles.optHintSelected : null,
                  ]}
                >
                  {option.hint}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
        {step.id === "units" ? (
          <>
            <Text style={styles.promptLabel}>Pool length</Text>
            <View style={styles.pillWrap}>
              {(form.unit === "m" ? POOL_LENGTHS_M : POOL_LENGTHS_YD).map(
                (length) => {
                  const selected = form.pool_length === length;
                  return (
                    <Pressable
                      key={length}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => {
                        hapticLightTap();
                        patch({ pool_length: length });
                      }}
                      style={[styles.pill, selected ? styles.pillSelected : null]}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          selected ? styles.pillTextSelected : null,
                        ]}
                        translate={false}
                      >
                        {length} {form.unit}
                      </Text>
                    </Pressable>
                  );
                },
              )}
            </View>
          </>
        ) : null}
      </View>
    );
  }

  if (step.kind === "multi" && step.options && step.field) {
    const field = step.field;
    const selected =
      field === "environment"
        ? normalizeEnvironments(form.environment)
        : asStringList(form[field]);
    const useRows = step.options.some((option) => Boolean(option.hint));
    if (useRows) {
      return (
        <View style={styles.optList}>
          {step.options.map((option) => {
            const on = selected.includes(option.value);
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  hapticLightTap();
                  patch({
                    [field]: toggleInList(selected, option.value),
                  } as Partial<SwimIntakeForm>);
                }}
                style={[styles.optRow, on ? styles.optRowSelected : null]}
              >
                <View style={styles.optRowTop}>
                  <Text
                    style={[styles.optText, on ? styles.optTextSelected : null]}
                  >
                    {option.label}
                  </Text>
                  {on ? (
                    <Ionicons
                      color={theme.colors.primary}
                      name="checkmark"
                      size={18}
                    />
                  ) : null}
                </View>
                {option.hint ? (
                  <Text
                    style={[styles.optHint, on ? styles.optHintSelected : null]}
                  >
                    {option.hint}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      );
    }
    return (
      <View style={styles.pillWrap}>
        {step.options.map((option) => {
          const on = selected.includes(option.value);
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => {
                hapticLightTap();
                patch({
                  [field]: toggleInList(selected, option.value),
                } as Partial<SwimIntakeForm>);
              }}
              style={[styles.pill, on ? styles.pillSelected : null]}
            >
              <Text
                style={[styles.pillText, on ? styles.pillTextSelected : null]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  }

  if (step.kind === "times") {
    return (
      <View style={styles.statsWrap}>
        {TIME_FIELDS.map((field) => (
          <View key={field.key} style={styles.statRow}>
            <Text style={styles.statLabel} translate={false}>
              {field.label} {form.unit}
            </Text>
            <TextInput
              style={styles.statInput}
              value={form.times[field.key] ?? ""}
              onChangeText={(text) =>
                patch({ times: { ...form.times, [field.key]: text } })
              }
              placeholder="mm:ss"
              placeholderTextColor={theme.colors.textMuted}
              keyboardType="numbers-and-punctuation"
              maxLength={8}
            />
          </View>
        ))}
      </View>
    );
  }

  if (step.kind === "number" && step.id === "race") {
    return (
      <View style={styles.pillWrap}>
        {RACE_WEEKS.map((weeks) => {
          const selected = form.race_week === weeks;
          return (
            <Pressable
              key={weeks}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => {
                hapticLightTap();
                patch({ race_week: selected ? null : weeks });
              }}
              style={[styles.pill, selected ? styles.pillSelected : null]}
            >
              <Text
                style={[
                  styles.pillText,
                  selected ? styles.pillTextSelected : null,
                ]}
                translate={false}
              >
                {weeks} weeks
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  }

  if (step.kind === "number" && step.id === "availability") {
    return (
      <View style={styles.optList}>
        <Text style={styles.promptLabel}>Sessions per week</Text>
        <View style={styles.pillWrap}>
          {SESSION_COUNTS.map((count) => {
            const selected = form.sessions_per_week === count;
            return (
              <Pressable
                key={count}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  hapticLightTap();
                  patch({ sessions_per_week: count });
                }}
                style={[styles.pill, selected ? styles.pillSelected : null]}
              >
                <Text
                  style={[
                    styles.pillText,
                    selected ? styles.pillTextSelected : null,
                  ]}
                  translate={false}
                >
                  {count}x
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.promptLabel}>Time per session</Text>
        <View style={styles.pillWrap}>
          {SESSION_MINUTES.map((minutes) => {
            const selected = form.session_minutes === minutes;
            return (
              <Pressable
                key={minutes}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  hapticLightTap();
                  patch({ session_minutes: minutes });
                }}
                style={[styles.pill, selected ? styles.pillSelected : null]}
              >
                <Text
                  style={[
                    styles.pillText,
                    selected ? styles.pillTextSelected : null,
                  ]}
                  translate={false}
                >
                  {minutes} min
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  if (step.kind === "recap") {
    return (
      <View style={styles.reviewWrap}>
        <View style={styles.reviewGroup}>
          <Text style={styles.reviewGroupTitle}>Your brief</Text>
          {swimIntakeRecap(form).map((row) => (
            <View key={row.label} style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>{row.label}</Text>
              <Text style={styles.reviewValue} translate={false}>
                {row.value}
              </Text>
            </View>
          ))}
        </View>
      </View>
    );
  }

  return null;
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const c = theme.colors;
  return StyleSheet.create({
    flex: { flex: 1 },
    blockingRoot: { flex: 1, backgroundColor: c.background },
    modalRoot: { flex: 1, backgroundColor: c.background },

    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 2,
      color: c.primaryBright,
    },
    qTitle: {
      fontFamily: F.display,
      fontSize: 30,
      lineHeight: 34,
      color: c.textPrimary,
      marginTop: 8,
    },
    qSub: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: c.textMuted,
      marginTop: 10,
    },
    qBody: { marginTop: 24 },
    scrollBody: {
      paddingHorizontal: 24,
      paddingTop: 22,
      paddingBottom: 24,
      flexGrow: 1,
      justifyContent: "center",
    },

    progressRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 20,
    },
    backBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: c.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    progressTrack: {
      flex: 1,
      height: 4,
      borderRadius: 999,
      backgroundColor: c.surfaceMuted,
      overflow: "hidden",
    },
    progressFill: {
      height: "100%",
      borderRadius: 999,
      backgroundColor: c.primary,
    },
    progressCount: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },

    optList: { gap: 10 },
    optRow: {
      backgroundColor: c.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 15,
      paddingHorizontal: 16,
    },
    optRowSelected: {
      borderColor: c.primary,
      backgroundColor: hexToRgba(c.primary, 0.14),
    },
    optRowTop: { flexDirection: "row", alignItems: "center", gap: 10 },
    optText: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 16,
      lineHeight: 21,
      color: c.textPrimary,
    },
    optTextSelected: { color: c.primarySoftText },
    optHint: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
      marginTop: 6,
    },
    optHintSelected: { color: c.primaryBright },

    pillWrap: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
    pill: {
      minHeight: 46,
      justifyContent: "center",
      borderRadius: 14,
      paddingVertical: 11,
      paddingHorizontal: 15,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    pillSelected: {
      backgroundColor: hexToRgba(c.primary, 0.18),
      borderColor: c.primary,
    },
    pillText: { fontFamily: F.bold, fontSize: 14, color: c.textSecondary },
    pillTextSelected: { color: c.primaryBright },

    promptLabel: {
      fontFamily: F.bold,
      fontSize: 10.5,
      letterSpacing: 1.5,
      textTransform: "uppercase",
      color: c.textMuted,
      marginTop: 8,
      marginBottom: 10,
    },

    statsWrap: { gap: 14 },
    statRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: 18,
      paddingVertical: 8,
      paddingHorizontal: 16,
      minHeight: 60,
    },
    statLabel: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    statInput: {
      minWidth: 90,
      textAlign: "right",
      color: c.textPrimary,
      fontFamily: F.black,
      fontSize: 22,
    },

    reviewWrap: { gap: 14 },
    reviewGroup: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 6,
    },
    reviewGroupTitle: {
      fontFamily: F.black,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.textMuted,
      paddingTop: 12,
      paddingBottom: 4,
    },
    reviewRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 11,
      borderTopWidth: 1,
      borderTopColor: c.borderSoft,
    },
    reviewLabel: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    reviewValue: {
      flex: 1,
      textAlign: "right",
      fontFamily: F.bold,
      fontSize: 13,
      lineHeight: 18,
      color: c.textPrimary,
    },

    welcomeWrap: {
      flex: 1,
      justifyContent: "flex-end",
      paddingHorizontal: 24,
      paddingBottom: 40,
      paddingTop: 80,
      overflow: "hidden",
    },
    glow: {
      position: "absolute",
      top: -40,
      left: -40,
      width: 280,
      height: 280,
      borderRadius: 140,
      backgroundColor: hexToRgba(theme.colors.primary, 0.12),
    },
    coachAvatarWrap: {
      width: 112,
      height: 112,
      alignItems: "center",
      justifyContent: "center",
      position: "relative",
      zIndex: 2,
    },
    coachAvatar: {
      width: 104,
      height: 104,
      borderRadius: 52,
      backgroundColor: c.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    coachAvatarImage: { width: "100%", height: "100%" },
    coachBadge: {
      position: "absolute",
      right: 0,
      bottom: 0,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: c.primary,
      borderWidth: 3,
      borderColor: c.background,
      alignItems: "center",
      justifyContent: "center",
      zIndex: 20,
      elevation: 8,
    },
    welcomeEyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 2,
      color: c.primaryBright,
      marginTop: 22,
    },
    welcomeTitle: {
      fontFamily: F.display,
      fontSize: 34,
      lineHeight: 38,
      color: c.textPrimary,
      marginTop: 8,
    },
    welcomeBullets: { gap: 12, marginTop: 22 },
    welcomeBullet: { flexDirection: "row", alignItems: "center", gap: 10 },
    welcomeBulletDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: c.primary,
    },
    welcomeBulletText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      color: c.textSecondary,
    },
    welcomeHubTop: { position: "absolute", left: 16, zIndex: 2 },
    welcomeHubBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
    },
    welcomeHubBtnPressed: { opacity: 0.82 },
    welcomeHubBtnText: {
      fontFamily: F.semiBold,
      fontSize: 14,
      letterSpacing: -0.2,
    },

    doneWrap: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 32,
      paddingBottom: 40,
      overflow: "hidden",
    },
    doneCheck: {
      width: 88,
      height: 88,
      borderRadius: 44,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    doneTitle: {
      fontFamily: F.display,
      fontSize: 32,
      lineHeight: 36,
      color: c.textPrimary,
      marginTop: 28,
      textAlign: "center",
    },
    doneBody: {
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
      marginTop: 12,
      textAlign: "center",
    },
    donePill: {
      marginTop: 22,
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    donePillText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },

    cta: {
      marginTop: 26,
      height: 56,
      borderRadius: 18,
      backgroundColor: c.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      ...theme.shadows.primary,
    },
    doneCta: { alignSelf: "stretch" },
    ctaText: { fontFamily: F.black, fontSize: 16, color: c.background },
    ctaDisabled: { opacity: 0.7 },

    footer: { gap: 10, paddingHorizontal: 24, paddingTop: 14 },
    footerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    footerCta: { flex: 1, height: 52, marginTop: 0, borderRadius: 17 },
    footerBackBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      height: 52,
      paddingHorizontal: 16,
      borderRadius: 17,
      backgroundColor: c.surfaceMuted,
    },
    footerBackText: { fontFamily: F.bold, fontSize: 14, color: c.textSecondary },
    skipBtn: {
      paddingHorizontal: 10,
      minHeight: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    skipText: { fontFamily: F.bold, fontSize: 14, color: c.textMuted },
    errorText: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.error,
      paddingHorizontal: 24,
      paddingTop: 6,
    },

    completeCard: {
      flexDirection: "row",
      gap: 10,
      borderRadius: 14,
      padding: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
    },
    completeIcon: {
      width: 34,
      height: 34,
      borderRadius: 10,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    completeCopy: { flex: 1, gap: 3 },
    cardEyebrowRow: { minHeight: 16, justifyContent: "center" },
    cardEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.9,
      color: c.textMuted,
    },
    completeTitle: {
      fontFamily: F.bold,
      fontSize: 15,
      lineHeight: 20,
      letterSpacing: -0.2,
      color: c.textPrimary,
    },
    completeBody: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: c.textSecondary,
    },
    editButton: {
      marginTop: 4,
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 6,
    },
    editButtonPressed: { opacity: 0.8 },
    editButtonText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.primary,
    },

    intakeCard: {
      borderRadius: 20,
      padding: 18,
      overflow: "hidden",
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      gap: 10,
    },
    intakeCardPressed: { opacity: 0.92 },
    intakeGlow: {
      ...StyleSheet.absoluteFillObject,
    },
    intakeTopRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    intakeIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    requiredPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: hexToRgba(c.primary, 0.14),
    },
    requiredDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: c.primary,
    },
    requiredText: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1,
      color: c.primaryBright,
    },
    intakeTitle: {
      fontFamily: F.display,
      fontSize: 24,
      lineHeight: 28,
      color: c.textPrimary,
    },
    intakeBody: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
    },
    intakeCtaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 4,
    },
    intakeCtaText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.primary,
    },
  });
}
