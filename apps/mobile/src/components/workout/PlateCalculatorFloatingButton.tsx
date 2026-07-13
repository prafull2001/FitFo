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
}

export function PlateCalculatorFloatingButton({
  isPro,
  onPress,
  bottomInset = 0,
}: PlateCalculatorFloatingButtonProps) {
  return (
    <View
      pointerEvents="box-none"
      style={[styles.anchor, { bottom: 12 + bottomInset }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          isPro ? "Open plate calculator" : "Unlock plate calculator with Pro"
        }
        onPress={onPress}
        style={({ pressed }) => [
          styles.button,
          pressed ? styles.buttonPressed : null,
        ]}
      >
        <View style={styles.iconWrap}>
          <BarbellPlatesIcon color="#FFFFFF" size={18} />
        </View>
        <Text style={styles.label}>Plate calculator</Text>
        {!isPro ? (
          <View style={styles.proBadgeWrap}>
            <ProBadge themeMode="dark" />
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: "absolute",
    right: 0,
    zIndex: 6,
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
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 12,
    elevation: 4,
  },
  buttonPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
  iconWrap: {
    width: 28,
    height: 28,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 111, 34, 0.28)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
  },
  label: {
    fontFamily: F.semiBold,
    fontSize: 13,
    letterSpacing: 0.1,
    color: C.textPrimary,
  },
  proBadgeWrap: {
    marginLeft: -2,
  },
});
