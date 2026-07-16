import { StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { getTheme, type ThemeMode } from "../../theme";
import type { WorkoutProgressInsight, WorkoutProgressInsightKind } from "../../lib/workoutProgressInsights";

interface WorkoutSessionProgressCardProps {
  insights: readonly WorkoutProgressInsight[];
  themeMode?: ThemeMode;
}

function progressInsightIcon(
  kind: WorkoutProgressInsightKind,
): keyof typeof Ionicons.glyphMap {
  switch (kind) {
    case "sets_completed":
      return "checkmark-circle";
    case "volume_vs_previous":
      return "trending-up";
    case "rep_pr":
      return "ribbon";
    case "weight_pr":
      return "medal-outline";
    default:
      return "sparkles";
  }
}

export function WorkoutSessionProgressCard({
  insights,
  themeMode = "light",
}: WorkoutSessionProgressCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  if (insights.length === 0) {
    return null;
  }

  return (
    <View style={styles.card}>
      <Text style={styles.eyebrow}>Session highlights</Text>
      {insights.map((insight) => (
        <View key={insight.kind} style={styles.row}>
          <Ionicons
            color={theme.colors.primary}
            name={progressInsightIcon(insight.kind)}
            size={18}
          />
          <Text style={styles.message}>{insight.message}</Text>
        </View>
      ))}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    row: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 10,
    },
    message: {
      color: theme.colors.textSecondary,
      flex: 1,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      lineHeight: 20,
    },
  });
