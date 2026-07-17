import { useMemo } from "react";
import { FitFoModal } from "../../lib/appInsets";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionTargets } from "../../types";

interface NutritionGoalsSheetProps {
  visible: boolean;
  targets: NutritionTargets;
  recommendedTargets?: Partial<Record<"cut" | "maintain" | "bulk", NutritionTargets>> | null;
  onClose: () => void;
  themeMode?: ThemeMode;
}

const TIER_LABELS: Record<"cut" | "maintain" | "bulk", string> = {
  cut: "Cut",
  maintain: "Maintain",
  bulk: "Bulk",
};

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function NutritionGoalsSheet({
  visible,
  targets,
  recommendedTargets = null,
  onClose,
  themeMode = "dark",
}: NutritionGoalsSheetProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = theme.mode === "dark";

  const maintenance = useMemo(
    () => targets.maintenance_calories ?? recommendedTargets?.maintain?.maintenance_calories ?? null,
    [recommendedTargets, targets.maintenance_calories],
  );

  const tier = targets.goal_tier ?? null;

  if (!visible) {
    return null;
  }

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible>
      <Pressable onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={(e) => e.stopPropagation()} style={[styles.sheet, { backgroundColor: c.surface }]}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={[styles.title, { color: c.textPrimary }]}>Your targets</Text>
              <Text style={[styles.subtitle, { color: c.textMuted }]}>Dialed in from your plan. We handle the math.</Text>
            </View>
            <Pressable hitSlop={8} onPress={onClose}>
              <Ionicons color={c.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <ScrollView
            bounces={false}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[
                styles.calorieCard,
                {
                  backgroundColor: isDark ? "rgba(255, 111, 34, 0.10)" : "rgba(71, 88, 240, 0.07)",
                  borderColor: c.primary,
                },
              ]}
            >
              <View style={styles.calorieTopRow}>
                <Text style={[styles.calorieLabel, { color: c.textMuted }]}>Daily calories</Text>
                {tier && TIER_LABELS[tier as keyof typeof TIER_LABELS] ? (
                  <View style={[styles.tierBadge, { backgroundColor: c.primary }]}>
                    <Text style={[styles.tierBadgeText, { color: isDark ? "#1A0A02" : c.surface }]}>
                      {TIER_LABELS[tier as keyof typeof TIER_LABELS]}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.calorieValue, { color: c.textPrimary }]}>
                {num(targets.calories).toLocaleString()}
                <Text style={[styles.calorieUnit, { color: c.textMuted }]}> cal</Text>
              </Text>
              {maintenance ? (
                <Text style={[styles.calorieHint, { color: c.textSecondary }]}>
                  Maintenance ~{num(maintenance).toLocaleString()} cal
                </Text>
              ) : null}
            </View>

            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: c.textMuted }]}>Macros</Text>
              <View style={styles.grid}>
                <StatTile label="Protein" themeMode={themeMode} unit="g" value={num(targets.protein_g)} />
                <StatTile label="Carbs" themeMode={themeMode} unit="g" value={num(targets.carbs_g)} />
                <StatTile label="Fat" themeMode={themeMode} unit="g" value={num(targets.fat_g)} />
              </View>
            </View>

            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: c.textMuted }]}>Hydration & steps</Text>
              <View style={styles.grid}>
                <StatTile label="Water" themeMode={themeMode} unit="oz" value={num(targets.water_oz)} wide />
                <StatTile label="Steps" themeMode={themeMode} value={num(targets.steps)} wide />
              </View>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </FitFoModal>
  );
}

function StatTile({
  label,
  value,
  unit,
  themeMode,
  wide = false,
}: {
  label: string;
  value: number;
  unit?: string;
  themeMode: ThemeMode;
  wide?: boolean;
}) {
  const c = getTheme(themeMode).colors;
  return (
    <View style={[styles.statTile, wide ? styles.statTileWide : null, { backgroundColor: c.surfaceMuted }]}>
      <Text style={[styles.statLabel, { color: c.textMuted }]}>{label}</Text>
      <Text style={[styles.statValue, { color: c.textPrimary }]}>
        {value.toLocaleString()}
        {unit ? <Text style={[styles.statUnit, { color: c.textMuted }]}> {unit}</Text> : null}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
    maxHeight: "88%",
    gap: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  headerText: {
    flex: 1,
    gap: 3,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 20,
    letterSpacing: -0.4,
  },
  subtitle: {
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  scrollContent: {
    gap: 18,
    paddingBottom: 8,
  },
  calorieCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 6,
  },
  calorieTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  calorieLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  tierBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  tierBadgeText: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 0.2,
  },
  calorieValue: {
    fontFamily: F.bold,
    fontSize: 34,
    letterSpacing: -1,
  },
  calorieUnit: {
    fontFamily: F.semiBold,
    fontSize: 16,
    letterSpacing: 0,
  },
  calorieHint: {
    fontFamily: F.medium,
    fontSize: 13,
  },
  section: {
    gap: 10,
  },
  sectionTitle: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  statTile: {
    flexGrow: 1,
    flexBasis: "30%",
    minWidth: 96,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4,
  },
  statTileWide: {
    flexBasis: "47%",
  },
  statLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  statValue: {
    fontFamily: F.bold,
    fontSize: 20,
    letterSpacing: -0.4,
  },
  statUnit: {
    fontFamily: F.semiBold,
    fontSize: 13,
    letterSpacing: 0,
  },
});
