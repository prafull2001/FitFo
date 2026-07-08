import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { BlurView } from "expo-blur";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useDeviceInsets } from "../../lib/appInsets";
import { getRoutineDisplayTitle } from "../../lib/fitfo";
import { TODAY_WORKOUT_FOCUSES } from "../../lib/generateTodayWorkout";
import type { QuickStartWorkoutType } from "../../lib/quickStart/workoutGenerator";
import { getTheme, type ThemeMode } from "../../theme";
import type { SavedRoutinePreview } from "../../types";

type SheetStep = "menu" | "swap" | "discard_confirm";

interface WorkoutOptionsSheetProps {
  visible: boolean;
  onClose: () => void;
  onDiscard: () => void;
  onFinish?: () => void;
  onPickSwapQuickStart?: (focus: QuickStartWorkoutType) => void;
  onPickSwapWorkout: (routine: SavedRoutinePreview) => void;
  recommendedQuickStart?: QuickStartWorkoutType;
  savedWorkouts: SavedRoutinePreview[];
  scheduledWorkouts?: SavedRoutinePreview[];
  /** Active in-progress session vs today's suggested quick-start card. */
  mode?: "active" | "suggestion";
  initialStep?: SheetStep;
  themeMode?: ThemeMode;
  workoutTitle?: string;
}

function GlassSheet({
  children,
  isDark,
  style,
}: {
  children: React.ReactNode;
  isDark: boolean;
  style?: object;
}) {
  return (
    <View style={[stylesGlass.outer, style]}>
      {Platform.OS === "ios" ? (
        <BlurView
          intensity={isDark ? 72 : 88}
          style={StyleSheet.absoluteFillObject}
          tint={isDark ? "dark" : "light"}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFillObject,
          isDark ? stylesGlass.fillDark : stylesGlass.fillLight,
        ]}
      />
      <View pointerEvents="none" style={stylesGlass.topHighlight} />
      <View style={stylesGlass.content}>{children}</View>
    </View>
  );
}

const stylesGlass = StyleSheet.create({
  outer: {
    overflow: "hidden",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.14)",
    borderBottomWidth: 0,
  },
  fillDark: {
    backgroundColor: "rgba(22, 22, 24, 0.58)",
  },
  fillLight: {
    backgroundColor: "rgba(255, 255, 255, 0.78)",
  },
  topHighlight: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.22)",
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 8,
  },
});

