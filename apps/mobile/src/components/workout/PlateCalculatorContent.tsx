import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../LocalizedText";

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
import { BarbellPlateVisual } from "./BarbellPlateVisual";

const C = darkColors;

type CalculatorMode = "total_to_plates" | "plates_to_total";

export interface PlateCalculatorContentProps {
  unit: PlateUnit;
  userId?: string | null;
  suggestedTotalWeight?: string | null;
}

export function PlateCalculatorContent({
  unit,
  userId = null,
  suggestedTotalWeight = null,
}: PlateCalculatorContentProps) {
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
  const selectedPlates = useMemo(
    () =>
      plateSelections.flatMap((selection) =>
        Array.from({ length: selection.count }, () => selection.plate),
      ),
    [plateSelections],
  );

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
            <>
              <Text style={styles.loadInstruction}>
                Load these plates on each side of the bar.
              </Text>
              <View style={styles.barbellVisualCard}>
                <BarbellPlateVisual
                  height={72}
                  platesPerSide={loadOptions.options[0].platesPerSide}
                  unit={unit}
                />
              </View>
              <View style={styles.optionsList}>
                {loadOptions.options.map((option) => (
                  <View key={option.id} style={styles.optionCard}>
                    <Text style={styles.optionLabel}>{option.label}</Text>
                    <Text style={styles.optionPerSide}>
                      {formatPlatesPerSide(option.platesPerSide)}
                    </Text>
                  </View>
                ))}
              </View>
            </>
          ) : (
            <Text style={styles.helperText}>
              {loadOptions?.message ??
                "Enter a total weight to see loading options per side."}
            </Text>
          )}
        </View>
      ) : (
        <View style={styles.section}>
          <Text style={styles.fieldLabel}>Plates per side</Text>
          <View style={styles.plateGrid}>
            {standardPlates.map((plate) => (
              <View key={plate} style={styles.plateRow}>
                <Text style={styles.plateLabel}>
                  {plate} {unit}
                </Text>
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
            <View style={styles.barbellVisualCard}>
              <BarbellPlateVisual
                height={72}
                platesPerSide={selectedPlates}
                unit={unit}
              />
            </View>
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
  body: {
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
  loadInstruction: {
    fontFamily: F.semiBold,
    fontSize: 13,
    lineHeight: 18,
    color: C.textSecondary,
    textAlign: "center",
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
  barbellVisualCard: {
    width: "100%",
    alignSelf: "center",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.background,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 6,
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
