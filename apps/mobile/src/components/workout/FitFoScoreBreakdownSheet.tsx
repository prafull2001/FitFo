import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { FitFoModal } from "../../lib/appInsets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const styles = createStyles(theme);
  const sheetMaxHeight = windowHeight * 0.85;

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View style={[styles.sheet, { maxHeight: sheetMaxHeight }]}>
          <ScrollView
            bounces
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: insets.bottom + 16 },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.header}>
              <View>
                <Text style={styles.eyebrow}>FitFo Score</Text>
                <Text style={styles.title}>{score.score}</Text>
              </View>
              <Pressable accessibilityLabel="Close score breakdown" hitSlop={8} onPress={onClose}>
                <Ionicons color={theme.colors.textMuted} name="close" size={22} />
              </Pressable>
            </View>

            <View style={styles.list}>
              {score.breakdown.map((item) => (
                <View key={item.id} style={styles.row}>
                  <View style={styles.rowTop}>
                    <Text style={styles.rowLabel}>{item.label}</Text>
                    <Text style={styles.rowPoints}>
                      {item.points}/{item.maxPoints}
                    </Text>
                  </View>
                  {item.description ? (
                    <Text numberOfLines={2} style={styles.rowDescription}>
                      {item.description}
                    </Text>
                  ) : null}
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
            </View>

            <Text style={styles.disclaimer}>Estimate only. Not medical advice.</Text>
          </ScrollView>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    sheet: {
      width: "100%",
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      backgroundColor: theme.colors.surface,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 16,
      gap: 12,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    eyebrow: {
      fontFamily: F.semiBold,
      fontSize: 11,
      letterSpacing: 0.4,
      color: theme.colors.primary,
    },
    title: {
      fontFamily: F.black,
      fontSize: 40,
      lineHeight: 42,
      color: theme.colors.textPrimary,
      letterSpacing: -1,
    },
    list: {
      gap: 10,
    },
    row: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 10,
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
      fontFamily: F.semiBold,
      fontSize: 14,
      color: theme.colors.textPrimary,
    },
    rowPoints: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.primary,
    },
    rowDescription: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: theme.colors.textMuted,
    },
    barTrack: {
      height: 5,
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
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 15,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
  });
