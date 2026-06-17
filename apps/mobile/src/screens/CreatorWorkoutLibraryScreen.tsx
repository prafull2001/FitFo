import {
  useMemo,
  useState } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { WorkoutCard } from "../components/WorkoutCard";
import {
  createCreatorWorkoutPreview,
  getCreatorSocialLinks,
  getCreatorStats,
  openCreatorProfileUrl,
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

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace("#", "");
  const normalized =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map((char) => char + char)
          .join("")
      : cleaned;
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function CreatorWorkoutLibraryScreen({
  creator,
  onBack,
  onOpenWorkout,
  onStartSession,
  themeMode = "dark",
}: CreatorWorkoutLibraryScreenProps) {
  const theme = getTheme(themeMode);
  // Per-creator hue is used only for ambient identity (hero glow + badge);
  // interactive controls follow the design-system brand color.
  const accent = creator.accent ?? theme.colors.primary;
  const brand = theme.colors.primary;
  const tabBarScrollPad = useTabBarScrollPadding();
  const { width: screenWidth } = useWindowDimensions();
  const heroHeight = Math.min(Math.round(screenWidth * 1.02), 460);
  const styles = createStyles(theme);
  const [isFollowing, setIsFollowing] = useState(false);

  const stats = useMemo(() => getCreatorStats(creator), [creator]);
  const social = useMemo(() => getCreatorSocialLinks(creator), [creator]);
  const routines = useMemo(
    () =>
      creator.workouts.map((workout) =>
        createCreatorWorkoutPreview(creator, workout),
      ),
    [creator],
  );

  const workoutCountLabel = `${stats.workoutCount} ${
    stats.workoutCount === 1 ? "workout" : "workouts"
  }`;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: tabBarScrollPad }}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.hero, { height: heroHeight }]}>
        <Image
          source={creator.avatar}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
        <LinearGradient
          colors={[hexToRgba(accent, 0.0), hexToRgba(accent, 0.32)]}
          pointerEvents="none"
          style={styles.heroAccentGlow}
        />
        <LinearGradient
          colors={["rgba(0,0,0,0.42)", "rgba(0,0,0,0)"]}
          pointerEvents="none"
          style={styles.heroTopScrim}
        />
        <LinearGradient
          colors={[
            "rgba(0,0,0,0)",
            "rgba(0,0,0,0.45)",
            "rgba(0,0,0,0.85)",
          ]}
          pointerEvents="none"
          style={styles.heroBottomScrim}
        />

        <Pressable
          onPress={onBack}
          style={({ pressed }) => [
            styles.backButton,
            pressed ? styles.pressed : null,
          ]}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons color="#FFFFFF" name="arrow-back" size={20} />
        </Pressable>

        <View style={styles.heroContent}>
          <View style={styles.verifiedRow}>
            <View style={[styles.verifiedBadge, { backgroundColor: accent }]}>
              <Ionicons color="#FFFFFF" name="checkmark" size={11} />
            </View>
            <Text style={styles.verifiedLabel}>
              {creator.specialty} coach
            </Text>
          </View>
          <Text numberOfLines={1} style={styles.heroName}>
            {creator.name}
          </Text>
          {creator.tagline ? (
            <Text numberOfLines={2} style={styles.heroTagline}>
              {creator.tagline}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.body}>
        <Text style={styles.metaLine}>
          {creator.handle}
          {"  ·  "}
          {workoutCountLabel}
        </Text>

        <View style={styles.actionRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              isFollowing ? `Following ${creator.name}` : `Follow ${creator.name}`
            }
            onPress={() => setIsFollowing((prev) => !prev)}
            style={({ pressed }) => [
              styles.followButton,
              isFollowing
                ? styles.followingButton
                : { backgroundColor: brand, borderColor: brand },
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons
              color={isFollowing ? theme.colors.textPrimary : "#FFFFFF"}
              name={isFollowing ? "checkmark" : "add"}
              size={16}
            />
            <Text
              style={[
                styles.followText,
                isFollowing ? styles.followingText : null,
              ]}
            >
              {isFollowing ? "Following" : "Follow"}
            </Text>
          </Pressable>

          {social.tiktok ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${creator.name} on TikTok`}
              onPress={() => void openCreatorProfileUrl(social.tiktok as string)}
              style={({ pressed }) => [
                styles.socialButton,
                pressed ? styles.pressed : null,
              ]}
            >
              <Ionicons
                color={theme.colors.textPrimary}
                name="logo-tiktok"
                size={18}
              />
            </Pressable>
          ) : null}

          {social.instagram ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${creator.name} on Instagram`}
              onPress={() =>
                void openCreatorProfileUrl(social.instagram as string)
              }
              style={({ pressed }) => [
                styles.socialButton,
                pressed ? styles.pressed : null,
              ]}
            >
              <Ionicons
                color={theme.colors.textPrimary}
                name="logo-instagram"
                size={18}
              />
            </Pressable>
          ) : null}

        </View>

        {creator.bio ? (
          <View style={styles.aboutBlock}>
            <Text style={styles.sectionLabel}>About</Text>
            <Text style={styles.aboutText}>{creator.bio}</Text>
          </View>
        ) : null}

        {stats.muscleGroups.length > 0 ? (
          <View style={styles.chipRow}>
            {stats.muscleGroups.map((group) => (
              <View key={group} style={styles.chip}>
                <Text style={styles.chipText}>{group}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <Text style={[styles.sectionLabel, styles.workoutsLabel]}>
          Train like {creator.name}
        </Text>

        <View style={styles.workoutList}>
          {creator.workouts.map((workout, index) => {
            const routine = routines[index];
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
    hero: {
      width: "100%",
      justifyContent: "flex-end",
      backgroundColor: theme.colors.surfaceMuted,
      borderBottomLeftRadius: 28,
      borderBottomRightRadius: 28,
      overflow: "hidden",
    },
    heroAccentGlow: {
      ...StyleSheet.absoluteFillObject,
    },
    heroTopScrim: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 120,
    },
    heroBottomScrim: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      height: "62%",
    },
    backButton: {
      position: "absolute",
      top: 12,
      left: 16,
      width: 40,
      height: 40,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0,0,0,0.32)",
    },
    heroContent: {
      paddingHorizontal: 20,
      paddingBottom: 22,
      gap: 8,
    },
    verifiedRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
    },
    verifiedBadge: {
      width: 18,
      height: 18,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
    },
    verifiedLabel: {
      color: "#FFFFFF",
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.6,
      textTransform: "capitalize",
    },
    heroName: {
      color: "#FFFFFF",
      fontSize: 46,
      lineHeight: 48,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -1.6,
    },
    heroTagline: {
      color: "rgba(255,255,255,0.86)",
      fontSize: 15,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    body: {
      paddingHorizontal: 20,
      paddingTop: 18,
    },
    metaLine: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    actionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 18,
    },
    followButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingHorizontal: 22,
      height: 44,
      borderRadius: 999,
      borderWidth: 1.5,
    },
    followingButton: {
      backgroundColor: "transparent",
      borderColor: theme.colors.borderSoft,
    },
    followText: {
      color: "#FFFFFF",
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    followingText: {
      color: theme.colors.textPrimary,
    },
    socialButton: {
      width: 44,
      height: 44,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    aboutBlock: {
      marginTop: 26,
      gap: 8,
    },
    aboutText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 16,
    },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    chipText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    workoutsLabel: {
      marginTop: 30,
      marginBottom: 12,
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
