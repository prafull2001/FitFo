import { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionTargets } from "../../types";

interface NutritionGoalsSheetProps {
  visible: boolean;
  targets: NutritionTargets;
  onClose: () => void;
  onSave: (next: NutritionTargets) => Promise<void>;
  themeMode?: ThemeMode;
}

type Draft = Record<"calories" | "protein_g" | "carbs_g" | "fat_g" | "water_oz" | "steps", string>;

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

export function NutritionGoalsSheet({
  visible,
  targets,
  onClose,
  onSave,
  themeMode = "dark",
}: NutritionGoalsSheetProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const [draft, setDraft] = useState<Draft>(toDraft(targets));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setDraft(toDraft(targets));
    }
  }, [targets, visible]);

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
      });
      onClose();
    } finally {
      setSaving(false);
    }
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
          <Text style={[styles.subtitle, { color: c.textSecondary }]}>
            Tune calories, macros, hydration, and steps to match your current phase.
          </Text>

          <View style={styles.grid}>
            <GoalField label="Calories" onChange={(v) => setDraft((d) => ({ ...d, calories: v }))} themeMode={themeMode} value={draft.calories} />
            <GoalField label="Protein (g)" onChange={(v) => setDraft((d) => ({ ...d, protein_g: v }))} themeMode={themeMode} value={draft.protein_g} />
            <GoalField label="Carbs (g)" onChange={(v) => setDraft((d) => ({ ...d, carbs_g: v }))} themeMode={themeMode} value={draft.carbs_g} />
            <GoalField label="Fat (g)" onChange={(v) => setDraft((d) => ({ ...d, fat_g: v }))} themeMode={themeMode} value={draft.fat_g} />
            <GoalField label="Water (oz)" onChange={(v) => setDraft((d) => ({ ...d, water_oz: v }))} themeMode={themeMode} value={draft.water_oz} />
            <GoalField label="Steps" onChange={(v) => setDraft((d) => ({ ...d, steps: v }))} themeMode={themeMode} value={draft.steps} />
          </View>

          <Pressable
            disabled={saving}
            onPress={() => void handleSave()}
            style={[styles.saveBtn, { backgroundColor: c.primary, opacity: saving ? 0.6 : 1 }]}
          >
            <Text style={[styles.saveBtnText, { color: c.surface }]}>{saving ? "Saving…" : "Save targets"}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function GoalField({
  label,
  value,
  onChange,
  themeMode,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;
  return (
    <View style={styles.field}>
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
    gap: 14,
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
  subtitle: {
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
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
    marginTop: 4,
  },
  saveBtnText: {
    fontFamily: F.bold,
    fontSize: 15,
  },
});
