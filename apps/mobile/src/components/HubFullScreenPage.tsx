import type { ReactNode } from "react";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { getTheme, type ThemeMode } from "../theme";

// Width of the left-edge strip where a rightward drag counts as "swipe back",
// matching the iOS interactive-pop gesture. Restricting activation to the edge
// keeps inner horizontal scrollers/carousels working everywhere else.
const EDGE_ACTIVATION_WIDTH = 48;
const SWIPE_DISTANCE_THRESHOLD = 80;
const SWIPE_VELOCITY_THRESHOLD = 600;

interface HubFullScreenPageProps {
  children: ReactNode;
  /**
   * When provided, a left-edge rightward swipe dismisses the page (same intent
   * as pressing the header back button).
   */
  onSwipeBack?: () => void;
  themeMode?: ThemeMode;
  visible: boolean;
}

export function HubFullScreenPage({
  children,
  onSwipeBack,
  themeMode = "dark",
  visible,
}: HubFullScreenPageProps) {
  if (!visible) {
    return null;
  }

  const theme = getTheme(themeMode);

  return (
    <View
      style={[
        StyleSheet.absoluteFillObject,
        styles.shell,
        { backgroundColor: theme.colors.background },
      ]}
    >
      {onSwipeBack ? (
        <SwipeBackArea onSwipeBack={onSwipeBack}>{children}</SwipeBackArea>
      ) : (
        children
      )}
    </View>
  );
}

function SwipeBackArea({
  children,
  onSwipeBack,
}: {
  children: ReactNode;
  onSwipeBack: () => void;
}) {
  const translateX = useSharedValue(0);

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        // Only begin from the left edge so mid-screen horizontal scrollers and
        // taps are untouched.
        .hitSlop({ left: 0, width: EDGE_ACTIVATION_WIDTH })
        // Require a clear rightward drag; let vertical scrolls win.
        .activeOffsetX(18)
        .failOffsetY([-16, 16])
        .onUpdate((event) => {
          translateX.value = Math.max(0, event.translationX);
        })
        .onEnd((event) => {
          const shouldDismiss =
            event.translationX > SWIPE_DISTANCE_THRESHOLD ||
            event.velocityX > SWIPE_VELOCITY_THRESHOLD;
          if (shouldDismiss) {
            runOnJS(onSwipeBack)();
          }
          translateX.value = withSpring(0, { damping: 22, stiffness: 220 });
        }),
    [onSwipeBack, translateX],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={[styles.swipeArea, animatedStyle]}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    zIndex: 30,
  },
  swipeArea: {
    flex: 1,
  },
});
