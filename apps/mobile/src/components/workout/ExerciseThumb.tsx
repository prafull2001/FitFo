import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { useExerciseFormGuide } from "../../hooks/useExerciseFormGuide";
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
  exerciseId?: string;
  /** Zero-based position in the workout exercise list. */
  index: number;
  posterUrl?: string;
  size?: ExerciseThumbSize;
  themeMode?: ThemeMode;
  accentColor?: string;
}

export function ExerciseThumb({
  exerciseName,
  exerciseId,
  index: _index,
  posterUrl,
  size = "compact",
  themeMode = "dark",
  accentColor,
}: ExerciseThumbProps) {
  const theme = getTheme(themeMode);
  const accent = accentColor ?? theme.colors.primary;
  const { box, radius, iconSize } = SIZE_CONFIG[size];
  const { data, isLoading } = useExerciseFormGuide(
    exerciseName,
    exerciseId,
    !posterUrl,
  );
  const mediaIsExact =
    !data?.media_match_quality ||
    data.media_match_quality === "exact" ||
    data.media_match_quality === "equipment_variant";
  // Never show a mismatched exercise poster — empty placeholder instead.
  const resolvedPosterUrl =
    posterUrl ?? (mediaIsExact ? data?.poster_url ?? undefined : undefined);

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

  // Prefer the API poster; it comes from the same resolved exercise as the form guide video.
  if (resolvedPosterUrl) {
    return (
      <View style={containerStyle}>
        <Image
          source={{ uri: resolvedPosterUrl }}
          style={{ width: box, height: box, borderRadius: radius }}
          contentFit="cover"
        />
      </View>
    );
  }

  if (isLoading) {
    return (
      <ExercisePlaceholder
        accent={accent}
        box={box}
        iconSize={iconSize}
        radius={radius}
        themeMode={theme.mode}
      />
    );
  }

  // Placeholder icon when we don't have an exact demo for this exercise.
  return (
    <ExercisePlaceholder
      accent={accent}
      box={box}
      iconSize={iconSize}
      radius={radius}
      themeMode={theme.mode}
    />
  );
}

function ExercisePlaceholder({
  accent,
  box,
  iconSize,
  radius,
  themeMode,
}: {
  accent: string;
  box: number;
  iconSize: number;
  radius: number;
  themeMode: ThemeMode;
}) {
  return (
    <View
      style={[
        styles.placeholder,
        {
          width: box,
          height: box,
          borderRadius: radius,
          borderColor:
            themeMode === "dark"
              ? "rgba(255, 111, 34, 0.28)"
              : "rgba(71, 88, 240, 0.22)",
          backgroundColor:
            themeMode === "dark"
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
