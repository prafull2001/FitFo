import { Image } from "expo-image";
import { Image as RNImage, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { getExerciseImage } from "../../lib/workoutImages";
import { getTheme, type ThemeMode } from "../../theme";

export type ExerciseThumbSize = "compact" | "large";

const SIZE_CONFIG: Record<
  ExerciseThumbSize,
  { box: number; radius: number; iconSize: number }
> = {
  compact: { box: 52, radius: 14, iconSize: 22 },
  large: { box: 80, radius: 16, iconSize: 30 },
};

interface ExerciseThumbProps {
  exerciseName: string;
  /** Zero-based position in the workout exercise list. */
  index: number;
  posterUrl?: string;
  size?: ExerciseThumbSize;
  themeMode?: ThemeMode;
  accentColor?: string;
}

export function ExerciseThumb({
  exerciseName,
  index: _index,
  posterUrl,
  size = "compact",
  themeMode = "dark",
  accentColor,
}: ExerciseThumbProps) {
  const theme = getTheme(themeMode);
  const accent = accentColor ?? theme.colors.primary;
  const { box, radius, iconSize } = SIZE_CONFIG[size];

  const containerStyle = [
    styles.thumb,
    {
      width: box,
      height: box,
      borderRadius: radius,
      backgroundColor:
        theme.mode === "dark" ? theme.colors.surfaceMuted : "#F0F0F0",
    },
  ];

  // Prefer R2 poster from API
  if (posterUrl) {
    return (
      <View style={containerStyle}>
        <Image
          source={{ uri: posterUrl }}
          style={{ width: box, height: box, borderRadius: radius }}
          contentFit="cover"
        />
      </View>
    );
  }

  // Fall back to local static image
  const localImage = getExerciseImage(exerciseName);
  if (localImage) {
    return (
      <View style={containerStyle}>
        <RNImage
          source={localImage}
          style={{ width: box, height: box }}
          resizeMode="cover"
        />
      </View>
    );
  }

  // Placeholder icon
  return (
    <View
      style={[
        styles.placeholder,
        {
          width: box,
          height: box,
          borderRadius: radius,
          borderColor:
            theme.mode === "dark"
              ? "rgba(255, 111, 34, 0.28)"
              : "rgba(71, 88, 240, 0.22)",
          backgroundColor:
            theme.mode === "dark"
              ? "rgba(255, 111, 34, 0.1)"
              : "rgba(71, 88, 240, 0.08)",
        },
      ]}
    >
      <Ionicons color={accent} name="barbell-outline" size={iconSize} />
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: {
    overflow: "hidden",
    flexShrink: 0,
  },
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    borderWidth: 1,
  },
});
