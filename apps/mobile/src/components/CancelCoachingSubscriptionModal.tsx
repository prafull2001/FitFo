/**
 * Comprehensive exit survey required before cancelling a coaching subscription.
 * Server enforces the same mins + AI quality review; this UI only pre-gates.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";

import { FitFoModal } from "../lib/appInsets";
import { Text, TextInput } from "./LocalizedText";
import {
  CHECKIN_OPTIONS,
  MIN_PRIMARY_REASONS,
  MIN_RETENTION_LEVERS,
  PRIMARY_REASON_OPTIONS,
  RESPONSIVENESS_OPTIONS,
  RETENTION_LEVER_OPTIONS,
  RETURN_OPTIONS,
  TALKED_TO_COACH_OPTIONS,
  TENURE_OPTIONS,
  TEXT_FIELDS,
  VALUE_OPTIONS,
  type ChoiceOption,
  type TextFieldId,
} from "../lib/coachingCancelSurvey";
import {
  cancelTextQualityIssue,
  countCancelWords,
} from "../lib/cancelTextQuality";
import type { CoachingCancelSurveyPayload } from "../lib/api";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { CoachingSubscriptionState } from "../lib/api";

export interface CancelCoachingSubmit {
  entitlementId: string;
  survey: CoachingCancelSurveyPayload;
}

interface CancelCoachingSubscriptionModalProps {
  visible: boolean;
  subscriptions: CoachingSubscriptionState[];
  isSubmitting?: boolean;
  submitError?: string | null;
  fieldErrors?: Record<string, string> | null;
  onSubmit: (payload: CancelCoachingSubmit) => void;
  onClose: () => void;
  themeMode?: ThemeMode;
}

type Texts = Record<TextFieldId, string>;

const EMPTY_TEXTS: Texts = {
  primary_reason_detail: "",
  retention_needs: "",
  what_we_could_do_differently: "",
  least_valuable: "",
  most_frustrating: "",
  coach_feedback: "",
  product_feedback: "",
  anything_else: "",
};

function toggleValue(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

export function CancelCoachingSubscriptionModal({
  visible,
  subscriptions,
  isSubmitting = false,
  submitError = null,
  fieldErrors = null,
  onSubmit,
  onClose,
  themeMode = "dark",
}: CancelCoachingSubscriptionModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [entitlementId, setEntitlementId] = useState<string | null>(null);
  const [primaryReasons, setPrimaryReasons] = useState<string[]>([]);
  const [tenure, setTenure] = useState<string | null>(null);
  const [checkinFrequency, setCheckinFrequency] = useState<string | null>(null);
  const [coachResponsiveness, setCoachResponsiveness] = useState<string | null>(
    null,
  );
  const [valueForMoney, setValueForMoney] = useState<string | null>(null);
  const [wouldReturn, setWouldReturn] = useState<string | null>(null);
  const [retentionLevers, setRetentionLevers] = useState<string[]>([]);
  const [talkedToCoach, setTalkedToCoach] = useState<string | null>(null);
  const [texts, setTexts] = useState<Texts>(EMPTY_TEXTS);
  const [confirmPeriodEnd, setConfirmPeriodEnd] = useState(false);
  const [confirmRetention, setConfirmRetention] = useState(false);
  const [confirmHonest, setConfirmHonest] = useState(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const cardTranslate = useRef(new Animated.Value(16)).current;

  const resetForm = () => {
    setEntitlementId(null);
    setPrimaryReasons([]);
    setTenure(null);
    setCheckinFrequency(null);
    setCoachResponsiveness(null);
    setValueForMoney(null);
    setWouldReturn(null);
    setRetentionLevers([]);
    setTalkedToCoach(null);
    setTexts(EMPTY_TEXTS);
    setConfirmPeriodEnd(false);
    setConfirmRetention(false);
    setConfirmHonest(false);
    setAttemptedSubmit(false);
  };

  useEffect(() => {
    if (!visible) {
      const handle = setTimeout(resetForm, 280);
      cardOpacity.setValue(0);
      cardTranslate.setValue(16);
      return () => clearTimeout(handle);
    }

    if (subscriptions.length === 1) {
      setEntitlementId(subscriptions[0]!.entitlementId);
    }

    Animated.parallel([
      Animated.timing(cardOpacity, {
        toValue: 1,
        duration: 200,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.spring(cardTranslate, {
        toValue: 0,
        friction: 7,
        tension: 100,
        useNativeDriver: true,
      }),
    ]).start();
  }, [cardOpacity, cardTranslate, subscriptions, visible]);

  const localFieldErrors = useMemo(() => {
    const errors: Record<string, string> = {};
    if (primaryReasons.length < MIN_PRIMARY_REASONS) {
      errors.primary_reasons = `Select at least ${MIN_PRIMARY_REASONS}`;
    }
    if (!tenure) errors.tenure = "Required";
    if (!checkinFrequency) errors.checkin_frequency = "Required";
    if (!coachResponsiveness) errors.coach_responsiveness = "Required";
    if (!valueForMoney) errors.value_for_money = "Required";
    if (!wouldReturn) errors.would_return = "Required";
    if (retentionLevers.length < MIN_RETENTION_LEVERS) {
      errors.retention_levers = `Select at least ${MIN_RETENTION_LEVERS}`;
    }
    if (!talkedToCoach) errors.talked_to_coach = "Required";
    for (const field of TEXT_FIELDS) {
      const issue = cancelTextQualityIssue(texts[field.id], {
        minChars: field.minChars,
        minWords: field.minWords,
        minUniqueWords: Math.max(7, Math.floor(field.minWords / 2)),
        prompt: field.prompt,
      });
      if (issue) errors[field.id] = issue;
    }
    if (!confirmPeriodEnd) errors.confirm_period_end = "Required";
    if (!confirmRetention) errors.confirm_considered_retention = "Required";
    if (!confirmHonest) errors.confirm_answers_honest = "Required";
    return errors;
  }, [
    checkinFrequency,
    coachResponsiveness,
    confirmHonest,
    confirmPeriodEnd,
    confirmRetention,
    primaryReasons.length,
    retentionLevers.length,
    talkedToCoach,
    tenure,
    texts,
    valueForMoney,
    wouldReturn,
  ]);

  const mergedErrors = useMemo(
    () => ({ ...localFieldErrors, ...(fieldErrors || {}) }),
    [fieldErrors, localFieldErrors],
  );

  const canSubmit =
    Boolean(entitlementId) &&
    Object.keys(localFieldErrors).length === 0 &&
    !isSubmitting;

  const handleSubmit = () => {
    setAttemptedSubmit(true);
    if (!canSubmit || !entitlementId || !tenure || !checkinFrequency) return;
    if (!coachResponsiveness || !valueForMoney || !wouldReturn || !talkedToCoach) {
      return;
    }
    onSubmit({
      entitlementId,
      survey: {
        primary_reasons: primaryReasons,
        tenure,
        checkin_frequency: checkinFrequency,
        coach_responsiveness: coachResponsiveness,
        value_for_money: valueForMoney,
        would_return: wouldReturn,
        retention_levers: retentionLevers,
        talked_to_coach: talkedToCoach,
        primary_reason_detail: texts.primary_reason_detail.trim(),
        retention_needs: texts.retention_needs.trim(),
        what_we_could_do_differently: texts.what_we_could_do_differently.trim(),
        least_valuable: texts.least_valuable.trim(),
        most_frustrating: texts.most_frustrating.trim(),
        coach_feedback: texts.coach_feedback.trim(),
        product_feedback: texts.product_feedback.trim(),
        anything_else: texts.anything_else.trim(),
        confirm_period_end: true,
        confirm_considered_retention: true,
        confirm_answers_honest: true,
      },
    });
  };

  const renderChips = (
    options: ChoiceOption[],
    selected: string | string[] | null,
    onPick: (id: string) => void,
    multi = false,
  ) => (
    <View style={styles.reasonsList}>
      {options.map((entry) => {
        const isSelected = Array.isArray(selected)
          ? selected.includes(entry.id)
          : selected === entry.id;
        return (
          <Pressable
            key={entry.id}
            accessibilityRole={multi ? "checkbox" : "button"}
            accessibilityState={{ selected: isSelected }}
            onPress={() => onPick(entry.id)}
            style={[styles.chip, isSelected ? styles.chipSelected : null]}
          >
            <Text
              style={[
                styles.chipText,
                isSelected ? styles.chipTextSelected : null,
              ]}
            >
              {entry.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  const renderConfirm = (
    key: string,
    label: string,
    value: boolean,
    setValue: (next: boolean) => void,
  ) => (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value }}
      onPress={() => setValue(!value)}
      style={[styles.confirmRow, value ? styles.confirmRowSelected : null]}
    >
      <Ionicons
        color={value ? "#151515" : theme.colors.textMuted}
        name={value ? "checkbox" : "square-outline"}
        size={22}
      />
      <Text style={[styles.confirmText, value ? styles.confirmTextSelected : null]}>
        {label}
      </Text>
      {mergedErrors[key] ? (
        <Text style={styles.fieldErrorInline}>{mergedErrors[key]}</Text>
      ) : null}
    </Pressable>
  );

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.root}
      >
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.backdropPressable}
        >
          <BlurView
            intensity={Platform.OS === "ios" ? 48 : 72}
            style={styles.blur}
            tint={theme.mode === "dark" ? "dark" : "light"}
          />
          <View
            pointerEvents="none"
            style={[
              styles.blurTint,
              theme.mode === "dark"
                ? { backgroundColor: "rgba(0, 0, 0, 0.42)" }
                : { backgroundColor: "rgba(18, 25, 48, 0.22)" },
            ]}
          />
        </Pressable>

        <View pointerEvents="box-none" style={styles.cardRail}>
          <Animated.View
            style={[
              styles.card,
              {
                opacity: cardOpacity,
                transform: [{ translateY: cardTranslate }],
              },
            ]}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.scrollContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.header}>
                <Text accessibilityRole="header" style={styles.title}>
                  Cancel coaching
                </Text>
                <Pressable
                  accessibilityLabel="Close"
                  accessibilityRole="button"
                  hitSlop={10}
                  onPress={onClose}
                  style={styles.closeButton}
                >
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="close"
                    size={20}
                  />
                </Pressable>
              </View>

              <Text style={styles.body}>
                Your coaching access continues until the end of the paid period.
                Every question below is mandatory — nothing is optional. We
                review your answers before your subscription is set to end at
                period close.
              </Text>

              {subscriptions.length > 1 ? (
                <View style={styles.subPicker}>
                  <Text style={styles.sectionLabel}>Which subscription?</Text>
                  {subscriptions.map((sub) => {
                    const selected = sub.entitlementId === entitlementId;
                    const label =
                      [sub.coachName, sub.offerName].filter(Boolean).join(" · ") ||
                      "Coaching subscription";
                    return (
                      <Pressable
                        key={sub.entitlementId}
                        accessibilityRole="button"
                        onPress={() => setEntitlementId(sub.entitlementId)}
                        style={[
                          styles.chip,
                          selected ? styles.chipSelected : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            selected ? styles.chipTextSelected : null,
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <Text style={styles.sectionLabel}>
                Why are you cancelling? (select all that apply)
              </Text>
              {renderChips(
                PRIMARY_REASON_OPTIONS,
                primaryReasons,
                (id) => setPrimaryReasons((prev) => toggleValue(prev, id)),
                true,
              )}
              {mergedErrors.primary_reasons ? (
                <Text style={styles.fieldError}>{mergedErrors.primary_reasons}</Text>
              ) : null}

              <Text style={styles.sectionLabel}>How long were you in coaching?</Text>
              {renderChips(TENURE_OPTIONS, tenure, setTenure)}

              <Text style={styles.sectionLabel}>
                How often did you complete check-ins?
              </Text>
              {renderChips(CHECKIN_OPTIONS, checkinFrequency, setCheckinFrequency)}

              <Text style={styles.sectionLabel}>
                How responsive was your coach?
              </Text>
              {renderChips(
                RESPONSIVENESS_OPTIONS,
                coachResponsiveness,
                setCoachResponsiveness,
              )}

              <Text style={styles.sectionLabel}>Value for money?</Text>
              {renderChips(VALUE_OPTIONS, valueForMoney, setValueForMoney)}

              <Text style={styles.sectionLabel}>
                Would you return to coaching later?
              </Text>
              {renderChips(RETURN_OPTIONS, wouldReturn, setWouldReturn)}

              <Text style={styles.sectionLabel}>
                What might have kept you? (pick at least 2)
              </Text>
              {renderChips(
                RETENTION_LEVER_OPTIONS,
                retentionLevers,
                (id) => setRetentionLevers((prev) => toggleValue(prev, id)),
                true,
              )}
              {mergedErrors.retention_levers ? (
                <Text style={styles.fieldError}>{mergedErrors.retention_levers}</Text>
              ) : null}

              <Text style={styles.sectionLabel}>
                Did you talk to your coach before cancelling?
              </Text>
              {renderChips(TALKED_TO_COACH_OPTIONS, talkedToCoach, setTalkedToCoach)}

              {TEXT_FIELDS.map((field) => {
                const value = texts[field.id];
                const len = value.trim().length;
                const words = countCancelWords(value);
                const qualityIssue = cancelTextQualityIssue(value, {
                  minChars: field.minChars,
                  minWords: field.minWords,
                  minUniqueWords: Math.max(7, Math.floor(field.minWords / 2)),
                  prompt: field.prompt,
                });
                const showError =
                  Boolean(mergedErrors[field.id] || qualityIssue) &&
                  (attemptedSubmit || len > 0);
                const error = mergedErrors[field.id] || qualityIssue;
                const metFloor = !qualityIssue;
                return (
                  <View key={field.id} style={styles.textBlock}>
                    <Text style={styles.sectionLabel}>{field.prompt}</Text>
                    <TextInput
                      multiline
                      maxLength={1200}
                      onChangeText={(next) =>
                        setTexts((prev) => ({ ...prev, [field.id]: next }))
                      }
                      placeholder={`Min ${field.minChars} characters · ${field.minWords} real words`}
                      placeholderTextColor={theme.colors.textMuted}
                      style={styles.textArea}
                      value={value}
                    />
                    <Text
                      style={[
                        styles.charCount,
                        !metFloor ? styles.charCountShort : null,
                      ]}
                    >
                      {len}/{field.minChars} chars · {words}/{field.minWords} words
                    </Text>
                    {showError && error ? (
                      <Text style={styles.fieldError}>{error}</Text>
                    ) : null}
                  </View>
                );
              })}

              <Text style={styles.sectionLabel}>Final confirmations</Text>
              {renderConfirm(
                "confirm_period_end",
                "I understand I keep access until the end of the paid period, then it will not renew.",
                confirmPeriodEnd,
                setConfirmPeriodEnd,
              )}
              {renderConfirm(
                "confirm_considered_retention",
                "I considered staying (retention offer / talking to my coach) and still want to cancel.",
                confirmRetention,
                setConfirmRetention,
              )}
              {renderConfirm(
                "confirm_answers_honest",
                "My answers are honest, specific, and complete.",
                confirmHonest,
                setConfirmHonest,
              )}

              {submitError ? (
                <Text style={styles.submitError}>{submitError}</Text>
              ) : null}

              <Pressable
                accessibilityRole="button"
                disabled={!canSubmit}
                onPress={handleSubmit}
                style={[
                  styles.submitButton,
                  !canSubmit ? styles.submitDisabled : null,
                ]}
              >
                {isSubmitting ? (
                  <ActivityIndicator color="#151515" />
                ) : (
                  <Text style={styles.submitText}>
                    Submit interview & cancel
                  </Text>
                )}
              </Pressable>
              <Text style={styles.footerNote}>
                Short or low-effort answers are rejected. This can take a moment
                while we review your responses.
              </Text>
            </ScrollView>
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </FitFoModal>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: "flex-end",
    },
    backdropPressable: {
      ...StyleSheet.absoluteFillObject,
    },
    blur: {
      ...StyleSheet.absoluteFillObject,
    },
    blurTint: {
      ...StyleSheet.absoluteFillObject,
    },
    cardRail: {
      paddingHorizontal: 16,
      paddingBottom: Platform.OS === "ios" ? 28 : 20,
    },
    card: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.border,
      borderRadius: 22,
      borderWidth: StyleSheet.hairlineWidth,
      maxHeight: "94%",
      overflow: "hidden",
    },
    scrollContent: {
      gap: 12,
      padding: 18,
      paddingBottom: 22,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    title: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 20,
      letterSpacing: -0.3,
    },
    closeButton: {
      alignItems: "center",
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    body: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    subPicker: {
      gap: 8,
    },
    reasonsList: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.border,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    chipSelected: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    chipText: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    chipTextSelected: {
      color: "#151515",
    },
    textBlock: {
      gap: 8,
    },
    textArea: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.border,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
      minHeight: 110,
      padding: 12,
      textAlignVertical: "top",
    },
    charCount: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
      textAlign: "right",
    },
    charCountShort: {
      color: theme.colors.error,
    },
    fieldError: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
    },
    fieldErrorInline: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 11,
      marginTop: 4,
      width: "100%",
    },
    confirmRow: {
      alignItems: "flex-start",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.border,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    confirmRowSelected: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    confirmText: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    confirmTextSelected: {
      color: "#151515",
    },
    submitButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 14,
      justifyContent: "center",
      minHeight: 48,
      marginTop: 4,
    },
    submitDisabled: {
      opacity: 0.45,
    },
    submitText: {
      color: "#151515",
      fontFamily: F.bold,
      fontSize: 15,
    },
    submitError: {
      color: theme.colors.error,
      fontFamily: F.semiBold,
      fontSize: 13,
      lineHeight: 18,
    },
    footerNote: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      textAlign: "center",
    },
  });
}
