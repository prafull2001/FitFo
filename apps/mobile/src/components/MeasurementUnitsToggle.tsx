import {
  StyleSheet,
  Switch,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { getTheme, type ThemeMode } from "../theme";
import type { MeasurementUnitSystem } from "../lib/measurementUnits";

/**
 * Theme-aware imperial/metric toggle. Self-contained (drives off `themeMode`
 * via `getTheme`) so it can be dropped into any flow. The onboarding carousel
 * keeps its own bespoke-palette toggle; this one matches the standard app
 * theme used by the gate/wizard screens.
 */
export function MeasurementUnitsToggle({
  onChange,
  themeMode = "dark",
  unitSystem,
}: {
  onChange: (system: MeasurementUnitSystem) => void;
  themeMode?: ThemeMode;
  unitSystem: MeasurementUnitSystem;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const isMetric = unitSystem === "metric";

  return (
    <View style={styles.card}>
      <View style={styles.leading}>
        <View style={styles.icon}>
          <Ionicons color={theme.colors.primary} name="scale-outline" size={20} />
        </View>
        <View style={styles.copy}>
          <Text style={styles.eyebrow}>Units</Text>
          <Text style={styles.hint}>
            {isMetric ? "Kilograms and meters" : "Pounds and feet / inches"}
          </Text>
        </View>
      </View>
      <View style={styles.trailing}>
        <Text style={[styles.unitTag, !isMetric && styles.unitTagActive]}>
          lb / ft
        </Text>
        <Switch
          accessibilityLabel="Use metric units"
          accessibilityRole="switch"
          ios_backgroundColor={theme.colors.surfaceMuted}
          onValueChange={(enabled) => onChange(enabled ? "metric" : "imperial")}
          thumbColor="#FFFFFF"
          trackColor={{ false: theme.colors.surfaceMuted, true: theme.colors.primary }}
          value={isMetric}
        />
        <Text style={[styles.unitTag, isMetric && styles.unitTagActive]}>
          kg / m
        </Text>
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    card: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 10,
    },
    leading: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minWidth: 0,
    },
    icon: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
    },
    copy: {
      flex: 1,
      minWidth: 0,
    },
    eyebrow: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    trailing: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    unitTag: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    unitTagActive: {
      color: theme.colors.primary,
    },
  });
