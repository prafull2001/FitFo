import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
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
  onSave: (next: NutritionTargets) => Promise<void>;
  themeMode?: ThemeMode;
}

type Draft = Record<"calories" | "protein_g" | "carbs_g" | "fat_g" | "water_oz" | "steps", string>;

const TIER_ORDER = ["cut", "maintain", "bulk"] as const;
const TIER_LABELS: Record<(typeof TIER_ORDER)[number], string> = {
  cut: "Cut",
  maintain: "Maintain",
  bulk: "Bulk",
};

function toDraft(targets: NutritionTargets): Draft {
  return {
    calories: targets.calories != null ? String(targets.calories) : "",
    protein_g: targets.protein_g != null ? String(targets.protein_g) : "",
    carbs_g: targets.carbs_g != null ? String(targets.carbs_g) : "",
    fat_g: targets.fat_g != null ? String(targets.fat_g) : "",
    water_oz: targets.water_oz != null ? String(targets.water_oz) : "",
    steps: targets.steps != null ? String(targets.steps) : "",
  };
}

function applyTargetsToDraft(targets: NutritionTargets): Draft {
  return toDraft(targets);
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
  const [draft, setDraft] = useState<Draft>(toDraft(targets));
  const [saving, setSaving] = useState(false);
  const [selectedTier, setSelectedTier] = useState<(typeof TIER_ORDER)[number] | null>(
    targets.goal_tier ?? null,
  );

  useEffect(() => {
    if (visible) {
      setDraft(toDraft(targets));
      setSelectedTier(targets.goal_tier ?? null);
    }
  }, [targets, visible]);

  const recommendationOptions = useMemo(
    () =>
      TIER_ORDER.flatMap((tier) => {
        const option = recommendedTargets?.[tier];
        return option?.calories ? [{ tier, targets: option }] : [];
      }),
    [recommendedTargets],
  );

  const maintenance = targets.maintenance_calories ?? recommendationOptions.find(
    (option) => option.tier === "maintain",
  )?.targets.maintenance_calories;

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        calories: Number(draft.calories) || undefined,
        protein_g: Number(draft.protein_g) || undefined,
        carbs_g: Number(draft.carbs_g) || undefined,
        fat_g: Number(draft.fat_g) || undefined,
        water_oz: Number(draft.water_oz) || undefined,
        steps: Number(draft.steps) || undefined,
        goal_tier: selectedTier ?? targets.goal_tier ?? undefined,
        maintenance_calories: maintenance ?? targets.maintenance_calories ?? undefined,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const applyRecommendation = (tier: (typeof TIER_ORDER)[number], next: NutritionTargets) => {
    setDraft(applyTargetsToDraft(next));
    setSelectedTier(tier);
  };

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <Pressable onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={(e) => e.stopPropagation()} style={[styles.sheet, { backgroundColor: c.surface }]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: c.textPrimary }]}>Your targets</Text>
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
            {recommendationOptions.length > 0 ? (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: c.textMuted }]}>Recommended</Text>
                {maintenance ? (
                  <Text style={[styles.sectionHint, { color: c.textSecondary }]}>
                    Based on your intake · maintenance ~{maintenance.toLocaleString()} cal
                  </Text>
                ) : (
                  <Text style={[styles.sectionHint, { color: c.textSecondary }]}>
                    Tap a phase to fill calories and macros from your profile.
                  </Text>
                )}
                <View style={styles.recRow}>
                  {recommendationOptions.map(({ tier, targets: option }) => {
                    const active = selectedTier === tier;
                    return (
                      <Pressable
                        key={tier}
                        onPress={() => applyRecommendation(tier, option)}
                        style={[
                          styles.recChip,
                          {
                            backgroundColor: active
                              ? isDark
                                ? "rgba(255, 111, 34, 0.18)"
                                : "rgba(71, 88, 240, 0.12)"
                              : c.surfaceMuted,
                            borderColor: active ? c.primary : c.borderSoft,
                          },
                        ]}
                      >
                        <Text style={[styles.recChipTitle, { color: c.textPrimary }]}>
                          {TIER_LABELS[tier]}
                        </Text>
                        <Text style={[styles.recChipCal, { color: active ? c.primary : c.textMuted }]}>
                          {num(option.calories).toLocaleString()} cal
                        </Text>
                        <Text style={[styles.recChipMacros, { color: c.textMuted }]}>
                          {num(option.protein_g)}p · {num(option.carbs_g)}c · {num(option.fat_g)}f
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: c.textMuted }]}>Calories & macros</Text>
              <GoalField
                fullWidth
                label="Calories"
                onChange={(v) => setDraft((d) => ({ ...d, calories: v }))}
                themeMode={themeMode}
                value={draft.calories}
              />
              <View style={styles.grid}>
                <GoalField
                  label="Protein (g)"
                  onChange={(v) => setDraft((d) => ({ ...d, protein_g: v }))}
                  themeMode={themeMode}
                  value={draft.protein_g}
                />
                <GoalField
                  label="Carbs (g)"
                  onChange={(v) => setDraft((d) => ({ ...d, carbs_g: v }))}
                  themeMode={themeMode}
                  value={draft.carbs_g}
                />
                <GoalField
                  label="Fat (g)"
                  onChange={(v) => setDraft((d) => ({ ...d, fat_g: v }))}
                  themeMode={themeMode}
                  value={draft.fat_g}
                />
              </View>
            </View>

            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: c.textMuted }]}>Hydration & steps</Text>
              <View style={styles.grid}>
                <GoalField
                  label="Water (oz)"
                  onChange={(v) => setDraft((d) => ({ ...d, water_oz: v }))}
                  themeMode={themeMode}
                  value={draft.water_oz}
                />
                <GoalField
                  label="Steps"
                  onChange={(v) => setDraft((d) => ({ ...d, steps: v }))}
                  themeMode={themeMode}
                  value={draft.steps}
                />
              </View>
            </View>
          </ScrollView>

          <Pressable
            disabled={saving}
            onPress={() => void handleSave()}
            style={[styles.saveBtn, { backgroundColor: c.primary, opacity: saving ? 0.6 : 1 }]}
          >
            <Text style={[styles.saveBtnText, { color: isDark ? "#1A0A02" : c.surface }]}>
              {saving ? "Saving…" : "Save targets"}
            </Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function GoalField({
  label,
  value,
  onChange,
  themeMode,
  fullWidth = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  themeMode: ThemeMode;
  fullWidth?: boolean;
}) {
  const c = getTheme(themeMode).colors;
  return (
    <View style={[styles.field, fullWidth ? styles.fieldFull : null]}>
      <Text style={[styles.fieldLabel, { color: c.textMuted }]}>{label}</Text>
      <TextInput
        keyboardType="numeric"
        onChangeText={onChange}
        placeholder="0"
        placeholderTextColor={c.textMuted}
        style={[styles.fieldInput, { backgroundColor: c.surfaceMuted, color: c.textPrimary }]}
        value={value}
      />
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
    gap: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    fontFamily: F.bold,
    fontSize: 20,
    letterSpacing: -0.4,
  },
  scrollContent: {
    gap: 18,
    paddingBottom: 8,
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
  sectionHint: {
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
    marginTop: -4,
  },
  recRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  recChip: {
    flexGrow: 1,
    flexBasis: "30%",
    minWidth: 96,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 2,
  },
  recChipTitle: {
    fontFamily: F.bold,
    fontSize: 13,
  },
  recChipCal: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: -0.2,
  },
  recChipMacros: {
    fontFamily: F.medium,
    fontSize: 11,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  field: {
    width: "47%",
    gap: 5,
  },
  fieldFull: {
    width: "100%",
  },
  fieldLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  fieldInput: {
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 12,
    fontFamily: F.semiBold,
    fontSize: 16,
  },
  saveBtn: {
    minHeight: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtnText: {
    fontFamily: F.bold,
    fontSize: 15,
  },
});
