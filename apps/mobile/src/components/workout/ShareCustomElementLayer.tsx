import { StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type { ShareCardCustomization, ShareElementKey } from "../../lib/workoutShareEditor";
import {
  WORKOUT_SHARE_CARD_HEIGHT,
  WORKOUT_SHARE_CARD_WIDTH,
} from "../../lib/workoutShareTemplates";

const ORANGE = "#FF6F22";
const TEXT = "#FFF8F5";

interface ShareCustomElementLayerProps {
  customization?: ShareCardCustomization;
  editorMode?: boolean;
  selectedElementId?: ShareElementKey | null;
  onSelect?: (id: string) => void;
  onMove?: (id: string, x: number, y: number) => void;
}

export function ShareCustomElementLayer({
  customization,
  editorMode = false,
  selectedElementId = null,
  onSelect,
  onMove,
}: ShareCustomElementLayerProps) {
  if (!customization?.customElements.length) {
    return null;
  }

  return (
    <>
      {customization.customElements.map((element) => (
        <DraggableCustomElement
          key={element.id}
          editorMode={editorMode}
          element={element}
          onMove={onMove}
          onSelect={onSelect}
          selected={selectedElementId === (`custom:${element.id}` as ShareElementKey)}
        />
      ))}
    </>
  );
}

function DraggableCustomElement({
  element,
  editorMode,
  selected,
  onSelect,
  onMove,
}: {
  element: ShareCardCustomization["customElements"][number];
  editorMode: boolean;
  selected: boolean;
  onSelect?: (id: string) => void;
  onMove?: (id: string, x: number, y: number) => void;
}) {
  const left = element.x * WORKOUT_SHARE_CARD_WIDTH;
  const top = element.y * WORKOUT_SHARE_CARD_HEIGHT;
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  const panGesture = Gesture.Pan()
    .enabled(editorMode)
    .onBegin(() => {
      if (onSelect) {
        runOnJS(onSelect)(element.id);
      }
    })
    .onUpdate((event) => {
      translateX.value = event.translationX;
      translateY.value = event.translationY;
    })
    .onEnd((event) => {
      if (!onMove) {
        translateX.value = 0;
        translateY.value = 0;
        return;
      }
      const nextX = Math.min(
        0.92,
        Math.max(0.02, (left + event.translationX) / WORKOUT_SHARE_CARD_WIDTH),
      );
      const nextY = Math.min(
        0.9,
        Math.max(0.08, (top + event.translationY) / WORKOUT_SHARE_CARD_HEIGHT),
      );
      runOnJS(onMove)(element.id, nextX, nextY);
      translateX.value = 0;
      translateY.value = 0;
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
    ],
  }));

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View
        pointerEvents={editorMode ? "auto" : "box-none"}
        style={[
          styles.customElement,
          { left, top },
          animatedStyle,
          editorMode ? styles.customElementEditor : null,
          editorMode && selected ? styles.customElementSelected : null,
        ]}
      >
        <Text style={styles.customElementText}>{element.text}</Text>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  customElement: {
    position: "absolute",
    maxWidth: WORKOUT_SHARE_CARD_WIDTH * 0.72,
    zIndex: 20,
  },
  customElementEditor: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "transparent",
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  customElementSelected: {
    borderColor: ORANGE,
    backgroundColor: "rgba(255, 111, 34, 0.08)",
  },
  customElementText: {
    fontFamily: F.condensedBlack,
    fontSize: 24,
    lineHeight: 26,
    color: TEXT,
    textAlign: "center",
  },
});
