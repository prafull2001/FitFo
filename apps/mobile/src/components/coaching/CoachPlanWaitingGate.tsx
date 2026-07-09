import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  coachWaitModalBody,
  coachWaitModalTitle,
  readCoachWaitModalDismissed,
  writeCoachWaitModalDismissed,
} from "../../lib/coachingWaitState";
import { getTheme, type ThemeMode } from "../../theme";
import { createCoachingPageStyles } from "./coachingTabStyles";
import type { CoachingPlanDelivery } from "../../types";

const COMING_SOON_PLAN = [
  "Custom training split built from your questionnaire",
  "Sets, reps, and coaching notes for every exercise",
  "Weekly check-ins that unlock the next phase",
  "One-tap start for each session from the app",
] as const;

const COMING_SOON_NUTRITION = [
  "Daily calorie and macro targets from your coach",
  "Sample meals matched to your goal phase",
  "Food logging against your targets",
  "Hydration and step goals in one place",
] as const;

const EXAMPLE_PLAN_DAYS = [
  {
    name: "Push A",
    exercises: [
      { name: "Bench Press", sets: "4", reps: "6-8" },
      { name: "Incline DB Press", sets: "3", reps: "10-12" },
      { name: "Cable Fly", sets: "3", reps: "12-15" },
    ],
  },
  {
    name: "Legs A",
    exercises: [
      { name: "Hack Squat", sets: "3", reps: "8-10" },
      { name: "Romanian Deadlift", sets: "3", reps: "8-10" },
      { name: "Leg Curl", sets: "3", reps: "12-15" },
    ],
  },
] as const;

const EXAMPLE_MEALS = [
  { slot: "Breakfast", name: "Greek yogurt + berries", kcal: 420, protein: 32 },
  { slot: "Lunch", name: "Chicken rice bowl", kcal: 650, protein: 48 },
  { slot: "Dinner", name: "Salmon + potatoes", kcal: 720, protein: 42 },
] as const;

interface CoachPlanWaitingGateProps {
  themeMode?: ThemeMode;
  coachName: string;
  clientId?: string | null;
  waiting: boolean;
  planDelivery?: CoachingPlanDelivery | null;
  variant: "plan" | "nutrition";
}

