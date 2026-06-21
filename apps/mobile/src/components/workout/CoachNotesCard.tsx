import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { resolveCoachCueLines } from "../../lib/exerciseFormCues";
import { getTheme, type ThemeMode } from "../../theme";
import type { ActiveSetPreview } from "../../types";

type CoachNotesCardProps = {
  exerciseName: string;
  exerciseNotes?: string | null;
  sets?: ActiveSetPreview[];
  targetReps?: number | null;
  targetDurationSec?: number | null;
  themeMode?: ThemeMode;
};

export function CoachNotesCard({
  exerciseName,
  exerciseNotes,
  sets = [],
  targetReps,
  targetDurationSec,
  themeMode = "dark",
}: CoachNotesCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const lines = resolveCoachCueLines({
    exerciseName,
    exerciseNotes,
    sets,
    targetReps,
    targetDurationSec,
  });

  if (lines.length === 0) {
    return null;
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Ionicons color={theme.colors.primary} name="sparkles-outline" size={14} />
        <Text style={styles.label}>Coach cue</Text>
      </View>
      <View style={styles.lineList}>
        {lines.map((line) => (
          <View key={line} style={styles.lineRow}>
            <View style={styles.lineDot} />
            <Text style={styles.lineText}>{line}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    card: {
      borderRadius: theme.radii.medium,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 8,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    label: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    lineList: {
      gap: 6,
    },
    lineRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    lineDot: {
      width: 5,
      height: 5,
      borderRadius: 999,
      marginTop: 7,
      backgroundColor: theme.colors.primary,
    },
    lineText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
  });
}
