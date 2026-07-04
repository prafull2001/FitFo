import { useEffect, useMemo } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useBottomNavFabBounds } from "../lib/tabBarLayout";
import { getBrandAccent } from "./WorkoutCard";
import { getTheme, type ThemeMode } from "../theme";

interface LeaderboardFabProps {
  onPress: () => void;
  onDragRefresh: () => void;
  showBadge?: boolean;
  themeMode?: ThemeMode;
}

const FAB_SIZE = 48;
const HORIZONTAL_INSET = 20;
const DRAG_MIN_DISTANCE = 12;
const SNAP_SPRING = { damping: 18, stiffness: 260 };

/** Bottom-right streak FAB — drag to refresh ranks, tap to open, always snaps home. */
export function LeaderboardFab({
  onPress,
  onDragRefresh,
  showBadge = false,
  themeMode = "dark",
}: LeaderboardFabProps) {
  const theme = getTheme(themeMode);
  const accent = getBrandAccent(theme);
  const { width: windowWidth } = useWindowDimensions();
  const { minY, maxY, defaultY } = useBottomNavFabBounds(FAB_SIZE);

  const homeX = useSharedValue(windowWidth - FAB_SIZE - HORIZONTAL_INSET);
  const homeY = useSharedValue(defaultY);
  const boundsMinX = useSharedValue(HORIZONTAL_INSET);
  const boundsMaxX = useSharedValue(windowWidth - FAB_SIZE - HORIZONTAL_INSET);
  const boundsMinY = useSharedValue(minY);
  const boundsMaxY = useSharedValue(maxY);

  const posX = useSharedValue(homeX.value);
  const posY = useSharedValue(homeY.value);
  const dragStartX = useSharedValue(0);
  const dragStartY = useSharedValue(0);

  useEffect(() => {
    const x = windowWidth - FAB_SIZE - HORIZONTAL_INSET;
    homeX.value = x;
    homeY.value = defaultY;
    boundsMinX.value = HORIZONTAL_INSET;
    boundsMaxX.value = x;
    boundsMinY.value = minY;
    boundsMaxY.value = maxY;
    posX.value = withSpring(x, SNAP_SPRING);
    posY.value = withSpring(defaultY, SNAP_SPRING);
  }, [
    boundsMaxY,
    boundsMinX,
    boundsMinY,
    defaultY,
    homeX,
    homeY,
    maxY,
    minY,
    posX,
    posY,
    windowWidth,
  ]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(DRAG_MIN_DISTANCE)
        .onStart(() => {
          dragStartX.value = posX.value;
          dragStartY.value = posY.value;
        })
        .onUpdate((event) => {
          const nextX = dragStartX.value + event.translationX;
          const nextY = dragStartY.value + event.translationY;
          posX.value = Math.min(
            Math.max(boundsMinX.value, nextX),
            boundsMaxX.value,
          );
          posY.value = Math.min(
            Math.max(boundsMinY.value, nextY),
            boundsMaxY.value,
          );
        })
        .onEnd(() => {
          posX.value = withSpring(homeX.value, SNAP_SPRING);
          posY.value = withSpring(homeY.value, SNAP_SPRING);
          runOnJS(onDragRefresh)();
        }),
    [onDragRefresh],
  );

  const tapGesture = useMemo(
    () =>
      Gesture.Tap()
        .runOnJS(true)
        .onEnd(onPress),
    [onPress],
  );

  const gesture = useMemo(
    () => Gesture.Exclusive(panGesture, tapGesture),
    [panGesture, tapGesture],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: posX.value }, { translateY: posY.value }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessibilityHint="Drag to refresh streak ranks"
        accessibilityLabel="Open streak leaderboard"
        accessibilityRole="button"
        style={[
          styles.fab,
          animatedStyle,
          {
            backgroundColor: theme.colors.surface,
            borderColor: accent,
          },
        ]}
      >
        <Ionicons color={accent} name="flame-outline" size={21} />
        {showBadge ? (
          <View
            style={[
              styles.badge,
              {
                backgroundColor: accent,
                borderColor: theme.colors.surface,
              },
            ]}
          />
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: "absolute",
    left: 0,
    top: 0,
    zIndex: 45,
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: 2,
    right: 2,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
  },
});
