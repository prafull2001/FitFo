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

export function PlanExerciseNotes({
  notes,
  sets = null,
  reps = null,
  themeMode = "dark",
}: PlanExerciseNotesProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const lines = extractPlanCoachNotes(notes, { sets, reps });

  if (lines.length === 0) {
    return null;
  }

  return (
    <View style={styles.list}>
      {lines.map((line, index) => (
        <View key={`${index}-${line.slice(0, 20)}`} style={styles.row}>
          <View style={styles.dot} />
          <Text style={styles.text}>{line}</Text>
        </View>
      ))}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    list: {
      gap: 6,
      marginTop: 4,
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
      backgroundColor: theme.colors.primary,
    },
    text: {
      flex: 1,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 19,
      color: theme.colors.textSecondary,
    },
  });
}
