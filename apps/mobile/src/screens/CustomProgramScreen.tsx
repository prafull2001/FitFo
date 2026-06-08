import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import {
  CUSTOM_PROGRAM_GOAL_OPTIONS,
  formatProgramScheduleLabel,
  getProgramSplitLabel,
  type StoredCustomProgramRecord,
} from "../lib/customProgram";
import {
  formatScheduleDateLabel,
  formatScheduleTimeMinutes,
} from "../lib/scheduleTime";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { SavedRoutinePreview } from "../types";

interface CustomProgramScreenProps {
  onBack: () => void;
  onDeleteProgram: () => void;
  onEditProgram: () => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onRestartProgram: () => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  program: StoredCustomProgramRecord;
  scheduledWorkouts: SavedRoutinePreview[];
  themeMode?: ThemeMode;
}

function formatGoals(record: StoredCustomProgramRecord): string {
  return record.config.goals
    .map(
      (goal) =>
        CUSTOM_PROGRAM_GOAL_OPTIONS.find((option) => option.value === goal)
          ?.label ?? goal,
    )
    .join(" + ");
}

function formatExperience(value: StoredCustomProgramRecord["config"]["experienceLevel"]) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function CustomProgramScreen({
  onBack,
  onDeleteProgram,
  onEditProgram,
  onOpenWorkout,
  onRestartProgram,
  onStartSession,
  program,
  scheduledWorkouts,
  themeMode = "dark",
}: CustomProgramScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const upcoming = scheduledWorkouts.slice(0, 6);
  const completedCount = Math.max(0, program.scheduledCount - scheduledWorkouts.length);
  const progressRatio =
    program.scheduledCount > 0
      ? Math.min(1, completedCount / program.scheduledCount)
      : 0;

  const confirmDelete = () => {
    Alert.alert(
      "Delete program?",
      "This removes the remaining Fitfo program workouts from your calendar. Completed logs stay in your history.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Program",
          style: "destructive",
          onPress: onDeleteProgram,
        },
      ],
    );
  };

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        { paddingBottom: tabBarScrollPad },
      ]}
      showsVerticalScrollIndicator={false}
      style={styles.container}
    >
      <View style={styles.header}>
        <Pressable hitSlop={10} onPress={onBack} style={styles.backButton}>
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
          <Text style={styles.backButtonText}>Back</Text>
        </Pressable>
      </View>

      <View style={styles.hero}>
        <View style={styles.heroIcon}>
          <Ionicons color={theme.colors.surface} name="barbell-outline" size={24} />
        </View>
        <Text style={styles.eyebrow}>Multi-month program</Text>
        <Text style={styles.title}>{getProgramSplitLabel(program.config.frequency)}</Text>
        <Text style={styles.subtitle}>
          {program.config.frequency} days/week from{" "}
          {formatScheduleDateLabel(program.startDateIso)} to{" "}
          {formatScheduleDateLabel(program.endDateIso)}
        </Text>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressRatio * 100}%` }]} />
        </View>
        <Text style={styles.progressText}>
          {completedCount} of {program.scheduledCount} sessions completed or cleared
        </Text>
      </View>

      <View style={styles.actionsGrid}>
        <ProgramAction
          icon="create-outline"
          label="Edit"
          onPress={onEditProgram}
          styles={styles}
          theme={theme}
        />
        <ProgramAction
          icon="refresh-outline"
          label="Restart"
          onPress={onRestartProgram}
          styles={styles}
          theme={theme}
        />
        <ProgramAction
          destructive
          icon="trash-outline"
          label="Delete"
          onPress={confirmDelete}
          styles={styles}
          theme={theme}
        />
      </View>

      <View style={styles.summaryPanel}>
        <SummaryRow
          label="Frequency"
          styles={styles}
          value={`${program.config.frequency} days/week`}
        />
        <SummaryRow label="Goals" styles={styles} value={formatGoals(program)} />
        <SummaryRow
          label="Experience"
          styles={styles}
          value={formatExperience(program.config.experienceLevel)}
        />
        <SummaryRow
          label="Schedule"
          styles={styles}
          value={formatProgramScheduleLabel(program.config)}
        />
        <SummaryRow
          label="Current week"
          styles={styles}
          value={`Week ${program.startWeek} of 10`}
        />
      </View>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Upcoming program workouts</Text>
        <Text style={styles.sectionMeta}>
          {scheduledWorkouts.length} remaining
        </Text>
      </View>

      <View style={styles.workoutList}>
        {upcoming.length > 0 ? (
          upcoming.map((routine) => (
            <Pressable
              key={routine.id}
              onPress={() => onOpenWorkout(routine)}
              style={({ pressed }) => [
                styles.workoutRow,
                pressed ? styles.rowPressed : null,
              ]}
            >
              <View style={styles.workoutCopy}>
                <Text numberOfLines={1} style={styles.workoutTitle}>
                  {routine.title}
                </Text>
                <Text numberOfLines={1} style={styles.workoutMeta}>
                  {routine.scheduledFor
                    ? formatScheduleDateLabel(routine.scheduledFor)
                    : "Scheduled"}
                  {routine.scheduledTimeMinutes != null
                    ? ` at ${formatScheduleTimeMinutes(routine.scheduledTimeMinutes)}`
                    : ""}
                  {" • "}
                  {routine.metaRight}
                </Text>
              </View>
              <Pressable
                hitSlop={8}
                onPress={(event) => {
                  event.stopPropagation();
                  onStartSession(routine);
                }}
                style={styles.startButton}
              >
                <Ionicons color={theme.colors.surface} name="play" size={15} />
              </Pressable>
            </Pressable>
          ))
        ) : (
          <View style={styles.emptyPanel}>
            <Ionicons color={theme.colors.primary} name="checkmark-circle" size={24} />
            <Text style={styles.emptyTitle}>No upcoming program workouts</Text>
            <Text style={styles.emptyBody}>
              Restart or edit your program whenever you want a fresh block.
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

function ProgramAction({
  destructive = false,
  icon,
  label,
  onPress,
  styles,
  theme,
}: {
  destructive?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const color = destructive ? theme.colors.error : theme.colors.primary;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        destructive ? styles.actionButtonDestructive : null,
        pressed ? styles.rowPressed : null,
      ]}
    >
      <Ionicons color={color} name={icon} size={19} />
      <Text style={[styles.actionText, destructive ? styles.actionTextDestructive : null]}>
        {label}
      </Text>
    </Pressable>
  );
}

function SummaryRow({
  label,
  styles,
  value,
}: {
  label: string;
  styles: ReturnType<typeof createStyles>;
  value: string;
}) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 20,
      paddingTop: 24,
      gap: 18,
    },
    header: {
      minHeight: 38,
      flexDirection: "row",
      alignItems: "center",
    },
    backButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingVertical: 6,
      paddingRight: 10,
      marginLeft: -4,
    },
    backButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    hero: {
      borderRadius: 26,
      padding: 22,
      gap: 10,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    heroIcon: {
      width: 46,
      height: 46,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      marginBottom: 4,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 32,
      lineHeight: 37,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    progressTrack: {
      height: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      overflow: "hidden",
      marginTop: 6,
    },
    progressFill: {
      height: "100%",
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    progressText: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    actionsGrid: {
      flexDirection: "row",
      gap: 10,
    },
    actionButton: {
      flex: 1,
      minWidth: 0,
      paddingVertical: 12,
      paddingHorizontal: 10,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    actionButtonDestructive: {
      backgroundColor: theme.mode === "dark" ? "rgba(232, 152, 144, 0.08)" : theme.colors.errorSoft,
      borderColor: theme.colors.error,
    },
    actionText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      textAlign: "center",
    },
    actionTextDestructive: {
      color: theme.colors.error,
    },
    rowPressed: {
      opacity: 0.78,
      transform: [{ scale: 0.99 }],
    },
    summaryPanel: {
      borderRadius: 24,
      padding: 20,
      gap: 18,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    summaryRow: {
      gap: 5,
    },
    summaryLabel: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    summaryValue: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 2,
      marginTop: 4,
    },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    sectionMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    workoutList: {
      gap: 10,
    },
    workoutRow: {
      minHeight: 76,
      borderRadius: 20,
      paddingHorizontal: 16,
      paddingVertical: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    workoutCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    workoutTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    workoutMeta: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    startButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    emptyPanel: {
      borderRadius: 22,
      padding: 20,
      alignItems: "center",
      gap: 8,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      textAlign: "center",
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
  });
