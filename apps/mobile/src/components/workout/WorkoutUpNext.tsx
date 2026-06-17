import React from "react";
import {
  View,
  StyleSheet,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import type { ActiveExercisePreview } from "../../types";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";

const C = darkColors;

interface WorkoutUpNextProps {
  exercises: ActiveExercisePreview[];
  currentExerciseIndex: number;
}

export default function WorkoutUpNext({
  exercises,
  currentExerciseIndex,
}: WorkoutUpNextProps) {
  const upcoming = exercises.slice(currentExerciseIndex + 1);
  if (upcoming.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.heading}>Up next</Text>
      <View style={styles.list}>
        {upcoming.map((exercise, offset) => {
          const index = currentExerciseIndex + 1 + offset;
          const setCount = exercise.sets.length;
          return (
            <View key={exercise.id} style={styles.row}>
              <View style={styles.indexCircle}>
                <Text style={styles.indexText}>{index + 1}</Text>
              </View>
              <View style={styles.copy}>
                <Text style={styles.name} numberOfLines={1}>
                  {exercise.name}
                </Text>
                <Text style={styles.sets}>
                  {setCount} {setCount === 1 ? "set" : "sets"}
                </Text>
              </View>
              <Ionicons color={C.textMuted} name="chevron-down" size={16} />
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 12,
    paddingTop: 20,
    paddingBottom: 12,
    gap: 8,
  },
  heading: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.textMuted,
    textTransform: "uppercase",
    paddingHorizontal: 2,
  },
  list: {
    gap: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: C.surfaceStrong,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  indexCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  indexText: {
    fontFamily: F.bold,
    fontSize: 12,
    color: C.textSecondary,
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  name: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.textPrimary,
  },
  sets: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
  },
});
