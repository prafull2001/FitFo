import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { F } from "../../lib/fonts";
import type { FitFoWorkoutScore } from "../../lib/fitfoWorkoutScore";
import { getTheme, type ThemeMode } from "../../theme";

interface FitFoScoreBreakdownSheetProps {
  visible: boolean;
  score: FitFoWorkoutScore;
  onClose: () => void;
  themeMode?: ThemeMode;
}

export function FitFoScoreBreakdownSheet({
  visible,
  score,
  onClose,
  themeMode = "dark",
}: FitFoScoreBreakdownSheetProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={(event) => event.stopPropagation()} style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.eyebrow}>FITFO SCORE</Text>
              <Text style={styles.title}>{score.score}</Text>
            </View>
            <Pressable accessibilityLabel="Close score breakdown" hitSlop={8} onPress={onClose}>
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <Text style={styles.subtitle}>
            Algorithmic session score based on completion, overload, PRs, effort, and your recent
            training history.
          </Text>

          <ScrollView bounces={false} contentContainerStyle={styles.list}>
            {score.breakdown.map((item) => (
              <View key={item.id} style={styles.row}>
                <View style={styles.rowTop}>
                  <Text style={styles.rowLabel}>{item.label}</Text>
                  <Text style={styles.rowPoints}>
                    {item.points}/{item.maxPoints}
                  </Text>
                </View>
                <Text style={styles.rowDescription}>{item.description}</Text>
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.max(8, (item.points / item.maxPoints) * 100)}%`,
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </ScrollView>

          <Text style={styles.disclaimer}>{score.disclaimer}</Text>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.55)",
      justifyContent: "flex-end",
    },
    sheet: {
      maxHeight: "78%",
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 28,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 2,
      color: theme.colors.primary,
    },
    title: {
      fontFamily: F.black,
      fontSize: 42,
      lineHeight: 44,
      color: theme.colors.textPrimary,
      letterSpacing: -1,
    },
    subtitle: {
      marginTop: 10,
      marginBottom: 16,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
    },
    list: {
      gap: 12,
      paddingBottom: 12,
    },
    row: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 6,
    },
    rowTop: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    rowLabel: {
      flex: 1,
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textPrimary,
    },
    rowPoints: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.primary,
    },
    rowDescription: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
    },
    barTrack: {
      height: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    barFill: {
      height: "100%",
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    disclaimer: {
      marginTop: 4,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.textMuted,
    },
  });
