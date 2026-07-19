import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Pressable,
  StyleSheet,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import DraggableFlatList, {
  type RenderItemParams,
} from "react-native-draggable-flatlist";
import type { FlatList } from "react-native-gesture-handler";
import type { ActiveExercisePreview } from "../../types";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { getSupersetId } from "../../lib/supersetUtils";
import { RemoveExerciseConfirmModal } from "./RemoveExerciseConfirmModal";

const C = darkColors;
const TEXT_DIM = "#5b524b";
const TRASH_RED = "#EF4444";
const DOUBLE_TAP_MS = 280;

interface WorkoutExerciseStripProps {
  exercises: ActiveExercisePreview[];
  currentExerciseIndex: number;
  currentSetIndex: number;
  onReorder: (exercises: ActiveExercisePreview[]) => void;
  onSelectExercise?: (exerciseIndex: number) => void;
  /** Double-tap a chip to swap this movement for another. */
  onChangeExercise?: (exerciseIndex: number) => void;
  onRemoveExercise?: (exerciseIndex: number) => void;
  /** Opens the exercise picker (or upgrade prompt when at the free tier cap). */
  onAddExercise?: () => void;
}

export default function WorkoutExerciseStrip({
  exercises,
  currentExerciseIndex,
  currentSetIndex,
  onReorder,
  onSelectExercise,
  onChangeExercise,
  onRemoveExercise,
  onAddExercise,
}: WorkoutExerciseStripProps) {
  const listRef = useRef<FlatList<ActiveExercisePreview> | null>(null);
  const chipWidths = useRef<number[]>([]);
  const lastTapRef = useRef<{ index: number; time: number } | null>(null);
  const [removeConfirmIndex, setRemoveConfirmIndex] = useState<number | null>(null);

  const scrollToCurrent = () => {
    const offsets = chipWidths.current;
    if (!offsets.length) return;
    let offset = 0;
    for (let i = 0; i < currentExerciseIndex; i++) {
      offset += offsets[i] ?? 86;
    }
    listRef.current?.scrollToOffset({
      offset: Math.max(0, offset - 80),
      animated: true,
    });
  };

  useEffect(() => {
    const t = setTimeout(scrollToCurrent, 100);
    return () => clearTimeout(t);
  }, [currentExerciseIndex]);

  const handleChipPress = useCallback(
    (idx: number, isCurrent: boolean) => {
      const now = Date.now();
      const last = lastTapRef.current;

      if (
        onChangeExercise &&
        last &&
        last.index === idx &&
        now - last.time < DOUBLE_TAP_MS
      ) {
        lastTapRef.current = null;
        onChangeExercise(idx);
        return;
      }

      lastTapRef.current = { index: idx, time: now };

      if (onSelectExercise && !isCurrent) {
        onSelectExercise(idx);
      }
    },
    [onChangeExercise, onSelectExercise],
  );

  const handleRemovePress = useCallback(
    (idx: number) => {
      if (!onRemoveExercise) {
        return;
      }
      setRemoveConfirmIndex(idx);
    },
    [onRemoveExercise],
  );

  const handleConfirmRemove = useCallback(() => {
    if (removeConfirmIndex == null || !onRemoveExercise) {
      setRemoveConfirmIndex(null);
      return;
    }
    const idx = removeConfirmIndex;
    setRemoveConfirmIndex(null);
    onRemoveExercise(idx);
  }, [onRemoveExercise, removeConfirmIndex]);

  const renderItem = useCallback(
    ({
      item: ex,
      drag,
      getIndex,
      isActive,
    }: RenderItemParams<ActiveExercisePreview>) => {
      const idx = getIndex() ?? exercises.findIndex((item) => item.id === ex.id);
      const isCurrent = idx === currentExerciseIndex;
      const canSelect = Boolean(onSelectExercise) && !isActive;
      const done = ex.sets.filter((s) => s.completed).length;
      const total = ex.sets.length;
      const allDone = done === total;
      const inSuperset = getSupersetId(ex) != null;

      return (
        <View
          style={styles.chipWrap}
          onLayout={(e) => {
            chipWidths.current[idx] = e.nativeEvent.layout.width + 6;
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Go to ${ex.name}`}
            accessibilityHint={
              onChangeExercise
                ? "Tap to jump to this exercise. Double tap to replace it. Hold to reorder."
                : "Tap to jump to this exercise. Hold to reorder."
            }
            accessibilityState={{ selected: isCurrent }}
            delayLongPress={180}
            onLongPress={drag}
            onPress={() => handleChipPress(idx, isCurrent)}
            style={({ pressed }) => [
              styles.chip,
              isCurrent && styles.chipCurrent,
              canSelect && !isCurrent && styles.chipSelectable,
              pressed && canSelect && !isCurrent ? styles.chipPressed : null,
              isActive && styles.chipDragging,
            ]}
          >
            <View style={styles.chipTopRow}>
              <Text style={styles.chipIndex}>{String(idx + 1).padStart(2, "0")}</Text>
              {inSuperset ? <Text style={styles.chipSuperset}>SS</Text> : null}
              {allDone ? <Text style={styles.checkmark}>✓</Text> : null}
            </View>
            <Text style={styles.chipName} numberOfLines={1}>
              {ex.name}
            </Text>
            <View style={styles.chipDots}>
              {ex.sets.map((s, si) => {
                let bg: string = C.borderSoft;
                if (s.completed) bg = C.success;
                else if (s.skipped) bg = TEXT_DIM;
                else if (isCurrent && si === currentSetIndex) bg = C.primary;
                return (
                  <View
                    key={s.id}
                    style={[styles.dot, { backgroundColor: bg }]}
                  />
                );
              })}
            </View>
          </Pressable>
          {onRemoveExercise ? (
            <Pressable
              accessibilityLabel={`Remove ${ex.name}`}
              accessibilityHint="Opens a confirmation before removing"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => handleRemovePress(idx)}
              style={({ pressed }) => [
                styles.chipRemoveBtn,
                pressed ? styles.chipRemoveBtnPressed : null,
              ]}
            >
              <Ionicons color={TRASH_RED} name="trash-outline" size={11} />
            </Pressable>
          ) : null}
        </View>
      );
    },
    [
      currentExerciseIndex,
      currentSetIndex,
      exercises,
      handleChipPress,
      handleRemovePress,
      onChangeExercise,
      onRemoveExercise,
      onSelectExercise,
    ],
  );

  const renderFooter = useCallback(() => {
    if (!onAddExercise) {
      return null;
    }
    return (
      <Pressable
        onPress={onAddExercise}
        accessibilityRole="button"
        accessibilityLabel="Add exercise"
        hitSlop={8}
        style={({ pressed }) => [
          styles.addChip,
          pressed ? styles.addChipPressed : null,
        ]}
      >
        <Text style={styles.addChipPlus}>+</Text>
        <Text style={styles.addChipLabel}>Add</Text>
      </Pressable>
    );
  }, [onAddExercise]);

  const removeExerciseName =
    removeConfirmIndex != null
      ? exercises[removeConfirmIndex]?.name?.trim() || null
      : null;

  return (
    <View style={styles.stripRow}>
      <View style={styles.stripListWrap}>
        <DraggableFlatList
          ref={listRef}
          horizontal
          data={exercises}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          activationDistance={12}
          showsHorizontalScrollIndicator={false}
          style={styles.stripList}
          contentContainerStyle={styles.strip}
          onDragEnd={({ data, from, to }) => {
            if (from !== to) {
              onReorder(data);
            }
          }}
        />
      </View>
      {onAddExercise ? renderFooter() : null}
      <RemoveExerciseConfirmModal
        exerciseName={removeExerciseName}
        onCancel={() => setRemoveConfirmIndex(null)}
        onConfirm={handleConfirmRemove}
        visible={removeConfirmIndex != null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stripRow: {
    flexDirection: "row",
    alignItems: "stretch",
    paddingRight: 14,
    gap: 6,
    width: "100%",
  },
  stripListWrap: {
    flex: 1,
    minWidth: 0,
  },
  stripList: {
    flexGrow: 1,
  },
  strip: {
    paddingLeft: 14,
    paddingTop: 4,
    paddingBottom: 10,
    gap: 6,
    flexDirection: "row",
  },
  chipWrap: {
    position: "relative",
    paddingTop: 4,
    paddingRight: 4,
  },
  chip: {
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 7,
    borderRadius: 12,
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: C.borderSoft,
    minWidth: 72,
    gap: 4,
  },
  chipCurrent: {
    backgroundColor: C.surfaceStrong,
    borderColor: C.primary,
  },
  chipSelectable: {
    backgroundColor: C.surfaceMuted,
  },
  chipPressed: {
    opacity: 0.88,
    borderColor: C.textMuted,
  },
  chipDragging: {
    backgroundColor: C.surfaceStrong,
    opacity: 0.92,
    transform: [{ scale: 1.03 }],
  },
  chipRemoveBtn: {
    position: "absolute",
    top: 0,
    right: 0,
    width: 20,
    height: 20,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.surfaceStrong,
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.45)",
  },
  chipRemoveBtnPressed: {
    opacity: 0.75,
  },
  chipTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  chipIndex: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1,
    color: C.textMuted,
  },
  chipSuperset: {
    fontFamily: F.bold,
    fontSize: 8,
    letterSpacing: 0.6,
    color: C.primary,
  },
  checkmark: {
    fontSize: 10,
    color: C.success,
  },
  chipName: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: -0.1,
    color: C.textPrimary,
    maxWidth: 110,
  },
  chipDots: {
    flexDirection: "row",
    gap: 3,
  },
  dot: {
    width: 12,
    height: 3,
    borderRadius: 999,
  },
  addChip: {
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 7,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: C.borderSoft,
    minWidth: 52,
    flexShrink: 0,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  addChipPressed: {
    backgroundColor: C.surfaceMuted,
  },
  addChipPlus: {
    fontFamily: F.bold,
    fontSize: 16,
    lineHeight: 18,
    color: C.textMuted,
  },
  addChipLabel: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 0.4,
    color: C.textMuted,
  },
});
