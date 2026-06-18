import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_LABELS,
  EQUIPMENT_PRESETS,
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

function chunkPairs<T>(items: readonly T[]): T[][] {
  const pairs: T[][] = [];
  for (let index = 0; index < items.length; index += 2) {
    pairs.push(items.slice(index, index + 2) as T[]);
  }
  return pairs;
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

      <View style={styles.categoryList}>
        {EQUIPMENT_CATEGORIES.map((category) => (
          <View key={category.label} style={styles.categoryBlock}>
            <Text style={styles.categoryLabel}>{category.label}</Text>
            {chunkPairs(category.equipment).map((row, rowIndex) => (
              <View
                key={`${category.label}-${rowIndex}`}
                style={styles.chipRow}
              >
                {row.map((token) => {
                  const active = normalized.includes(token);
                  return (
                    <Pressable
                      key={token}
                      accessibilityRole="button"
                      accessibilityLabel={EQUIPMENT_LABELS[token]}
                      accessibilityState={{ selected: active }}
                      onPress={() => toggleToken(token)}
                      style={({ pressed }) => [
                        styles.chip,
                        active ? [styles.chipActive, { borderColor: accent }] : null,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      {active ? (
                        <Ionicons color={accent} name="checkmark-circle" size={16} />
                      ) : (
                        <View style={styles.chipIconPlaceholder} />
                      )}
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.chipText,
                          active ? styles.chipTextActive : null,
                        ]}
                      >
                        {EQUIPMENT_LABELS[token]}
                      </Text>
                    </Pressable>
                  );
                })}
                {row.length === 1 ? <View style={styles.chipSpacer} /> : null}
              </View>
            ))}
          </View>
        ))}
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
      gap: 18,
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
    categoryList: {
      gap: 16,
    },
    categoryBlock: {
      gap: 8,
    },
    categoryLabel: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    chipRow: {
      flexDirection: "row",
      gap: 8,
    },
    chip: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surface,
      minHeight: 42,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    chipSpacer: {
      flex: 1,
    },
    chipActive: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.08)"
          : "rgba(71, 88, 240, 0.08)",
    },
    chipIconPlaceholder: {
      width: 16,
      height: 16,
    },
    chipText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      fontSize: 14,
    },
    chipTextActive: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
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
