import { useEffect } from "react";
import { StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import type { ShareCardCustomization, ShareElementKey } from "../../lib/workoutShareEditor";
import { getShareElementOffset } from "../../lib/workoutShareEditor";

const ORANGE = "#FF6F22";

interface ShareElementFrameProps {
  id: ShareElementKey;
  customization?: ShareCardCustomization;
  editorMode?: boolean;
  selected?: boolean;
  onSelect?: (id: ShareElementKey | null) => void;
  onOffsetChange?: (id: ShareElementKey, offset: { x: number; y: number }) => void;
  children: React.ReactNode;
}

export function ShareElementFrame({
  id,
  customization,
  editorMode = false,
  selected = false,
  onSelect,
  onOffsetChange,
  children,
}: ShareElementFrameProps) {
  const baseOffset = getShareElementOffset(customization, id);
  const translateX = useSharedValue(baseOffset.x);
  const translateY = useSharedValue(baseOffset.y);

  useEffect(() => {
    translateX.value = baseOffset.x;
    translateY.value = baseOffset.y;
  }, [baseOffset.x, baseOffset.y, translateX, translateY]);

  const panGesture = Gesture.Pan()
    .enabled(editorMode)
    .onBegin(() => {
      if (onSelect) {
        runOnJS(onSelect)(id);
      }
    })
    .onUpdate((event) => {
      translateX.value = baseOffset.x + event.translationX;
      translateY.value = baseOffset.y + event.translationY;
    })
    .onEnd((event) => {
      if (!onOffsetChange) {
        return;
      }
      runOnJS(onOffsetChange)(id, {
        x: baseOffset.x + event.translationX,
        y: baseOffset.y + event.translationY,
      });
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: editorMode ? translateX.value : baseOffset.x },
      { translateY: editorMode ? translateY.value : baseOffset.y },
    ],
  }));

  if (!editorMode && baseOffset.x === 0 && baseOffset.y === 0) {
    return <>{children}</>;
  }

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View
        style={[
          animatedStyle,
          editorMode ? styles.editorWrap : null,
          editorMode && selected ? styles.editorWrapSelected : null,
        ]}
      >
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  editorWrap: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "transparent",
    padding: 2,
  },
  editorWrapSelected: {
    borderColor: ORANGE,
    backgroundColor: "rgba(255, 111, 34, 0.08)",
  },
});
