import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { AppleHealthWorkoutSyncResult } from "../../lib/appleHealthService";
import { getTheme, type ThemeMode } from "../../theme";
import type { WorkoutEnergySummary } from "../../lib/workoutEnergyEstimate";

interface WorkoutEnergyCardProps {
  energy: WorkoutEnergySummary;
  appleHealthSync?: AppleHealthWorkoutSyncResult | null;
  themeMode?: ThemeMode;
}

export function WorkoutEnergyCard({
  energy,
  appleHealthSync = null,
  themeMode = "dark",
}: WorkoutEnergyCardProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);

  const healthLabel =
    appleHealthSync === "saved"
      ? "Saved to Apple Health"
      : appleHealthSync === "failed"
        ? "Could not save to Apple Health"
        : null;

  return (
    <View style={[styles.card, isDark ? styles.cardGlow : null]}>
      <View style={styles.header}>
        <Ionicons color={c.primary} name="flame" size={18} />
        <Text style={[styles.title, { color: c.textPrimary }]}>Energy burned</Text>
      </View>

      <View style={styles.statsRow}>
        <View style={styles.statBlock}>
          <Text style={[styles.statValue, { color: c.textPrimary }]}>
            {energy.activeCaloriesKcal}
          </Text>
          <Text style={[styles.statLabel, { color: c.textMuted }]}>Active cal</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.statBlock}>
          <Text style={[styles.statValue, { color: c.primary }]}>
            +{energy.afterburnCaloriesKcal}
          </Text>
          <Text style={[styles.statLabel, { color: c.textMuted }]}>Gym effect</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.statBlock}>
          <Text style={[styles.statValue, { color: c.textPrimary }]}>
            {energy.totalEffectKcal}
          </Text>
          <Text style={[styles.statLabel, { color: c.textMuted }]}>Total effect</Text>
        </View>
      </View>

      <View style={[styles.effectPill, { backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)" }]}>
        <Text style={[styles.effectLabel, { color: c.primary }]}>{energy.gymEffectLabel}</Text>
        <Text style={[styles.effectDetail, { color: c.textSecondary }]}>{energy.gymEffectDetail}</Text>
      </View>

      {healthLabel ? (
        <View style={styles.healthRow}>
          <Ionicons
            color={appleHealthSync === "saved" ? "#34D399" : c.textMuted}
            name={appleHealthSync === "saved" ? "heart-circle" : "alert-circle-outline"}
            size={16}
          />
          <Text style={[styles.healthText, { color: c.textSecondary }]}>{healthLabel}</Text>
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (mode: ThemeMode) => {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    card: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: mode === "dark" ? "rgba(255,111,34,0.28)" : "rgba(71,88,240,0.18)",
      backgroundColor: c.surface,
      padding: 16,
      gap: 12,
      ...theme.shadows.card,
    },
    cardGlow: {
      shadowColor: "#FF6F22",
      shadowOpacity: 0.14,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: 4,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    title: {
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.2,
    },
    statsRow: {
      flexDirection: "row",
      alignItems: "center",
    },
    statBlock: {
      flex: 1,
      alignItems: "center",
      gap: 2,
    },
    statValue: {
      fontFamily: F.black,
      fontSize: 28,
      lineHeight: 30,
      letterSpacing: -0.8,
    },
    statLabel: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    divider: {
      width: 1,
      height: 36,
      backgroundColor: c.borderSoft,
    },
    effectPill: {
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 2,
    },
    effectLabel: {
      fontFamily: F.bold,
      fontSize: 13,
    },
    effectDetail: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
    },
    healthRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    healthText: {
      fontFamily: F.medium,
      fontSize: 12,
    },
  });
};
