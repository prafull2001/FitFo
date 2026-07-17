import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { FitFoModal, useScreenInsets } from "../../lib/appInsets";
import { F } from "../../lib/fonts";
import type { PlateUnit } from "../../lib/plateCalculator";
import { darkColors } from "../../theme";
import { BarbellPlatesIcon } from "./BarbellPlatesIcon";
import { PlateCalculatorContent } from "./PlateCalculatorContent";

const C = darkColors;

interface PlateCalculatorSheetProps {
  visible: boolean;
  unit: PlateUnit;
  userId?: string | null;
  suggestedTotalWeight?: string | null;
  onClose: () => void;
}

export function PlateCalculatorSheet({
  visible,
  unit,
  userId = null,
  suggestedTotalWeight = null,
  onClose,
}: PlateCalculatorSheetProps) {
  const insets = useScreenInsets();

  if (!visible) {
    return null;
  }

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.backdrop}>
        <Pressable
          onPress={(event) => event.stopPropagation()}
          style={[
            styles.sheet,
            Platform.OS === "android" ? { paddingBottom: 24 + insets.bottom } : null,
          ]}
        >
          <View style={styles.handle} />

          <View style={styles.header}>
            <View style={styles.headerIcon}>
              <BarbellPlatesIcon color={C.primary} size={20} />
            </View>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>PLATE CALCULATOR</Text>
              <Text style={styles.title}>Load the bar</Text>
            </View>
            <Pressable accessibilityLabel="Close plate calculator" hitSlop={8} onPress={onClose}>
              <Ionicons color={C.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <ScrollView
            bounces={false}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            <PlateCalculatorContent
              suggestedTotalWeight={suggestedTotalWeight}
              unit={unit}
              userId={userId}
            />
          </ScrollView>
        </Pressable>
      </Pressable>
    </FitFoModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  sheet: {
    maxHeight: "82%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: C.surface,
    paddingTop: 8,
    paddingHorizontal: 16,
  },
  handle: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: C.borderSoft,
    marginBottom: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 14,
  },
  headerIcon: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 111, 34, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.28)",
  },
  headerCopy: {
    flex: 1,
    gap: 2,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.3,
    color: C.primary,
  },
  title: {
    fontFamily: F.black,
    fontSize: 20,
    letterSpacing: -0.3,
    color: C.textPrimary,
  },
  content: {
    paddingBottom: 24,
  },
});
