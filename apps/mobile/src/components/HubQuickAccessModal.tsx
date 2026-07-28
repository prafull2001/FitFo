import { createContext, useContext, useEffect, useRef } from "react";
import { FitFoModal } from "../lib/appInsets";
import {
  Animated,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderHandlers,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ReactNode } from "react";

import { getTheme, type ThemeMode } from "../theme";

interface BottomSheetDragContextValue {
  panHandlers: GestureResponderHandlers;
}

const BottomSheetDragContext = createContext<BottomSheetDragContextValue | null>(
  null,
);

/** Hub sheets skip status-bar padding — the modal already clears the top edge. */
const HubModalSheetContext = createContext(false);

export function useHubModalSheet(): boolean {
  return useContext(HubModalSheetContext);
}

/** Spread on a header or top chrome region inside a custom HubQuickAccessModal sheet. */
export function useBottomSheetDrag() {
  return useContext(BottomSheetDragContext);
}

interface HubQuickAccessModalProps {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  themeMode?: ThemeMode;
  presentationStyle?: "fullScreen" | "pageSheet" | "formSheet";
  /** Custom bottom-sheet height as a viewport fraction (0–1). Enables swipe-down dismiss. */
  sheetHeightFraction?: number;
}

function CustomBottomSheet({
  children,
  onClose,
  sheetHeightFraction,
  theme,
  visible,
}: {
  children: ReactNode;
  onClose: () => void;
  sheetHeightFraction: number;
  theme: ReturnType<typeof getTheme>;
  visible: boolean;
}) {
  const dragY = useRef(new Animated.Value(0)).current;
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        gesture.dy > 2 && Math.abs(gesture.dy) > Math.abs(gesture.dx * 0.8),
      onMoveShouldSetPanResponderCapture: (_, gesture) =>
        gesture.dy > 2 && Math.abs(gesture.dy) > Math.abs(gesture.dx * 0.8),
      onPanResponderMove: (_, gesture) => {
        if (gesture.dy > 0) {
          dragY.setValue(gesture.dy);
        }
      },
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dy > 48 || gesture.vy > 0.55) {
          dragY.setValue(0);
          onClose();
          return;
        }
        Animated.spring(dragY, {
          toValue: 0,
          useNativeDriver: true,
          bounciness: 0,
        }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(dragY, {
          toValue: 0,
          useNativeDriver: true,
          bounciness: 0,
        }).start();
      },
    }),
  ).current;

  useEffect(() => {
    if (!visible) {
      dragY.setValue(0);
    }
  }, [dragY, visible]);

  const clampedFraction = Math.min(Math.max(sheetHeightFraction, 0.5), 0.96);

  // Always render the Modal with visible={false} on dismiss. Returning null
  // while a nested child Modal is still open orphans a touch-blocking layer.
  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      {visible ? (
        <View style={styles.customOuter}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            onPress={onClose}
            style={styles.customBackdrop}
          />
          <Animated.View
            style={[
              styles.customSheet,
              {
                backgroundColor: theme.colors.background,
                borderColor: theme.colors.borderSoft,
                height: `${clampedFraction * 100}%`,
                transform: [{ translateY: dragY }],
              },
            ]}
          >
            <View {...panResponder.panHandlers} style={styles.customHandleArea}>
              <View style={[styles.handle, { backgroundColor: theme.colors.borderSoft }]} />
            </View>
            <SafeAreaView edges={["left", "right", "bottom"]} style={styles.customBody}>
              <HubModalSheetContext.Provider value>
                <BottomSheetDragContext.Provider value={{ panHandlers: panResponder.panHandlers }}>
                  {children}
                </BottomSheetDragContext.Provider>
              </HubModalSheetContext.Provider>
            </SafeAreaView>
          </Animated.View>
        </View>
      ) : null}
    </FitFoModal>
  );
}

/** Slide-up modal for hub quick-access destinations (Saved, Program, Progress, etc.). */
export function HubQuickAccessModal({
  visible,
  onClose,
  children,
  themeMode = "dark",
  presentationStyle,
  sheetHeightFraction,
}: HubQuickAccessModalProps) {
  const theme = getTheme(themeMode);
  const useCustomSheet = sheetHeightFraction != null;

  if (useCustomSheet) {
    return (
      <CustomBottomSheet
        onClose={onClose}
        sheetHeightFraction={sheetHeightFraction}
        theme={theme}
        visible={visible}
      >
        {children}
      </CustomBottomSheet>
    );
  }

  const useSheetPresentation =
    presentationStyle === undefined ? true : presentationStyle !== "fullScreen";
  const nativePresentation =
    presentationStyle ?? (Platform.OS === "ios" ? "pageSheet" : "fullScreen");

  if (Platform.OS === "android" && useSheetPresentation) {
    return (
      <FitFoModal
        animationType="slide"
        onRequestClose={onClose}
        transparent
        visible={visible}
      >
        <View style={styles.androidOuter}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            onPress={onClose}
            style={styles.androidBackdrop}
          />
          <SafeAreaView
            edges={["left", "right", "bottom"]}
            style={[
              styles.androidSheet,
              {
                backgroundColor: theme.colors.background,
                borderColor: theme.colors.borderSoft,
              },
            ]}
          >
            <View
              style={[styles.handle, { backgroundColor: theme.colors.borderSoft }]}
            />
            <View style={styles.body}>
              <HubModalSheetContext.Provider value>
                {children}
              </HubModalSheetContext.Provider>
            </View>
          </SafeAreaView>
        </View>
      </FitFoModal>
    );
  }

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle={useSheetPresentation ? nativePresentation : "fullScreen"}
      visible={visible}
    >
      <SafeAreaView
        edges={
          Platform.OS === "ios" && useSheetPresentation
            ? ["left", "right"]
            : ["top", "left", "right"]
        }
        style={[styles.container, { backgroundColor: theme.colors.background }]}
      >
        {useSheetPresentation && Platform.OS !== "ios" ? (
          <View
            style={[styles.handle, { backgroundColor: theme.colors.borderSoft }]}
          />
        ) : null}
        <View style={styles.body}>
          <HubModalSheetContext.Provider value={useSheetPresentation}>
            {children}
          </HubModalSheetContext.Provider>
        </View>
      </SafeAreaView>
    </FitFoModal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: "100%",
    alignSelf: "stretch",
    overflow: "hidden",
  },
  handle: {
    width: 44,
    height: 5,
    borderRadius: 999,
    alignSelf: "center",
  },
  body: {
    flex: 1,
    width: "100%",
    alignSelf: "stretch",
  },
  androidOuter: {
    flex: 1,
    justifyContent: "flex-end",
  },
  androidBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.52)",
  },
  androidSheet: {
    height: "92%",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  customOuter: {
    flex: 1,
    justifyContent: "flex-end",
  },
  customBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.52)",
  },
  customSheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  customHandleArea: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 36,
    paddingTop: 10,
    paddingBottom: 8,
  },
  customBody: {
    flex: 1,
    width: "100%",
  },
});
