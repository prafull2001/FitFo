import { useEffect, useMemo, useState } from "react";
import {
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  UIManager,
  View,
} from "react-native";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { F } from "../../lib/fonts";
import {
  calculatePlateLoadOptions,
  calculateTotalFromPlateSelection,
  formatPlateWeight,
  formatPlatesPerSide,
  getDefaultBarWeight,
  getStandardPlates,
  parsePositiveNumber,
  type PlateSideSelection,
  type PlateUnit,
} from "../../lib/plateCalculator";
import { getSavedBarWeight, saveBarWeight } from "../../lib/plateCalculatorPrefs";
import { darkColors } from "../../theme";

const C = darkColors;

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type CalculatorMode = "total_to_plates" | "plates_to_total";

interface PlateCalculatorBarProps {
  unit: PlateUnit;
  userId?: string | null;
  suggestedTotalWeight?: string | null;
}

export function PlateCalculatorBar({
  unit,
  userId = null,
  suggestedTotalWeight = null,
}: PlateCalculatorBarProps) {
  const insets = useSafeAreaInsets();
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<CalculatorMode>("total_to_plates");
  const [barWeightText, setBarWeightText] = useState(String(getDefaultBarWeight(unit)));
  const [totalWeightText, setTotalWeightText] = useState("");
  const [plateCounts, setPlateCounts] = useState<Record<number, number>>({});

  const standardPlates = getStandardPlates(unit);
  const barWeight = parsePositiveNumber(barWeightText) ?? getDefaultBarWeight(unit);

  useEffect(() => {
    setBarWeightText(String(getDefaultBarWeight(unit)));
    setPlateCounts({});
    void getSavedBarWeight(unit, userId).then((saved) => {
      setBarWeightText(String(saved));
    });
  }, [unit, userId]);

  useEffect(() => {
    if (suggestedTotalWeight?.trim()) {
      setTotalWeightText(suggestedTotalWeight.trim());
    }
  }, [suggestedTotalWeight]);

  const loadOptions = useMemo(() => {
    const totalWeight = parsePositiveNumber(totalWeightText);
    if (totalWeight == null) {
      return null;
    }
    return calculatePlateLoadOptions({
      totalWeight,
      barWeight,
      unit,
    });
  }, [barWeight, totalWeightText, unit]);

  const plateSelections = useMemo<PlateSideSelection[]>(
    () =>
      standardPlates
        .map((plate) => ({
          plate,
          count: plateCounts[plate] ?? 0,
        }))
        .filter((selection) => selection.count > 0),
    [plateCounts, standardPlates],
  );

  const computedTotal = useMemo(
    () =>
      calculateTotalFromPlateSelection({
        barWeight,
        selections: plateSelections,
      }),
    [barWeight, plateSelections],
  );

  const perSideFromSelections = plateSelections.reduce(
    (sum, selection) => sum + selection.plate * selection.count,
    0,
  );

  const toggleExpanded = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((current) => !current);
  };

  const handleBarWeightChange = (value: string) => {
    setBarWeightText(value);
    const parsed = parsePositiveNumber(value);
    if (parsed != null) {
      void saveBarWeight(unit, parsed, userId);
    }
  };

  const adjustPlateCount = (plate: number, delta: number) => {
    setPlateCounts((current) => {
      const nextCount = Math.max(0, (current[plate] ?? 0) + delta);
      return {
        ...current,
        [plate]: nextCount,
      };
    });
  };

  return (
    <View style={[styles.root, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={toggleExpanded}
        style={styles.collapsedHeader}
      >
        <View style={styles.collapsedLeft}>
          <Ionicons color={C.primary} name="calculator-outline" size={18} />
          <Text style={styles.collapsedTitle}>Plate calculator</Text>
        </View>
        <Ionicons
          color={C.textMuted}
          name={expanded ? "chevron-down" : "chevron-up"}
          size={18}
        />
      </Pressable>

      {expanded ? (
        <View style={styles.body}>
          <View style={styles.modeRow}>
            <ModeChip
              active={mode === "total_to_plates"}
              label="Total → plates"
              onPress={() => setMode("total_to_plates")}
            />
            <ModeChip
              active={mode === "plates_to_total"}
              label="Plates → total"
              onPress={() => setMode("plates_to_total")}
            />
          </View>

          <View style={styles.barWeightRow}>
            <Text style={styles.fieldLabel}>Bar weight</Text>
            <View style={styles.inlineInputWrap}>
              <TextInput
                keyboardType="decimal-pad"
                onChangeText={handleBarWeightChange}
                style={styles.inlineInput}
                value={barWeightText}
              />
              <Text style={styles.unitText}>{unit}</Text>
            </View>
          </View>

          {mode === "total_to_plates" ? (
            <View style={styles.section}>
              <Text style={styles.fieldLabel}>Target total</Text>
              <View style={styles.inlineInputWrap}>
                <TextInput
                  keyboardType="decimal-pad"
                  onChangeText={setTotalWeightText}
                  placeholder="225"
                  placeholderTextColor={C.textMuted}
                  style={styles.inlineInput}
                  value={totalWeightText}
                />
                <Text style={styles.unitText}>{unit}</Text>
              </View>

              {loadOptions?.options.length ? (
                <View style={styles.optionsList}>
                  {loadOptions.options.map((option) => (
                    <View key={option.id} style={styles.optionCard}>
                      <Text style={styles.optionLabel}>{option.label}</Text>
                      <Text style={styles.optionPerSide}>
                        Per side: {formatPlatesPerSide(option.platesPerSide)}
                      </Text>
                      <Text style={styles.optionTotal}>
                        Total {formatPlateWeight(option.totalWeight, unit)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={styles.helperText}>
                  {loadOptions?.message ??
                    "Enter a total weight to see up to three loading options per side."}
                </Text>
              )}
            </View>
          ) : (
            <View style={styles.section}>
              <Text style={styles.fieldLabel}>Plates per side</Text>
              <View style={styles.plateGrid}>
                {standardPlates.map((plate) => (
                  <View key={plate} style={styles.plateRow}>
                    <Text style={styles.plateLabel}>{plate} {unit}</Text>
                    <View style={styles.plateStepper}>
                      <Pressable
                        onPress={() => adjustPlateCount(plate, -1)}
                        style={styles.stepperBtn}
                      >
                        <Text style={styles.stepperBtnText}>−</Text>
                      </Pressable>
                      <Text style={styles.plateCount}>{plateCounts[plate] ?? 0}</Text>
                      <Pressable
                        onPress={() => adjustPlateCount(plate, 1)}
                        style={styles.stepperBtn}
                      >
                        <Text style={styles.stepperBtnText}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>

              <View style={styles.totalCard}>
                <Text style={styles.totalEyebrow}>Per side</Text>
                <Text style={styles.totalValue}>
                  {perSideFromSelections > 0
                    ? formatPlateWeight(perSideFromSelections, unit)
                    : "—"}
                </Text>
                <Text style={styles.totalEyebrow}>Total weight</Text>
                <Text style={styles.totalValueLarge}>
                  {formatPlateWeight(computedTotal, unit)}
                </Text>
                <Text style={styles.helperText}>
                  Bar {formatPlateWeight(barWeight, unit)} + both sides combined.
                </Text>
              </View>
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

function ModeChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.modeChip, active ? styles.modeChipActive : null]}
    >
      <Text style={[styles.modeChipText, active ? styles.modeChipTextActive : null]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    borderTopWidth: 1,
    borderTopColor: C.borderSoft,
    backgroundColor: C.surface,
  },
  collapsedHeader: {
    minHeight: 46,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  collapsedLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  collapsedTitle: {
    fontFamily: F.semiBold,
    fontSize: 14,
    color: C.textPrimary,
  },
  body: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 12,
  },
  modeRow: {
    flexDirection: "row",
    gap: 8,
  },
  modeChip: {
    flex: 1,
    minHeight: 36,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  modeChipActive: {
    borderColor: C.primary,
    backgroundColor: "rgba(255, 107, 44, 0.12)",
  },
  modeChipText: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
  },
  modeChipTextActive: {
    color: C.primary,
    fontFamily: F.bold,
  },
  barWeightRow: {
    gap: 6,
  },
  fieldLabel: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.2,
    color: C.textMuted,
  },
  inlineInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  inlineInput: {
    flex: 1,
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
    paddingHorizontal: 12,
    fontFamily: F.semiBold,
    fontSize: 18,
    color: C.textPrimary,
  },
  unitText: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.textMuted,
    minWidth: 20,
  },
  section: {
    gap: 10,
  },
  optionsList: {
    gap: 8,
  },
  optionCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  optionLabel: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.4,
    color: C.primary,
  },
  optionPerSide: {
    fontFamily: F.semiBold,
    fontSize: 15,
    color: C.textPrimary,
  },
  optionTotal: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
  },
  helperText: {
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 17,
    color: C.textMuted,
  },
  plateGrid: {
    gap: 8,
  },
  plateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  plateLabel: {
    fontFamily: F.semiBold,
    fontSize: 14,
    color: C.textPrimary,
    minWidth: 72,
  },
  plateStepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  stepperBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.background,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperBtnText: {
    fontFamily: F.bold,
    fontSize: 16,
    color: C.textPrimary,
  },
  plateCount: {
    minWidth: 18,
    fontFamily: F.bold,
    fontSize: 15,
    color: C.textPrimary,
    textAlign: "center",
  },
  totalCard: {
    marginTop: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 4,
    alignItems: "center",
  },
  totalEyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: C.textMuted,
  },
  totalValue: {
    fontFamily: F.semiBold,
    fontSize: 18,
    color: C.textPrimary,
  },
  totalValueLarge: {
    fontFamily: F.black,
    fontSize: 30,
    lineHeight: 32,
    color: C.textPrimary,
    letterSpacing: -0.5,
  },
});
