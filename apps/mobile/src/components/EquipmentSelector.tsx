import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  EQUIPMENT_LABELS,
  EQUIPMENT_PRESETS,
  KNOWN_EQUIPMENT,
  normalizeEquipmentList,
  resolveActivePreset,
  type EquipmentPresetId,
  type EquipmentToken,
} from "../lib/equipment";
import { getTheme, type ThemeMode } from "../theme";

interface EquipmentSelectorProps {
  onChange: (equipment: EquipmentToken[]) => void;
  selected: readonly string[];
  themeMode?: ThemeMode;
}

export function EquipmentSelector({
  onChange,
  selected,
  themeMode = "dark",
}: EquipmentSelectorProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = theme.colors.primary;
  const normalized = normalizeEquipmentList(selected);
  const activePreset = resolveActivePreset(normalized);

  const applyPreset = (presetId: EquipmentPresetId) => {
    const preset = EQUIPMENT_PRESETS.find((option) => option.id === presetId);
    if (preset) {
      onChange([...preset.equipment]);
    }
  };

  const toggleToken = (token: EquipmentToken) => {
    const next = new Set(normalized);
    if (next.has(token)) {
      next.delete(token);
    } else {
      next.add(token);
    }
    onChange([...next]);
  };

  return (
    <View style={styles.container}>
      <View style={styles.presetList}>
        {EQUIPMENT_PRESETS.map((preset) => {
          const active = activePreset === preset.id;
          return (
            <Pressable
              key={preset.id}
              accessibilityRole="button"
              accessibilityLabel={preset.label}
              onPress={() => applyPreset(preset.id)}
              style={({ pressed }) => [
                styles.presetCard,
                active ? styles.presetCardActive : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Text
                style={[
                  styles.presetLabel,
                  active ? { color: accent } : null,
                ]}
              >
                {preset.label}
              </Text>
              <Text style={styles.presetDescription}>{preset.description}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.sectionLabel}>Or pick individual equipment</Text>
      <View style={styles.chipGrid}>
        {KNOWN_EQUIPMENT.map((token) => {
          const active = normalized.includes(token);
          return (
            <Pressable
              key={token}
              accessibilityRole="button"
              accessibilityLabel={EQUIPMENT_LABELS[token]}
              onPress={() => toggleToken(token)}
              style={({ pressed }) => [
                styles.chip,
                active ? [styles.chipActive, { borderColor: accent }] : null,
                pressed ? styles.pressed : null,
              ]}
            >
              {active ? (
                <Ionicons color={accent} name="checkmark-circle" size={14} />
              ) : (
                <Ionicons color={theme.colors.textMuted} name="ellipse-outline" size={14} />
              )}
              <Text
                style={[
                  styles.chipText,
                  active ? { color: theme.colors.textPrimary } : null,
                ]}
              >
                {EQUIPMENT_LABELS[token]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {normalized.length === 0 ? (
        <Text style={styles.hint}>Select at least one option so we can tailor workouts.</Text>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      gap: 14,
    },
    presetList: {
      gap: 10,
    },
    presetCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 4,
    },
    presetCardActive: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.10)"
          : "rgba(71, 88, 240, 0.08)",
    },
    presetLabel: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 15,
    },
    presetDescription: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 13,
      lineHeight: 18,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 12,
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    chipGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    chipActive: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.08)",
    },
    chipText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      fontSize: 13,
    },
    hint: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 13,
      lineHeight: 18,
    },
    pressed: {
      opacity: 0.86,
    },
  });
