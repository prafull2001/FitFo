import { useEffect, useMemo, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionTargets } from "../../types";
import type { NutritionTargetsInput } from "../../lib/api";

interface NutritionGoalsSheetProps {
  visible: boolean;
  targets: NutritionTargets;
  recommendedTargets?: Partial<Record<"cut" | "maintain" | "bulk", NutritionTargets>> | null;
  onClose: () => void;
  onSave?: (targets: NutritionTargetsInput) => Promise<void>;
  themeMode?: ThemeMode;
}

const TIER_LABELS: Record<"cut" | "maintain" | "bulk", string> = {
  cut: "Cut",
  maintain: "Maintain",
  bulk: "Bulk",
};

const TIERS = ["cut", "maintain", "bulk"] as const;

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, "");
}

function draftFromTargets(targets: NutritionTargets) {
  return {
    calories: String(Math.round(num(targets.calories)) || ""),
    protein_g: String(Math.round(num(targets.protein_g)) || ""),
    carbs_g: String(Math.round(num(targets.carbs_g)) || ""),
    fat_g: String(Math.round(num(targets.fat_g)) || ""),
    goal_tier: (targets.goal_tier as "cut" | "maintain" | "bulk" | null) ?? null,
  };
}

export function NutritionGoalsSheet({
  visible,
  targets,
  recommendedTargets = null,
  onClose,
  onSave,
  themeMode = "dark",
}: NutritionGoalsSheetProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = theme.mode === "dark";
  const editable = typeof onSave === "function";

  const [draft, setDraft] = useState(() => draftFromTargets(targets));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setDraft(draftFromTargets(targets));
      setError(null);
      setSaving(false);
    }
  }, [targets, visible]);

  const maintenance = useMemo(
    () => targets.maintenance_calories ?? recommendedTargets?.maintain?.maintenance_calories ?? null,
    [recommendedTargets, targets.maintenance_calories],
  );

  const applyTier = (tier: "cut" | "maintain" | "bulk") => {
    const recommended = recommendedTargets?.[tier];
    if (recommended && num(recommended.calories) > 0) {
      setDraft({
        calories: String(Math.round(num(recommended.calories))),
        protein_g: String(Math.round(num(recommended.protein_g))),
        carbs_g: String(Math.round(num(recommended.carbs_g))),
        fat_g: String(Math.round(num(recommended.fat_g))),
        goal_tier: tier,
      });
      return;
    }
    setDraft((prev) => ({ ...prev, goal_tier: tier }));
  };

  const save = async () => {
    if (!onSave || saving) return;
    const calories = Number(draft.calories);
    if (!Number.isFinite(calories) || calories < 800 || calories > 8000) {
      setError("Enter a daily calorie goal between 800 and 8000.");
      return;
    }
    const protein_g = Number(draft.protein_g);
    const carbs_g = Number(draft.carbs_g);
    const fat_g = Number(draft.fat_g);
    setSaving(true);
    setError(null);
    try {
      await onSave({
        calories: Math.round(calories),
        protein_g: Number.isFinite(protein_g) ? Math.round(protein_g) : undefined,
        carbs_g: Number.isFinite(carbs_g) ? Math.round(carbs_g) : undefined,
        fat_g: Number.isFinite(fat_g) ? Math.round(fat_g) : undefined,
        goal_tier: draft.goal_tier ?? undefined,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save targets.");
    } finally {
      setSaving(false);
    }
  };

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
              <Text style={[styles.subtitle, { color: c.textMuted }]}>
                {editable
                  ? "Set the calories and macros you want to hit each day."
                  : "Dialed in from your plan. We handle the math."}
              </Text>
            </View>
            <Pressable hitSlop={8} onPress={onClose}>
              <Ionicons color={c.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <ScrollView
            bounces={false}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {editable ? (
              <View style={styles.tierRow}>
                {TIERS.map((tier) => {
                  const active = draft.goal_tier === tier;
                  return (
                    <Pressable
                      key={tier}
                      onPress={() => applyTier(tier)}
                      style={[
                        styles.tierChip,
                        {
                          backgroundColor: active
                            ? c.primary
                            : isDark
                              ? "rgba(255,255,255,0.06)"
                              : c.surfaceMuted,
                          borderColor: active ? c.primary : c.borderSoft,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.tierChipText,
                          { color: active ? (isDark ? "#1A0A02" : c.surface) : c.textPrimary },
                        ]}
                      >
                        {TIER_LABELS[tier]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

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
                {draft.goal_tier && TIER_LABELS[draft.goal_tier] ? (
                  <View style={[styles.tierBadge, { backgroundColor: c.primary }]}>
                    <Text style={[styles.tierBadgeText, { color: isDark ? "#1A0A02" : c.surface }]}>
                      {TIER_LABELS[draft.goal_tier]}
                    </Text>
                  </View>
                ) : null}
              </View>
              {editable ? (
                <TextInput
                  keyboardAppearance={isDark ? "dark" : "light"}
                  keyboardType="number-pad"
                  onChangeText={(v) =>
                    setDraft((prev) => ({ ...prev, calories: digitsOnly(v).slice(0, 4) }))
                  }
                  placeholder="2200"
                  placeholderTextColor={c.textMuted}
                  selectTextOnFocus
                  style={[styles.calorieInput, { color: c.textPrimary, borderColor: c.borderSoft }]}
                  systemFont
                  value={draft.calories}
                />
              ) : (
                <Text style={[styles.calorieValue, { color: c.textPrimary }]}>
                  {num(targets.calories).toLocaleString()}
                  <Text style={[styles.calorieUnit, { color: c.textMuted }]}> cal</Text>
                </Text>
              )}
              {maintenance ? (
                <Text style={[styles.calorieHint, { color: c.textSecondary }]}>
                  Maintenance ~{num(maintenance).toLocaleString()} cal
                </Text>
              ) : null}
            </View>

            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: c.textMuted }]}>Macros</Text>
              {editable ? (
                <View style={styles.grid}>
                  <MacroField
                    label="Protein"
                    onChange={(v) => setDraft((prev) => ({ ...prev, protein_g: v }))}
                    themeMode={themeMode}
                    unit="g"
                    value={draft.protein_g}
                  />
                  <MacroField
                    label="Carbs"
                    onChange={(v) => setDraft((prev) => ({ ...prev, carbs_g: v }))}
                    themeMode={themeMode}
                    unit="g"
                    value={draft.carbs_g}
                  />
                  <MacroField
                    label="Fat"
                    onChange={(v) => setDraft((prev) => ({ ...prev, fat_g: v }))}
                    themeMode={themeMode}
                    unit="g"
                    value={draft.fat_g}
                  />
                </View>
              ) : (
                <View style={styles.grid}>
                  <StatTile label="Protein" themeMode={themeMode} unit="g" value={num(targets.protein_g)} />
                  <StatTile label="Carbs" themeMode={themeMode} unit="g" value={num(targets.carbs_g)} />
                  <StatTile label="Fat" themeMode={themeMode} unit="g" value={num(targets.fat_g)} />
                </View>
              )}
            </View>

            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: c.textMuted }]}>Hydration & steps</Text>
              <View style={styles.grid}>
                <StatTile label="Water" themeMode={themeMode} unit="oz" value={num(targets.water_oz)} wide />
                <StatTile label="Steps" themeMode={themeMode} value={num(targets.steps)} wide />
              </View>
            </View>

            {error ? <Text style={[styles.error, { color: c.error }]}>{error}</Text> : null}

            {editable ? (
              <Pressable
                disabled={saving}
                onPress={() => void save()}
                style={[styles.saveBtn, { backgroundColor: c.primary }, saving ? styles.saveBtnDisabled : null]}
              >
                {saving ? (
                  <ActivityIndicator color={isDark ? "#1A0A02" : c.surface} />
                ) : (
                  <Text style={[styles.saveBtnText, { color: isDark ? "#1A0A02" : c.surface }]}>
                    Save targets
                  </Text>
                )}
              </Pressable>
            ) : null}
          </ScrollView>
        </Pressable>
      </Pressable>
    </FitFoModal>
  );
}

function MacroField({
  label,
  value,
  unit,
  onChange,
  themeMode,
}: {
  label: string;
  value: string;
  unit: string;
  onChange: (v: string) => void;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;
  return (
    <View style={[styles.statTile, { backgroundColor: c.surfaceMuted }]}>
      <Text style={[styles.statLabel, { color: c.textMuted }]}>{label}</Text>
      <View style={styles.macroInputRow}>
        <TextInput
          keyboardAppearance={themeMode === "dark" ? "dark" : "light"}
          keyboardType="number-pad"
          onChangeText={(v) => onChange(digitsOnly(v).slice(0, 4))}
          placeholder="0"
          placeholderTextColor={c.textMuted}
          selectTextOnFocus
          style={[styles.macroInput, { color: c.textPrimary }]}
          systemFont
          value={value}
        />
        <Text style={[styles.statUnit, { color: c.textMuted }]}>{unit}</Text>
      </View>
    </View>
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
  tierRow: {
    flexDirection: "row",
    gap: 8,
  },
  tierChip: {
    flex: 1,
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
  },
  tierChipText: {
    fontFamily: F.bold,
    fontSize: 13,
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
  calorieInput: {
    fontFamily: F.bold,
    fontSize: 34,
    letterSpacing: -1,
    borderBottomWidth: 1,
    paddingVertical: 4,
    marginTop: 2,
  },
  calorieUnit: {
    fontFamily: F.medium,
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
  macroInputRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 4,
  },
  macroInput: {
    flex: 1,
    fontFamily: F.bold,
    fontSize: 20,
    letterSpacing: -0.4,
    paddingVertical: 0,
    minWidth: 40,
  },
  statUnit: {
    fontFamily: F.medium,
    fontSize: 13,
    letterSpacing: 0,
  },
  error: {
    fontFamily: F.medium,
    fontSize: 13,
  },
  saveBtn: {
    alignItems: "center",
    borderRadius: 14,
    justifyContent: "center",
    minHeight: 52,
    marginTop: 4,
  },
  saveBtnDisabled: {
    opacity: 0.55,
  },
  saveBtnText: {
    fontFamily: F.bold,
    fontSize: 16,
  },
});
