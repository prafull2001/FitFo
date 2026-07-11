import { StyleSheet, View } from "react-native";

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
  variant?: "default" | "minimal";
};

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
  });

  if (lines.length === 0) {
    return null;
  }

  return (
    <View style={styles.card}>
      <Text style={styles.label}>Coach cue</Text>
      <View style={styles.lineList}>
        {lines.map((line) => (
          <Text key={line} style={styles.lineText}>
            {line}
          </Text>
        ))}
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, variant: "default" | "minimal") {
  const isMinimal = variant === "minimal";

  return StyleSheet.create({
    card: isMinimal
      ? {
          gap: 4,
        }
      : {
          borderRadius: theme.radii.medium,
          backgroundColor: theme.colors.surfaceMuted,
          paddingHorizontal: 14,
          paddingVertical: 12,
          gap: 8,
          borderWidth: 1,
          borderColor: theme.colors.borderSoft,
        },
    label: {
      color: theme.colors.textMuted,
      fontSize: isMinimal ? 10 : 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.5,
      textTransform: "uppercase",
    },
    lineList: {
      gap: isMinimal ? 2 : 6,
    },
    lineText: {
      color: theme.colors.textSecondary,
      fontSize: isMinimal ? 13 : 14,
      lineHeight: isMinimal ? 18 : 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
  });
}
