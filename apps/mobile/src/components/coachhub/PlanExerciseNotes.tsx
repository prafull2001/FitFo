import { StyleSheet, View } from "react-native";

import { Text } from "../LocalizedText";
import { extractPlanCoachNotes } from "../../lib/exerciseFormCues";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

type PlanExerciseNotesProps = {
  notes?: string | null;
  sets?: string | number | null;
  reps?: string | null;
  themeMode?: ThemeMode;
};

function cleanCueLine(line: string): string {
  return line
    .replace(/\s*—\s*/g, ". ")
    .replace(/\s*–\s*/g, "-")
    .replace(/\.\s+([a-z])/g, (_, ch: string) => `. ${ch.toUpperCase()}`)
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function PlanExerciseNotes({
  notes,
  sets = null,
  reps = null,
  themeMode = "dark",
}: PlanExerciseNotesProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const lines = extractPlanCoachNotes(notes, { sets, reps })
    .map(cleanCueLine)
    .filter(Boolean);

  if (lines.length === 0) {
    return null;
  }

  return (
    <View style={styles.card}>
      <Text style={styles.label}>Coach cue</Text>
      <View style={styles.list}>
        {lines.map((line, index) => (
          <View key={`${index}-${line.slice(0, 20)}`} style={styles.row}>
            <View style={styles.dot} />
            <Text style={styles.text}>{line}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const c = theme.colors;
  return StyleSheet.create({
    card: {
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 10,
    },
    label: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.primary,
    },
    list: {
      gap: 8,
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
    text: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      color: c.textSecondary,
    },
  });
}
