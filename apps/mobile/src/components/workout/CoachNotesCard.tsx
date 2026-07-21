import { StyleSheet, View } from "react-native";

import { Text } from "../LocalizedText";
import { resolveCoachCueLines } from "../../lib/exerciseFormCues";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { ActiveSetPreview } from "../../types";

type CoachNotesCardProps = {
  exerciseName: string;
  exerciseNotes?: string | null;
  sets?: ActiveSetPreview[];
  targetReps?: number | null;
  targetDurationSec?: number | null;
  themeMode?: ThemeMode;
  variant?: "default" | "minimal";
};

/** Display-only: strip em/en dashes the user doesn't want in UI copy. */
function cleanCueLine(line: string): string {
  return line
    .replace(/\s*—\s*/g, ". ")
    .replace(/\s*–\s*/g, "-")
    .replace(/\.\s+([a-z])/g, (_, ch: string) => `. ${ch.toUpperCase()}`)
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function CoachNotesCard({
  exerciseName,
  exerciseNotes,
  sets = [],
  targetReps,
  targetDurationSec,
  themeMode = "dark",
  variant = "default",
}: CoachNotesCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, variant);
  const lines = resolveCoachCueLines({
    exerciseName,
    exerciseNotes,
    sets,
    targetReps,
    targetDurationSec,
  }).map(cleanCueLine).filter(Boolean);

  if (lines.length === 0) {
    return null;
  }

  return (
    <View style={styles.card}>
      <Text style={styles.label}>Coach cue</Text>
      <View style={styles.lineList}>
        {lines.map((line) => (
          <View key={line} style={styles.row}>
            <View style={styles.dot} />
            <Text style={styles.lineText}>{line}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function createStyles(
  theme: ReturnType<typeof getTheme>,
  variant: "default" | "minimal",
) {
  const isMinimal = variant === "minimal";
  const c = theme.colors;

  return StyleSheet.create({
    card: {
      borderRadius: isMinimal ? 12 : theme.radii.medium,
      backgroundColor: isMinimal ? c.surfaceMuted : c.surfaceMuted,
      paddingHorizontal: isMinimal ? 12 : 14,
      paddingVertical: isMinimal ? 10 : 12,
      gap: isMinimal ? 8 : 10,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    label: {
      color: c.primary,
      fontSize: 10,
      fontFamily: F.bold,
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    lineList: {
      gap: isMinimal ? 7 : 8,
    },
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    dot: {
      width: 5,
      height: 5,
      borderRadius: 999,
      marginTop: 7,
      backgroundColor: c.primary,
    },
    lineText: {
      flex: 1,
      color: c.textSecondary,
      fontSize: isMinimal ? 13 : 14,
      lineHeight: isMinimal ? 19 : 20,
      fontFamily: F.medium,
    },
  });
}
