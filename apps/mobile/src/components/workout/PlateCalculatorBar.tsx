import { useState } from "react";
import {
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  UIManager,
  View,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { F } from "../../lib/fonts";
import type { PlateUnit } from "../../lib/plateCalculator";
import { darkColors } from "../../theme";
import { PlateCalculatorContent } from "./PlateCalculatorContent";

const C = darkColors;

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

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

  const toggleExpanded = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((current) => !current);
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
        <View style={styles.bodyWrap}>
          <PlateCalculatorContent
            suggestedTotalWeight={suggestedTotalWeight}
            unit={unit}
            userId={userId}
          />
        </View>
      ) : null}
    </View>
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
  bodyWrap: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
});
