/**
 * Required-feedback cancel sheet for coaching subscriptions (Stripe).
 * Unlike FitFo Pro (Apple IAP), coaching cancel can require a reason —
 * Apple's "don't gate cancellation" rule does not apply here.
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
import { CANCEL_REASONS, type CancelReasonId } from "../lib/cancelFeedback";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { CoachingSubscriptionState } from "../lib/api";

const MAX_FREE_TEXT = 600;
const MIN_FREE_TEXT = 8;

export interface CancelCoachingSubmit {
  entitlementId: string;
  reason: string;
}

interface CancelCoachingSubscriptionModalProps {
  visible: boolean;
  subscriptions: CoachingSubscriptionState[];
  isSubmitting?: boolean;
  onSubmit: (payload: CancelCoachingSubmit) => void;
  onClose: () => void;
  themeMode?: ThemeMode;
}

export function CancelCoachingSubscriptionModal({
  visible,
  subscriptions,
  isSubmitting = false,
  onSubmit,
  onClose,
  themeMode = "dark",
}: CancelCoachingSubscriptionModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [entitlementId, setEntitlementId] = useState<string | null>(null);
  const [reason, setReason] = useState<CancelReasonId | null>(null);
  const [freeText, setFreeText] = useState("");
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const cardTranslate = useRef(new Animated.Value(16)).current;

  useEffect(() => {
    if (!visible) {
      const handle = setTimeout(() => {
        setEntitlementId(null);
        setReason(null);
        setFreeText("");
      }, 280);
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

  const trimmed = freeText.trim();
  const canSubmit =
    Boolean(entitlementId) &&
    Boolean(reason) &&
    trimmed.length >= MIN_FREE_TEXT &&
    !isSubmitting;

  const handleSubmit = () => {
    if (!canSubmit || !entitlementId || !reason) return;
    const reasonLabel =
      CANCEL_REASONS.find((entry) => entry.id === reason)?.label ?? reason;
    onSubmit({
      entitlementId,
      reason: `${reasonLabel}: ${trimmed}`.slice(0, 1000),
    });
  };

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
                Tell us why you&apos;re cancelling — this is required and goes to
                the FitFo team.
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

              <Text style={styles.sectionLabel}>Reason</Text>
              <View style={styles.reasonsList}>
                {CANCEL_REASONS.map((entry) => {
                  const isSelected = entry.id === reason;
                  return (
                    <Pressable
                      key={entry.id}
                      accessibilityRole="button"
                      onPress={() => setReason(entry.id)}
                      style={[
                        styles.chip,
                        isSelected ? styles.chipSelected : null,
                      ]}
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

              <Text style={styles.sectionLabel}>Tell us more (required)</Text>
              <TextInput
                multiline
                maxLength={MAX_FREE_TEXT}
                onChangeText={setFreeText}
                placeholder="What could we have done better?"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.textArea}
                value={freeText}
              />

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
                  <Text style={styles.submitText}>Cancel subscription</Text>
                )}
              </Pressable>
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
      maxHeight: "88%",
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
    textArea: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.border,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
      minHeight: 96,
      padding: 12,
      textAlignVertical: "top",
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
  });
}
