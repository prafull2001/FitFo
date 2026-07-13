import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";

import { F } from "../../lib/fonts";
import { darkColors } from "../../theme";
import { ProBadge } from "../ProLock";
import { BarbellPlatesIcon } from "./BarbellPlatesIcon";

const C = darkColors;

interface PlateCalculatorFloatingButtonProps {
  isPro: boolean;
  onPress: () => void;
  bottomInset?: number;
  /** Renders inline in the set card instead of absolute in the stack. */
  embedded?: boolean;
  /** Smaller chip for the set-card logging area. */
  compact?: boolean;
}

export function PlateCalculatorFloatingButton({
  isPro,
  onPress,
  bottomInset = 0,
  embedded = false,
  compact = false,
}: PlateCalculatorFloatingButtonProps) {
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        isPro ? "Open plate calculator" : "Unlock plate calculator with Pro"
      }
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        compact ? styles.buttonCompact : null,
        pressed ? styles.buttonPressed : null,
      ]}
    >
      <BarbellPlatesIcon color="#FFFFFF" size={compact ? 15 : 18} />
      <Text style={[styles.label, compact ? styles.labelCompact : null]}>
        {compact ? "Plates" : "Plate Calculator"}
      </Text>
      {!isPro ? (
        <View style={styles.proBadgeWrap}>
          <ProBadge themeMode="dark" />
        </View>
      ) : null}
    </Pressable>
  );

  if (embedded) {
    return button;
  }

  return (
    <View
      pointerEvents="box-none"
      style={[styles.anchor, { bottom: 12 + bottomInset }]}
    >
      {button}
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: "absolute",
    right: 4,
    zIndex: 25,
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.42)",
    backgroundColor: "rgba(255, 111, 34, 0.14)",
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 8,
    elevation: 3,
  },
  buttonCompact: {
    gap: 6,
    paddingVertical: 6,
    paddingLeft: 10,
    paddingRight: 11,
    shadowOpacity: 0,
    elevation: 0,
  },
  buttonPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
  label: {
    fontFamily: F.semiBold,
    fontSize: 13,
    letterSpacing: 0.1,
    color: C.textPrimary,
  },
  labelCompact: {
    fontSize: 12,
  },
  proBadgeWrap: {
    marginLeft: -2,
  },
});
