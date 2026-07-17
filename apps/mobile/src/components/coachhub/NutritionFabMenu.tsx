import { useEffect, useMemo, useRef } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { hapticLightTap } from "../../lib/haptics";
import { getTheme, type ThemeMode } from "../../theme";

export type NutritionFabAction =
  | "scan"
  | "describe"
  | "search"
  | "barcode"
  | "saved"
  | "quick_add";

const ACTIONS: ReadonlyArray<{
  key: NutritionFabAction;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: "scan", label: "Scan meal", icon: "camera" },
  { key: "describe", label: "Describe", icon: "create-outline" },
  { key: "search", label: "Search", icon: "search" },
  { key: "barcode", label: "Barcode", icon: "barcode-outline" },
  { key: "saved", label: "Saved", icon: "bookmark-outline" },
  { key: "quick_add", label: "Macros", icon: "calculator-outline" },
];

const FAB_SIZE = 60;
const ACTION_SIZE = 48;
const ACTION_GAP = 14;
const STAGGER_MS = 35;

interface NutritionFabMenuProps {
  visible: boolean;
  bottom: number;
  onClose: () => void;
  onSelect: (action: NutritionFabAction) => void;
  themeMode?: ThemeMode;
}

/** Transparent speed-dial over the nutrition FAB — actions fan up from the +. */
export function NutritionFabMenu({
  visible,
  bottom,
  onClose,
  onSelect,
  themeMode = "dark",
}: NutritionFabMenuProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);

  const progress = useRef(new Animated.Value(0)).current;
  const actionAnims = useRef(
    ACTIONS.map(() => ({
      opacity: new Animated.Value(0),
      translateY: new Animated.Value(18),
      scale: new Animated.Value(0.85),
    })),
  ).current;

  useEffect(() => {
    if (!visible) {
      progress.setValue(0);
      for (const anim of actionAnims) {
        anim.opacity.setValue(0);
        anim.translateY.setValue(18);
        anim.scale.setValue(0.85);
      }
      return;
    }

    progress.setValue(0);
    Animated.spring(progress, {
      toValue: 1,
      useNativeDriver: true,
      tension: 92,
      friction: 11,
    }).start();

    const staggered = ACTIONS.map((_, index) => {
      const fromBottom = ACTIONS.length - 1 - index;
      const anim = actionAnims[fromBottom];
      anim.opacity.setValue(0);
      anim.translateY.setValue(22);
      anim.scale.setValue(0.82);
      return Animated.parallel([
        Animated.timing(anim.opacity, {
          toValue: 1,
          duration: 180,
          delay: index * STAGGER_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(anim.translateY, {
          toValue: 0,
          delay: index * STAGGER_MS,
          useNativeDriver: true,
          tension: 120,
          friction: 12,
        }),
        Animated.spring(anim.scale, {
          toValue: 1,
          delay: index * STAGGER_MS,
          useNativeDriver: true,
          tension: 120,
          friction: 12,
        }),
      ]);
    });
    Animated.parallel(staggered).start();
  }, [actionAnims, progress, visible]);

  const fabRotate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "45deg"],
  });
  const backdropOpacity = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
  });

  const handleSelect = (action: NutritionFabAction) => {
    hapticLightTap();
    onSelect(action);
  };

  if (!visible) {
    return null;
  }

  return (
    <FitFoModal
      animationType="none"
      onRequestClose={onClose}
      transparent
      visible
    >
      <View style={styles.root} pointerEvents="box-none">
        <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]}>
          <Pressable
            accessibilityLabel="Dismiss"
            accessibilityRole="button"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <View
          pointerEvents="box-none"
          style={[styles.dock, { bottom: bottom }]}
        >
          <View style={styles.actionsColumn} pointerEvents="box-none">
            {ACTIONS.map((action, index) => {
              const anim = actionAnims[index];
              return (
                <Animated.View
                  key={action.key}
                  style={[
                    styles.actionRow,
                    {
                      opacity: anim.opacity,
                      transform: [
                        { translateY: anim.translateY },
                        { scale: anim.scale },
                      ],
                    },
                  ]}
                >
                  <Pressable
                    accessibilityLabel={action.label}
                    accessibilityRole="button"
                    onPress={() => handleSelect(action.key)}
                    style={({ pressed }) => [
                      styles.actionLabelChip,
                      pressed ? styles.actionPressed : null,
                    ]}
                  >
                    <Text style={styles.actionLabel}>{action.label}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={action.label}
                    accessibilityRole="button"
                    onPress={() => handleSelect(action.key)}
                    style={({ pressed }) => [
                      styles.actionBtn,
                      pressed ? styles.actionPressed : null,
                    ]}
                  >
                    <Ionicons
                      color={isDark ? c.primaryLight : c.primary}
                      name={action.icon}
                      size={20}
                    />
                  </Pressable>
                </Animated.View>
              );
            })}
          </View>

          <Animated.View style={{ transform: [{ rotate: fabRotate }] }}>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => [
                styles.fab,
                pressed ? styles.fabPressed : null,
              ]}
            >
              <Ionicons
                color={isDark ? "#080808" : c.surface}
                name="add"
                size={26}
              />
            </Pressable>
          </Animated.View>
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
    root: {
      flex: 1,
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: isDark ? "rgba(0,0,0,0.55)" : "rgba(15,23,42,0.35)",
    },
    dock: {
      position: "absolute",
      right: 20,
      alignItems: "flex-end",
      gap: ACTION_GAP,
    },
    actionsColumn: {
      alignItems: "flex-end",
      gap: ACTION_GAP,
      marginBottom: 2,
    },
    actionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    actionLabelChip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: isDark ? "rgba(30,30,30,0.92)" : "rgba(255,255,255,0.96)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)",
      ...theme.shadows.card,
    },
    actionLabel: {
      fontFamily: F.semiBold,
      fontSize: 13,
      letterSpacing: -0.2,
      color: c.textPrimary,
    },
    actionBtn: {
      width: ACTION_SIZE,
      height: ACTION_SIZE,
      borderRadius: ACTION_SIZE / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "#1E1E1E" : "#FFFFFF",
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.28)" : "rgba(71,88,240,0.18)",
      ...theme.shadows.card,
    },
    actionPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.97 }],
    },
    fab: {
      width: FAB_SIZE,
      height: FAB_SIZE,
      borderRadius: FAB_SIZE / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
      ...theme.shadows.primary,
    },
    fabPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.97 }],
    },
  });
}