export function WorkoutOptionsSheet({
  visible,
  onClose,
  onDiscard,
  onFinish,
  onPickSwapQuickStart,
  onPickSwapWorkout,
  recommendedQuickStart,
  savedWorkouts,
  scheduledWorkouts = [],
  mode = "active",
  initialStep = "menu",
  themeMode = "dark",
  workoutTitle,
}: WorkoutOptionsSheetProps) {
  const isSuggestion = mode === "suggestion";
  const theme = getTheme(themeMode);
  const isDark = theme.mode === "dark";
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useDeviceInsets();
  const [step, setStep] = useState<SheetStep>(initialStep);

  useEffect(() => {
    if (!visible) {
      setStep("menu");
      return;
    }
    setStep(initialStep);
  }, [initialStep, visible]);

  const swapSavedOptions = useMemo(
    () => savedWorkouts.slice(0, 12),
    [savedWorkouts],
  );

  const swapScheduledOptions = useMemo(
    () => scheduledWorkouts.slice(0, 6),
    [scheduledWorkouts],
  );

  const closeSheet = () => {
    setStep("menu");
    onClose();
  };

  const renderHandle = () => <View style={styles.handle} />;

  const renderMenu = () => (
    <>
      {renderHandle()}
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text accessibilityRole="header" style={styles.title}>
            {workoutTitle || "Workout options"}
          </Text>
          {workoutTitle ? (
            <Text style={styles.eyebrow}>Options</Text>
          ) : null}
        </View>
        <Pressable
          accessibilityLabel="Close"
          accessibilityRole="button"
          hitSlop={8}
          onPress={closeSheet}
          style={({ pressed }) => [styles.iconButton, pressed ? styles.rowPressed : null]}
        >
          <Ionicons color={theme.colors.textMuted} name="close" size={18} />
        </Pressable>
      </View>

      <View style={styles.group}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setStep("swap")}
          style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
        >
          <Ionicons color={theme.colors.primary} name="swap-horizontal-outline" size={20} />
          <Text style={styles.rowTitle}>
            {isSuggestion ? "Pick another workout" : "Swap workout"}
          </Text>
          <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={15} />
        </Pressable>

        <View style={styles.divider} />

        <Pressable
          accessibilityRole="button"
          onPress={() => setStep("discard_confirm")}
          style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
        >
          <Ionicons color={theme.colors.error} name="trash-outline" size={20} />
          <Text style={[styles.rowTitle, styles.rowTitleDestructive]}>
            {isSuggestion ? "Dismiss suggestion" : "Discard workout"}
          </Text>
        </Pressable>
      </View>
    </>
  );

  const renderSwapRoutineRows = (
    routines: SavedRoutinePreview[],
    dividerInset = 16,
  ) =>
    routines.map((routine, index) => {
      const title = getRoutineDisplayTitle({
        sourceUrl: routine.sourceUrl,
        title: routine.title,
        workoutPlan: routine.workoutPlan,
      });
      return (
        <View key={routine.id}>
          {index > 0 ? (
            <View style={[styles.divider, { marginLeft: dividerInset }]} />
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              closeSheet();
              onPickSwapWorkout(routine);
            }}
            style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
          >
            <View style={styles.swapCopy}>
              <Text numberOfLines={1} style={styles.rowTitle}>
                {title}
              </Text>
              {routine.metaLeft || routine.metaRight ? (
                <Text numberOfLines={1} style={styles.swapMeta}>
                  {[routine.metaLeft, routine.metaRight].filter(Boolean).join(" · ")}
                </Text>
              ) : null}
            </View>
            <Ionicons color={theme.colors.primary} name="play" size={15} />
          </Pressable>
        </View>
      );
    });

  const renderSwap = () => (
    <>
      {renderHandle()}
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setStep("menu")}
          style={({ pressed }) => [styles.iconButton, pressed ? styles.rowPressed : null]}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={20} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text accessibilityRole="header" style={styles.title}>
            Swap workout
          </Text>
          <Text style={styles.subtitle}>Pick a new workout to start instead</Text>
        </View>
        <Pressable
          accessibilityLabel="Close"
          accessibilityRole="button"
          hitSlop={8}
          onPress={closeSheet}
          style={({ pressed }) => [styles.iconButton, pressed ? styles.rowPressed : null]}
        >
          <Ionicons color={theme.colors.textMuted} name="close" size={18} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.swapList}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.swapScroll}
      >
        {onPickSwapQuickStart ? (
          <View style={styles.swapSection}>
            <Text style={styles.swapSectionLabel}>Quick start</Text>
            <ScrollView
              horizontal
              contentContainerStyle={styles.quickPickStrip}
              showsHorizontalScrollIndicator={false}
            >
              {TODAY_WORKOUT_FOCUSES.map((option) => {
                const recommended = option.id === recommendedQuickStart;
                return (
                  <Pressable
                    key={option.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: recommended }}
                    onPress={() => {
                      closeSheet();
                      onPickSwapQuickStart(option.id);
                    }}
                    style={({ pressed }) => [
                      styles.quickPickPill,
                      recommended ? styles.quickPickPillRecommended : null,
                      pressed ? styles.quickPickPillPressed : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickPickText,
                        recommended ? styles.quickPickTextRecommended : null,
                      ]}
                    >
                      {option.label}
                    </Text>
                    {recommended ? (
                      <Text style={styles.quickPickHint}>Suggested</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {swapScheduledOptions.length > 0 ? (
          <View style={styles.swapSection}>
            <Text style={styles.swapSectionLabel}>Scheduled</Text>
            <View style={styles.group}>
              {renderSwapRoutineRows(swapScheduledOptions)}
            </View>
          </View>
        ) : null}

        {swapSavedOptions.length > 0 ? (
          <View style={styles.swapSection}>
            <Text style={styles.swapSectionLabel}>Library</Text>
            <View style={styles.group}>
              {renderSwapRoutineRows(swapSavedOptions)}
            </View>
          </View>
        ) : null}

        {swapSavedOptions.length === 0 &&
        swapScheduledOptions.length === 0 &&
        !onPickSwapQuickStart ? (
          <Text style={styles.emptySwap}>No workouts available to swap yet.</Text>
        ) : null}
      </ScrollView>
    </>
  );

  const renderDiscardConfirm = () => (
    <>
      {renderHandle()}
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setStep("menu")}
          style={({ pressed }) => [styles.iconButton, pressed ? styles.rowPressed : null]}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={20} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text accessibilityRole="header" style={styles.title}>
            {isSuggestion ? "Dismiss suggestion?" : "Discard workout?"}
          </Text>
          <Text style={styles.subtitle}>
            {isSuggestion
              ? "Remove this workout suggestion from today"
              : "This session won't be saved"}
          </Text>
        </View>
        <View style={styles.iconButton} />
      </View>

      <View style={styles.confirmActions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setStep("menu")}
          style={({ pressed }) => [
            styles.confirmButton,
            styles.confirmSecondary,
            pressed ? styles.rowPressed : null,
          ]}
        >
          <Text style={styles.confirmSecondaryText}>
            {isSuggestion ? "Keep suggestion" : "Keep workout"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            closeSheet();
            onDiscard();
          }}
          style={({ pressed }) => [
            styles.confirmButton,
            styles.confirmDestructive,
            pressed ? styles.rowPressed : null,
          ]}
        >
          <Text style={styles.confirmDestructiveText}>
            {isSuggestion ? "Dismiss" : "Discard"}
          </Text>
        </Pressable>
      </View>
    </>
  );

  return (
    <Modal
      animationType="fade"
      onRequestClose={closeSheet}
      transparent
      visible={visible}
    >
      <View style={styles.root}>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          onPress={closeSheet}
          style={styles.backdropPressable}
        >
          <BlurView
            intensity={Platform.OS === "ios" ? 36 : 64}
            style={StyleSheet.absoluteFillObject}
            tint={isDark ? "dark" : "light"}
          />
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              isDark ? styles.backdropTintDark : styles.backdropTintLight,
            ]}
          />
        </Pressable>

        <View pointerEvents="box-none" style={styles.sheetRail}>
          <GlassSheet
            isDark={isDark}
            style={[
              step === "swap" ? styles.sheetTall : null,
              { paddingBottom: Math.max(12, insets.bottom + (Platform.OS === "ios" ? 4 : 12)) },
            ]}
          >
            {step === "menu" ? renderMenu() : null}
            {step === "swap" ? renderSwap() : null}
            {step === "discard_confirm" ? renderDiscardConfirm() : null}
          </GlassSheet>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
    },
    backdropPressable: {
      ...StyleSheet.absoluteFillObject,
    },
    backdropTintDark: {
      backgroundColor: "rgba(0, 0, 0, 0.28)",
    },
    backdropTintLight: {
      backgroundColor: "rgba(18, 25, 48, 0.18)",
    },
    sheetRail: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "flex-end",
    },
    sheetTall: {
      maxHeight: "82%",
    },
    handle: {
      alignSelf: "center",
      width: 36,
      height: 4,
      borderRadius: 999,
      backgroundColor: "rgba(255, 255, 255, 0.22)",
      marginBottom: 14,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      marginBottom: 14,
    },
    headerCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    iconButton: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 16,
    },
    eyebrow: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      letterSpacing: 0.2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.45,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      marginTop: 2,
    },
    group: {
      borderRadius: 18,
      overflow: "hidden",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : "rgba(255, 255, 255, 0.42)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(255, 255, 255, 0.65)",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 15,
    },
    rowPressed: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(0, 0, 0, 0.04)",
    },
    rowTitle: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    rowTitleDestructive: {
      color: theme.colors.error,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(0, 0, 0, 0.06)",
      marginLeft: 48,
    },
    swapScroll: {
      maxHeight: 420,
    },
    swapList: {
      gap: 16,
      paddingBottom: 4,
    },
    swapSection: {
      gap: 8,
    },
    swapSectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.4,
      textTransform: "uppercase",
      paddingHorizontal: 2,
    },
    quickPickStrip: {
      gap: 8,
      paddingRight: 4,
    },
    quickPickPill: {
      minWidth: 72,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(255, 255, 255, 0.55)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.1)"
          : "rgba(255, 255, 255, 0.7)",
    },
    quickPickPillRecommended: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.18)"
          : "rgba(255, 111, 34, 0.14)",
      borderColor: "rgba(255, 111, 34, 0.42)",
    },
    quickPickPillPressed: {
      opacity: 0.82,
    },
    quickPickText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    quickPickTextRecommended: {
      color: theme.colors.primary,
    },
    quickPickHint: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.2,
      marginTop: 2,
      textTransform: "uppercase",
    },
    swapCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    swapMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    emptySwap: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      paddingVertical: 12,
      paddingHorizontal: 4,
    },
    confirmActions: {
      flexDirection: "row",
      gap: 10,
      marginTop: 4,
    },
    confirmButton: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 16,
      paddingVertical: 14,
      borderWidth: StyleSheet.hairlineWidth,
    },
    confirmSecondary: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(255, 255, 255, 0.5)",
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.1)"
          : "rgba(255, 255, 255, 0.65)",
    },
    confirmSecondaryText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    confirmDestructive: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(232, 152, 144, 0.14)"
          : theme.colors.errorSoft,
      borderColor: "rgba(255, 80, 80, 0.28)",
    },
    confirmDestructiveText: {
      color: theme.colors.error,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
