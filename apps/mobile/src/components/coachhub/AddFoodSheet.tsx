import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { FitFoModal } from "../../lib/appInsets";
import { F } from "../../lib/fonts";
import { hapticLightTap } from "../../lib/haptics";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionFabAction } from "./NutritionFabMenu";

const ACTIONS: ReadonlyArray<{
  key: NutritionFabAction;
  label: string;
  hint: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: "scan", label: "Scan meal", hint: "Photo of your plate", icon: "camera-outline" },
  {
    key: "describe",
    label: "Describe",
    hint: "Type what you ate to estimate macros. No recipe.",
    icon: "create-outline",
  },
  {
    key: "make_meal",
    label: "Make me a meal",
    hint: "Get a recipe from ingredients or an idea",
    icon: "sparkles-outline",
  },
  { key: "search", label: "Search", hint: "Find a food", icon: "search-outline" },
  { key: "barcode", label: "Barcode", hint: "Scan a package", icon: "barcode-outline" },
  { key: "saved", label: "Saved", hint: "Meals you've logged before", icon: "bookmark-outline" },
  { key: "quick_add", label: "Macros", hint: "Log calories by hand", icon: "calculator-outline" },
];

interface AddFoodSheetProps {
  visible: boolean;
  onClose: () => void;
  onSelect: (action: NutritionFabAction) => void;
  themeMode?: ThemeMode;
}

/** Clean bottom sheet to pick how to add food. */
export function AddFoodSheet({
  visible,
  onClose,
  onSelect,
  themeMode = "dark",
}: AddFoodSheetProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const insets = useSafeAreaInsets();

  if (!visible) return null;

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.dismiss}
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 14) + 8 },
          ]}
        >
          <View style={styles.handle} />
          <Text style={styles.title}>Add food</Text>
          <Text style={styles.subtitle}>Log a meal, or get a recipe to cook</Text>

          <View style={styles.list}>
            {ACTIONS.map((action) => (
              <Pressable
                accessibilityLabel={action.label}
                accessibilityRole="button"
                key={action.key}
                onPress={() => {
                  hapticLightTap();
                  onSelect(action.key);
                }}
                style={({ pressed }) => [
                  styles.row,
                  pressed ? styles.rowPressed : null,
                ]}
              >
                <View style={styles.iconWrap}>
                  <Ionicons
                    color={theme.colors.primary}
                    name={action.icon}
                    size={20}
                  />
                </View>
                <View style={styles.copy}>
                  <Text style={styles.rowLabel}>{action.label}</Text>
                  <Text style={styles.rowHint}>{action.hint}</Text>
                </View>
                <Ionicons
                  color={theme.colors.textMuted}
                  name="chevron-forward"
                  size={16}
                />
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

function createStyles(themeMode: ThemeMode) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";

  return StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: isDark ? "rgba(0,0,0,0.55)" : "rgba(15,23,42,0.35)",
    },
    dismiss: {
      ...StyleSheet.absoluteFillObject,
    },
    sheet: {
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingHorizontal: 18,
      paddingTop: 10,
      backgroundColor: c.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      gap: 4,
    },
    handle: {
      alignSelf: "center",
      width: 36,
      height: 4,
      borderRadius: 2,
      marginBottom: 12,
      backgroundColor: isDark ? "rgba(255,255,255,0.18)" : "rgba(15,23,42,0.14)",
    },
    title: {
      fontFamily: F.bold,
      fontSize: 20,
      letterSpacing: -0.3,
      color: c.textPrimary,
    },
    subtitle: {
      fontFamily: F.regular,
      fontSize: 14,
      color: c.textMuted,
      marginBottom: 10,
    },
    list: { gap: 6 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
    },
    rowPressed: { opacity: 0.72 },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    copy: { flex: 1, minWidth: 0, gap: 2 },
    rowLabel: {
      fontFamily: F.semiBold,
      fontSize: 15,
      color: c.textPrimary,
    },
    rowHint: {
      fontFamily: F.regular,
      fontSize: 12.5,
      color: c.textMuted,
    },
  });
}
