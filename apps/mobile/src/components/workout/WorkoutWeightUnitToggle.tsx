import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import type { MeasurementUnitSystem } from "../../lib/measurementUnits";

const C = darkColors;

interface WorkoutWeightUnitToggleProps {
  unitSystem: MeasurementUnitSystem;
  onChange: (system: MeasurementUnitSystem) => void;
}

export default function WorkoutWeightUnitToggle({
  unitSystem,
  onChange,
}: WorkoutWeightUnitToggleProps) {
  const isMetric = unitSystem === "metric";

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Weight unit"
      style={styles.container}
    >
      <Pressable
        accessibilityRole="tab"
        accessibilityLabel="Use pounds"
        accessibilityState={{ selected: !isMetric }}
        onPress={() => onChange("imperial")}
        style={[styles.segment, !isMetric && styles.segmentActive]}
      >
        <Text style={[styles.segmentText, !isMetric && styles.segmentTextActive]}>
          lb
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="tab"
        accessibilityLabel="Use kilograms"
        accessibilityState={{ selected: isMetric }}
        onPress={() => onChange("metric")}
        style={[styles.segment, isMetric && styles.segmentActive]}
      >
        <Text style={[styles.segmentText, isMetric && styles.segmentTextActive]}>
          kg
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
    padding: 2,
    gap: 2,
  },
  segment: {
    minWidth: 34,
    height: 26,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  segmentActive: {
    backgroundColor: C.primary,
  },
  segmentText: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 0.3,
    color: C.textMuted,
  },
  segmentTextActive: {
    color: "#FFFFFF",
  },
});
