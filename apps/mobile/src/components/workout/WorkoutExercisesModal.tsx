import { useEffect, useRef } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { ActiveExercisePreview } from "../../types";
import { WorkoutExerciseLogList } from "./WorkoutExerciseLogList";

interface WorkoutExercisesModalProps {
  visible: boolean;
  onClose: () => void;
  workoutTitle: string;
  exercises: ActiveExercisePreview[];
  themeMode?: ThemeMode;
}

export function WorkoutExercisesModal({
  visible,
  onClose,
  workoutTitle,
  exercises,
  themeMode = "dark",
}: WorkoutExercisesModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const sheetHeight = Math.round(windowHeight * 0.92);

  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const sheetTranslateY = useRef(new Animated.Value(sheetHeight)).current;
  const headerScale = useRef(new Animated.Value(0.92)).current;
  const dragY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      backdropOpacity.setValue(0);
      sheetTranslateY.setValue(sheetHeight);
      headerScale.setValue(0.92);
      dragY.setValue(0);
      return;
    }

    dragY.setValue(0);
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: 280,
        useNativeDriver: true,
      }),
      Animated.spring(sheetTranslateY, {
        toValue: 0,
        damping: 20,
        stiffness: 210,
        mass: 0.9,
        useNativeDriver: true,
      }),
      Animated.spring(headerScale, {
        toValue: 1,
        delay: 120,
        damping: 12,
        stiffness: 180,
        useNativeDriver: true,
      }),
    ]).start();
  }, [backdropOpacity, dragY, headerScale, sheetHeight, sheetTranslateY, visible]);

  const closeWithAnimation = () => {
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(sheetTranslateY, {
        toValue: sheetHeight,
        duration: 260,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) {
        onClose();
      }
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        gesture.dy > 3 && Math.abs(gesture.dy) > Math.abs(gesture.dx * 0.75),
      onPanResponderMove: (_, gesture) => {
        if (gesture.dy > 0) {
          dragY.setValue(gesture.dy);
        }
      },
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dy > 72 || gesture.vy > 0.65) {
          dragY.setValue(0);
          closeWithAnimation();
          return;
        }
        Animated.spring(dragY, {
          toValue: 0,
          useNativeDriver: true,
          damping: 18,
          stiffness: 220,
        }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(dragY, {
          toValue: 0,
          useNativeDriver: true,
          damping: 18,
          stiffness: 220,
        }).start();
      },
    }),
  ).current;

  const setCount = exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0);

  return (
    <FitFoModal animationType="none" onRequestClose={closeWithAnimation} transparent visible={visible}>
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]}>
          <Pressable
            accessibilityLabel="Close exercises"
            accessibilityRole="button"
            onPress={closeWithAnimation}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheet,
            {
              height: sheetHeight,
              paddingBottom: Math.max(insets.bottom, 12),
              transform: [{ translateY: Animated.add(sheetTranslateY, dragY) }],
            },
          ]}
        >
          <View {...panResponder.panHandlers} style={styles.dragZone}>
            <View style={styles.handle} />
            <Animated.View style={[styles.header, { transform: [{ scale: headerScale }] }]}>
              <View style={styles.headerCopy}>
                <Text style={styles.eyebrow}>Exercises</Text>
                <Text numberOfLines={1} style={styles.title}>
                  {workoutTitle}
                </Text>
                <Text style={styles.meta}>
                  {exercises.length} movement{exercises.length === 1 ? "" : "s"} · {setCount} set
                  {setCount === 1 ? "" : "s"}
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Close exercises"
                hitSlop={10}
                onPress={closeWithAnimation}
                style={({ pressed }) => [styles.closeButton, pressed ? styles.closePressed : null]}
              >
                <Ionicons color={theme.colors.textMuted} name="close" size={22} />
              </Pressable>
            </Animated.View>
          </View>

          <ScrollView
            bounces
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
          >
            <WorkoutExerciseLogList
              animateEntries={visible}
              exercises={exercises}
              themeMode={themeMode}
            />
          </ScrollView>
        </Animated.View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: "flex-end",
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0,0,0,0.62)",
    },
    sheet: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: theme.colors.background,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
    },
    dragZone: {
      paddingTop: 10,
      paddingHorizontal: 16,
      paddingBottom: 8,
      gap: 12,
    },
    handle: {
      alignSelf: "center",
      width: 42,
      height: 5,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    headerCopy: {
      flex: 1,
      gap: 2,
    },
    eyebrow: {
      fontFamily: F.semiBold,
      fontSize: 11,
      letterSpacing: 0.5,
      color: theme.colors.primary,
      textTransform: "uppercase",
    },
    title: {
      fontFamily: F.bold,
      fontSize: 24,
      lineHeight: 28,
      color: theme.colors.textPrimary,
      letterSpacing: -0.5,
    },
    meta: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textMuted,
      marginTop: 2,
      marginBottom: 6,
    },
    closeButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    closePressed: {
      opacity: 0.8,
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 24,
    },
  });
