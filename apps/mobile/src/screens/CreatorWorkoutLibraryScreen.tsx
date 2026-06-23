import { useCallback, useMemo } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { splitMottoPromise } from "@fitfo/coach-profile";
import { WorkoutCard } from "../components/WorkoutCard";
import { CreatorAvatar } from "../components/CreatorAvatar";
import {
  CreatorProfileConversionSections,
  useCreatorConversionProfile,
} from "../components/creator/CreatorProfileConversionSections";
import {
  buildCreatorConversionProfile,
  resolveProgramWorkoutId,
} from "../lib/creatorProfileConversion";
import {
  coachCheckoutUrl,
  coachSpecialtyLabel,
  coachWorkoutsMeta,
  createCreatorWorkoutPreview,
  formatCreatorHandle,
  getCreatorSocialLinks,
  getCreatorStats,
  openCreatorProfileUrl,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";
import { useFollowedCreators } from "../hooks/useFollowedCreators";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { SavedRoutinePreview } from "../types";

interface CreatorWorkoutLibraryScreenProps {
  creator: CreatorWorkoutCatalog;
  onBack: () => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  themeMode?: ThemeMode;
  userId?: string | null;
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
  userId = null,
}: CreatorWorkoutLibraryScreenProps) {
  const theme = getTheme(themeMode);
  const accent = creator.accent ?? theme.colors.primary;
  const tabBarScrollPad = useTabBarScrollPadding();
  const { width: screenWidth } = useWindowDimensions();
  const heroHeight = Math.min(Math.round(screenWidth * 1.02), 460);
  const styles = createStyles(theme);
  const { isFollowing, toggleFollowing } = useFollowedCreators(userId);
  const following = isFollowing(creator);

  const conversion = useCreatorConversionProfile(creator);
  const stats = useMemo(() => getCreatorStats(creator), [creator]);
  const social = useMemo(() => getCreatorSocialLinks(creator), [creator]);
  const routines = useMemo(
    () =>
      creator.workouts.map((workout) =>
        createCreatorWorkoutPreview(creator, workout),
      ),
    [creator],
  );

  const workoutCountLabel = coachWorkoutsMeta(stats.workoutCount);
  const specialtyLabel = coachSpecialtyLabel(creator.specialty);

  // Selling happens on the web. Tapping a "Start program" / coaching CTA hands
  // off to the coach's full-page Stripe checkout at fitfo.app/<handle>/checkout.
  const goToCheckout = useCallback(() => {
    const url = coachCheckoutUrl(creator.handle);
    if (url) {
      void openCreatorProfileUrl(url);
    }
  }, [creator.handle]);

  // A startable workout means a real bundled program; otherwise this is a
  // coaching coach and we send them to the web checkout.
  const startWorkoutById = useCallback(
    (workoutId: string | null) => {
      if (!workoutId) {
        goToCheckout();
        return;
      }
      const index = creator.workouts.findIndex((workout) => workout.id === workoutId);
      if (index >= 0) {
        onStartSession(routines[index]);
      } else {
        goToCheckout();
      }
    },
    [creator.workouts, goToCheckout, onStartSession, routines],
  );

  const handlePrimaryStart = useCallback(() => {
    const recommended =
      conversion.programOffers.find((offer) => offer.recommended) ??
      conversion.programOffers[0] ??
      null;
    const workoutId = recommended
      ? resolveProgramWorkoutId(recommended, creator)
      : creator.workouts[0]?.id ?? null;
    startWorkoutById(workoutId);
  }, [conversion.programOffers, creator, startWorkoutById]);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: tabBarScrollPad }}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.hero, { height: heroHeight }]}>
        <CreatorAvatar
          creator={creator}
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
            <Text style={styles.verifiedLabel}>{specialtyLabel} coach</Text>
          </View>
          <Text numberOfLines={1} style={styles.heroName}>
            {creator.name}
          </Text>
          {(() => {
            const motto = splitMottoPromise(conversion.heroPromise);
            if (motto) {
              return (
                <Text numberOfLines={3} style={styles.heroMotto}>
                  {motto.prefix}
                  <Text style={{ color: accent }}>{motto.word}</Text>
                  {motto.suffix}
                </Text>
              );
            }
            return (
              <Text numberOfLines={3} style={styles.heroTagline}>
                {conversion.heroPromise}
              </Text>
            );
          })()}
        </View>
      </View>

      <View style={styles.body}>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={styles.metaLine}>
          {formatCreatorHandle(creator.handle)}
          {"  ·  "}
          {conversion.metaSuffix}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={conversion.primaryCta}
          onPress={handlePrimaryStart}
          style={({ pressed }) => [
            styles.primaryCta,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons color="#FFFFFF" name="play" size={18} />
          <Text style={styles.primaryCtaText}>{conversion.primaryCta}</Text>
        </Pressable>

        <View style={styles.actionRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              following ? `Following ${creator.name}` : `Follow ${creator.name}`
            }
            onPress={() => void toggleFollowing(creator)}
            style={({ pressed }) => [
              styles.followButton,
              following ? styles.followingButton : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons
              color={theme.colors.textPrimary}
              name={following ? "checkmark" : "add"}
              size={16}
            />
            <Text
              style={[
                styles.followText,
                following ? styles.followingText : null,
              ]}
            >
              {following ? "Following" : "Follow"}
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

        <View style={styles.aboutBlock}>
          <Text style={styles.sectionLabel}>About</Text>
          <Text style={styles.aboutText}>{conversion.aboutText}</Text>
        </View>

        <CreatorProfileConversionSections
          creator={creator}
          conversion={conversion}
          themeMode={themeMode}
          onStartProgram={startWorkoutById}
        />

        {creator.workouts.length > 0 ? (
          <>
            <Text style={[styles.sectionLabel, styles.workoutsLabel]}>
              Sample workouts
            </Text>
            <Text style={styles.sampleHint}>
              Try a session from {creator.name.split(" ")[0]} before you commit.
              {stats.workoutCount > 0 ? ` ${workoutCountLabel}.` : ""}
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
          </>
        ) : null}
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
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    heroMotto: {
      marginTop: 2,
      color: "#FFFFFF",
      fontSize: 24,
      lineHeight: 28,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.6,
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
      lineHeight: 18,
    },
    primaryCta: {
      marginTop: 16,
      minHeight: 52,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    primaryCtaText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    actionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 12,
    },
    followButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingHorizontal: 18,
      height: 44,
      borderRadius: 999,
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    followingButton: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    followText: {
      color: theme.colors.textPrimary,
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
      marginTop: 24,
      gap: 8,
    },
    aboutText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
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
    },
    workoutsLabel: {
      marginTop: 30,
      marginBottom: 6,
    },
    sampleHint: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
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