export function CoachPlanWaitingGate({
  themeMode = "dark",
  coachName,
  clientId = null,
  waiting,
  planDelivery = null,
  variant,
}: CoachPlanWaitingGateProps) {
  const theme = getTheme(themeMode);
  const shared = createCoachingPageStyles(theme);
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const [modalVisible, setModalVisible] = useState(false);

  useEffect(() => {
    if (!waiting) {
      setModalVisible(false);
      return;
    }
    let cancelled = false;
    void readCoachWaitModalDismissed(clientId).then((dismissed) => {
      if (!cancelled && !dismissed) {
        setModalVisible(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [clientId, waiting]);

  const dismissModal = () => {
    setModalVisible(false);
    void writeCoachWaitModalDismissed(clientId);
  };

  if (!waiting) return null;

  return (
    <>
      <Modal animationType="fade" onRequestClose={dismissModal} transparent visible={modalVisible}>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={10}
              onPress={dismissModal}
              style={s.closeBtn}
            >
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
            <View style={s.modalIcon}>
              <Ionicons color={theme.colors.primary} name="hourglass-outline" size={28} />
            </View>
            <Text style={s.modalTitle}>{coachWaitModalTitle(planDelivery, coachName)}</Text>
            <Text style={s.modalBody}>{coachWaitModalBody(planDelivery, coachName)}</Text>
            <Text style={s.modalHint}>
              Tap ✕ to see an example of what your plan will look like.
            </Text>
          </View>
        </View>
      </Modal>

      <View style={s.comingSoonBox}>
        <View style={s.comingSoonHead}>
          <Ionicons color={theme.colors.primary} name="hourglass-outline" size={18} />
          <Text style={s.comingSoonLabel} translate={false}>
            COMING SOON
          </Text>
        </View>
        <Text style={s.comingSoonTitle}>
          {variant === "plan"
            ? `${coachName} is building your training plan`
            : `${coachName} is setting up your nutrition plan`}
        </Text>
        <Text style={s.comingSoonBody}>{coachWaitModalBody(planDelivery, coachName)}</Text>
        <View style={s.comingSoonList}>
          {(variant === "plan" ? COMING_SOON_PLAN : COMING_SOON_NUTRITION).map((line) => (
            <View key={line} style={s.comingSoonRow}>
              <View style={s.comingSoonDot} />
              <Text style={s.comingSoonItem}>{line}</Text>
            </View>
          ))}
        </View>
        <View style={s.comingSoonFooter}>
          <Ionicons color={theme.colors.primary} name="notifications-outline" size={14} />
          <Text style={s.comingSoonFooterText}>We'll notify you when it's ready.</Text>
        </View>
      </View>

      <View style={[shared.card, shared.cardMuted, s.previewCard]}>
        <View style={s.previewBadgeRow}>
          <View style={s.previewBadge}>
            <Text style={s.previewBadgeText} translate={false}>
              EXAMPLE PREVIEW
            </Text>
          </View>
          <Text style={s.previewNote}>Sample numbers below — your coach customizes everything.</Text>
        </View>

        {variant === "plan" ? (
          <>
            <Text style={s.previewEyebrow} translate={false}>
              WEEK 1
            </Text>
            <Text style={s.previewTitle}>Your training week</Text>
            <View style={s.dayList}>
              {EXAMPLE_PLAN_DAYS.map((day) => (
                <View key={day.name} style={s.dayCard}>
                  <Text style={s.dayName}>{day.name}</Text>
                  {day.exercises.map((ex) => (
                    <View key={ex.name} style={s.exRow}>
                      <Text style={s.exName}>{ex.name}</Text>
                      <Text style={s.exPrescription}>
                        {ex.sets} × {ex.reps}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </>
        ) : (
          <>
            <Text style={s.previewEyebrow} translate={false}>
              TODAY
            </Text>
            <Text style={s.previewCalories}>
              1,850
              <Text style={s.previewCaloriesTarget}> / 2,400</Text>
            </Text>
            <Text style={s.previewCaloriesLabel}>calories · Maintain phase</Text>
            <View style={s.macroGrid}>
              <MacroExample color={theme.colors.primary} label="Protein" styles={s} target={180} value={142} />
              <MacroExample color="#3B82F6" label="Carbs" styles={s} target={240} value={198} />
              <MacroExample color="#F59E0B" label="Fat" styles={s} target={70} value={52} />
            </View>
            <View style={s.mealList}>
              {EXAMPLE_MEALS.map((meal) => (
                <View key={meal.slot} style={s.mealRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.mealSlot}>{meal.slot}</Text>
                    <Text style={s.mealName}>{meal.name}</Text>
                  </View>
                  <Text style={s.mealMeta}>
                    {meal.kcal} cal · {meal.protein}g P
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
      </View>
    </>
  );
}

function MacroExample({
  color,
  label,
  styles: macroStyles,
  target,
  value,
}: {
  color: string;
  label: string;
  styles: ReturnType<typeof createStyles>;
  target: number;
  value: number;
}) {
  return (
    <View style={macroStyles.macroCell}>
      <Text style={[macroStyles.macroValue, { color }]}>{value}g</Text>
      <Text style={macroStyles.macroTarget}>/ {target}g</Text>
      <Text style={macroStyles.macroLabel}>{label}</Text>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.62)",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    sheet: {
      width: "100%",
      maxWidth: 360,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      paddingHorizontal: 22,
      paddingTop: 18,
      paddingBottom: 22,
      gap: 10,
      alignItems: "center",
    },
    closeBtn: {
      position: "absolute",
      top: 12,
      right: 12,
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
    },
    modalIcon: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
      marginTop: 8,
    },
    modalTitle: {
      fontFamily: F.bold,
      fontSize: 20,
      lineHeight: 26,
      color: c.textPrimary,
      textAlign: "center",
    },
    modalBody: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 21,
      color: c.textSecondary,
      textAlign: "center",
    },
    modalHint: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: c.textMuted,
      textAlign: "center",
      marginTop: 4,
    },
    comingSoonBox: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.38)",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(255,111,34,0.10)",
      paddingHorizontal: 16,
      paddingVertical: 16,
      gap: 10,
    },
    comingSoonHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    comingSoonLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      color: c.primary,
    },
    comingSoonTitle: {
      fontFamily: F.bold,
      fontSize: 18,
      lineHeight: 24,
      color: c.textPrimary,
    },
    comingSoonBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      color: c.textSecondary,
    },
    comingSoonList: {
      gap: 8,
      paddingTop: 2,
    },
    comingSoonRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    comingSoonDot: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: c.primary,
      marginTop: 6,
    },
    comingSoonItem: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      color: c.textPrimary,
    },
    comingSoonFooter: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: "rgba(255,111,34,0.25)",
      paddingTop: 10,
      marginTop: 2,
    },
    comingSoonFooterText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: c.primary,
    },
    previewCard: {
      gap: 12,
      opacity: 0.92,
    },
    previewBadgeRow: { gap: 6 },
    previewBadge: {
      alignSelf: "flex-start",
      borderRadius: 999,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.35)",
      backgroundColor: "rgba(255,111,34,0.12)",
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    previewBadgeText: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.8,
      color: c.primary,
    },
    previewNote: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: c.textMuted,
    },
    previewEyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1,
      color: c.primary,
    },
    previewTitle: {
      fontFamily: F.bold,
      fontSize: 20,
      color: c.textPrimary,
    },
    dayList: { gap: 10 },
    dayCard: {
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      padding: 14,
      gap: 8,
    },
    dayName: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    exRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    exName: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
    },
    exPrescription: {
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textMuted,
    },
    previewCalories: {
      fontFamily: F.bold,
      fontSize: 34,
      letterSpacing: -1,
      color: c.textPrimary,
    },
    previewCaloriesTarget: {
      fontFamily: F.bold,
      fontSize: 22,
      color: c.textMuted,
    },
    previewCaloriesLabel: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
      marginBottom: 4,
    },
    macroGrid: {
      flexDirection: "row",
      gap: 8,
    },
    macroCell: {
      flex: 1,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 10,
      paddingVertical: 10,
      gap: 1,
    },
    macroValue: {
      fontFamily: F.bold,
      fontSize: 16,
    },
    macroTarget: {
      fontFamily: F.medium,
      fontSize: 11,
      color: c.textMuted,
    },
    macroLabel: {
      fontFamily: F.bold,
      fontSize: 10,
      textTransform: "uppercase",
      color: c.textMuted,
      marginTop: 2,
    },
    mealList: { gap: 8, marginTop: 4 },
    mealRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    mealSlot: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.5,
      color: c.primary,
      textTransform: "uppercase",
    },
    mealName: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
      marginTop: 2,
    },
    mealMeta: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
      textAlign: "right",
    },
  });
}
