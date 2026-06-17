import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { getBrandAccent } from "../components/WorkoutCard";
import {
  CREATOR_WORKOUT_CATALOG,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";

interface CreatorWorkoutsScreenProps {
  onBack: () => void;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  themeMode?: ThemeMode;
}

export function CreatorWorkoutsScreen({
  onBack,
  onOpenCreator,
  themeMode = "dark",
}: CreatorWorkoutsScreenProps) {
  const theme = getTheme(themeMode);
  const accent = getBrandAccent(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const styles = createStyles(theme, accent);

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

      <View style={styles.titleBlock}>
        <Text style={[styles.eyebrow, { color: accent }]}>WORKOUTS</Text>
        <Text style={styles.title}>Creator Workouts</Text>
        <Text style={styles.subtitle}>
          Train with programs from the coaches behind Fitfo.
        </Text>
      </View>

      <View style={styles.list}>
        {CREATOR_WORKOUT_CATALOG.map((creator, index) => (
          <View key={creator.id}>
            {index > 0 ? <View style={styles.divider} /> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${creator.name}'s workouts`}
              onPress={() => onOpenCreator(creator)}
              style={({ pressed }) => [
                styles.creatorRow,
                pressed ? styles.pressed : null,
              ]}
            >
              <Image source={creator.avatar} style={styles.avatar} />
              <View style={styles.creatorTextBlock}>
                <Text numberOfLines={1} style={styles.creatorName}>
                  {creator.name}
                </Text>
                <Text numberOfLines={1} style={styles.creatorMeta}>
                  {creator.specialty}
                  {" • "}
                  {creator.workouts.length}{" "}
                  {creator.workouts.length === 1 ? "workout" : "workouts"}
                </Text>
              </View>
              <Ionicons
                color={theme.colors.textMuted}
                name="chevron-forward"
                size={18}
              />
            </Pressable>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function createStyles(
  theme: ReturnType<typeof getTheme>,
  accent: string,
) {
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
    titleBlock: {
      gap: 6,
      paddingHorizontal: 2,
      marginBottom: 24,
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
    list: {
      borderRadius: 20,
      overflow: "hidden",
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    creatorRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: theme.colors.surfaceMuted,
    },
    creatorTextBlock: {
      flex: 1,
      minWidth: 0,
    },
    creatorName: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    creatorMeta: {
      marginTop: 3,
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
      marginLeft: 82,
    },
    pressed: {
      opacity: 0.82,
    },
  });
}
