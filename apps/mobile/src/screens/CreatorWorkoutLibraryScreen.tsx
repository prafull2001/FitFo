import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { WorkoutCard, getBrandAccent } from "../components/WorkoutCard";
import {
  createCreatorWorkoutPreview,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { SavedRoutinePreview } from "../types";

interface CreatorWorkoutLibraryScreenProps {
  creator: CreatorWorkoutCatalog;
  onBack: () => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  themeMode?: ThemeMode;
}

export function CreatorWorkoutLibraryScreen({
  creator,
  onBack,
  onOpenWorkout,
  onStartSession,
  themeMode = "dark",
}: CreatorWorkoutLibraryScreenProps) {
  const theme = getTheme(themeMode);
  const accent = getBrandAccent(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const styles = createStyles(theme);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: tabBarScrollPad },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerRow}>
        <Pressable
          onPress={onBack}
          style={({ pressed }) => [
            styles.iconRoundButton,
            pressed ? styles.pressed : null,
          ]}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons color={theme.colors.textPrimary} name="arrow-back" size={20} />
        </Pressable>
      </View>

      <View style={styles.hero}>
        <Image source={creator.avatar} style={styles.heroAvatar} />
        <View style={styles.heroTextBlock}>
          <Text style={[styles.eyebrow, { color: accent }]}>CREATOR</Text>
          <Text style={styles.title}>{creator.name}</Text>
          <Text style={styles.subtitle}>
            {creator.handle}
            {" • "}
            {creator.specialty}
          </Text>
        </View>
      </View>

      <Text style={styles.sectionLabel}>Workouts</Text>

      <View style={styles.workoutList}>
        {creator.workouts.map((workout) => {
          const routine = createCreatorWorkoutPreview(creator, workout);
          return (
            <View key={workout.id} style={styles.workoutCardWrap}>
              <WorkoutCard
                accent="saved"
                onOpen={() => onOpenWorkout(routine)}
                onStart={() => onStartSession(routine)}
                routine={routine}
                theme={theme}
              />
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 20,
      paddingTop: 20,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 20,
    },
    iconRoundButton: {
      width: 40,
      height: 40,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
    },
    hero: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      marginBottom: 28,
      paddingHorizontal: 2,
    },
    heroAvatar: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor: theme.colors.surfaceMuted,
    },
    heroTextBlock: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    eyebrow: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 32,
      lineHeight: 34,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.2,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
      marginBottom: 12,
      paddingHorizontal: 2,
    },
    workoutList: {
      gap: 12,
    },
    workoutCardWrap: {
      width: "100%",
    },
    pressed: {
      opacity: 0.82,
    },
  });
}
