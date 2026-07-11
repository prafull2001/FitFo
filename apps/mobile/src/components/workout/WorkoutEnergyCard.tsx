import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { AppleHealthWorkoutSyncResult } from "../../lib/appleHealthService";
import { getTheme, type ThemeMode } from "../../theme";
import type { WorkoutEnergySummary } from "../../lib/workoutEnergyEstimate";
import {
  WORKOUT_STAT_CARD_HEIGHT,
  WORKOUT_STAT_HERO_SIZE,
  WORKOUT_STAT_PILL_HEIGHT,
} from "./workoutStatCardLayout";

interface WorkoutEnergyCardProps {
  energy: WorkoutEnergySummary;
  appleHealthSync?: AppleHealthWorkoutSyncResult | null;
  themeMode?: ThemeMode;
  fullWidth?: boolean;
  inCarousel?: boolean;
}

export function WorkoutEnergyCard({
  energy,
  appleHealthSync = null,
  themeMode = "dark",
  fullWidth = false,
  inCarousel = false,
}: WorkoutEnergyCardProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, fullWidth, inCarousel);

  const healthLabel =
    !inCarousel && appleHealthSync === "saved"
      ? "Saved to Apple Health"
      : !inCarousel && appleHealthSync === "failed"
        ? "Could not save to Apple Health"
        : null;

  return (
    <View style={styles.card}>
      <View style={styles.energyBlock}>
        <View style={styles.header}>
          <View style={styles.headerTitle}>
            <Ionicons color={theme.colors.primary} name="flame" size={14} />
            <Text style={styles.blockEyebrow}>Energy burned</Text>
          </View>
        </View>

        <View style={styles.energyBody}>
          <View style={styles.heroWrap}>
            <Text style={styles.heroValue}>{energy.totalEffectKcal}</Text>
            <Text style={styles.heroLabel}>total kcal</Text>
          </View>

          <View style={styles.effectPill}>
            <Text style={styles.effectPillText}>{energy.gymEffectLabel}</Text>
          </View>
        </View>
      </View>

      {!inCarousel ? (
        <>
          <Text numberOfLines={1} style={styles.effectDetail}>
            {energy.activeCaloriesKcal} active · +{energy.afterburnCaloriesKcal} gym ·{" "}
            {energy.gymEffectDetail}
          </Text>

          {healthLabel ? (
            <View style={styles.healthRow}>
              <Ionicons
                color={appleHealthSync === "saved" ? "#34D399" : theme.colors.textMuted}
                name={appleHealthSync === "saved" ? "heart-circle" : "alert-circle-outline"}
                size={14}
              />
              <Text style={styles.healthText}>{healthLabel}</Text>
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, fullWidth: boolean, inCarousel: boolean) =>
  StyleSheet.create({
    card: {
      width: "100%",
      ...(fullWidth ? null : { maxWidth: 360 }),
      ...(inCarousel ? { height: WORKOUT_STAT_CARD_HEIGHT } : null),
      borderRadius: 10,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 12,
    },
    energyBlock: {
      flex: inCarousel ? 1 : undefined,
      gap: 10,
      justifyContent: inCarousel ? "center" : undefined,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    headerTitle: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    blockEyebrow: {
      fontFamily: F.semiBold,
      fontSize: 11,
      letterSpacing: 0.4,
      color: theme.colors.textMuted,
    },
    energyBody: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 2,
    },
    heroWrap: {
      width: WORKOUT_STAT_HERO_SIZE,
      height: WORKOUT_STAT_HERO_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    heroValue: {
      fontFamily: F.black,
      fontSize: 36,
      lineHeight: 38,
      letterSpacing: -1,
      color: theme.colors.textPrimary,
    },
    heroLabel: {
      fontFamily: F.medium,
      fontSize: 11,
      color: theme.colors.textMuted,
      marginTop: -2,
    },
    effectPill: {
      minWidth: 36,
      height: WORKOUT_STAT_PILL_HEIGHT,
      paddingHorizontal: 10,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: `${theme.colors.primary}66`,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.02)",
    },
    effectPillText: {
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: 0.1,
      color: theme.colors.primary,
    },
    effectDetail: {
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 15,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
    healthRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    healthText: {
      fontFamily: F.medium,
      fontSize: 11,
      color: theme.colors.textMuted,
    },
  });
