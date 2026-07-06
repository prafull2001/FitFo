import { useCallback, useMemo } from "react";
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ImageSourcePropType,
} from "react-native";
import { useDeviceInsets, useStatusBarInset } from "../lib/appInsets";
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
import { resolveProgramWorkoutId } from "../lib/creatorProfileConversion";
import {
  coachCheckoutUrlForCreator,
  coachWorkoutsMeta,
  createCreatorWorkoutPreview,
  getCreatorCommunityDisplayName,
  getCreatorStats,
  isDuoCommunityCreator,
  openCreatorProfileUrl,
  resolveCreatorAccent,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";
import { BOTTOM_NAV_PILL_HEIGHT, useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { SavedRoutinePreview } from "../types";

interface CreatorWorkoutLibraryScreenProps {
  creator: CreatorWorkoutCatalog;
  onBack: () => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  themeMode?: ThemeMode;
  userId?: string | null;
  /** When true, primary CTA opens the member hub instead of checkout. */
  isCommunityMember?: boolean;
  onGoToCommunity?: () => void;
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

const LOCAL_DUO_AVATAR_BY_PATH_SUFFIX: Record<string, ImageSourcePropType> = {
  "/assets/team/nuno1.jpeg": require("../../assets/team/nuno.png"),
  "/assets/team/jacob1.jpeg": require("../../assets/team/jacob.jpg"),
};

function duoHeroImageSource(url: string): ImageSourcePropType {
  const suffix = url.includes("/assets/team/")
    ? url.slice(url.indexOf("/assets/team/"))
    : url;
  return LOCAL_DUO_AVATAR_BY_PATH_SUFFIX[suffix] ?? { uri: url };
}

function DuoCommunityHero({
  urls,
  styles,
}: {
  urls: string[];
  styles: ReturnType<typeof createStyles>;
}) {
  const shown = urls.filter(Boolean).slice(0, 2);
  if (shown.length < 2) {
    return null;
  }
  return (
    <View style={styles.duoHeroRow}>
      {shown.map((url, index) => (
        <Image
          key={`${url}-${index}`}
          source={duoHeroImageSource(url)}
          style={styles.duoHeroImage}
          resizeMode="cover"
        />
      ))}
    </View>
  );
}

export function CreatorWorkoutLibraryScreen({
  creator,
  onBack,
  onOpenWorkout,
  onStartSession,
  themeMode = "dark",
  isCommunityMember = false,
  onGoToCommunity,
}: CreatorWorkoutLibraryScreenProps) {
  const theme = getTheme(themeMode);
  const isDuoCommunity = isDuoCommunityCreator(creator);
  const communityDisplayName = getCreatorCommunityDisplayName(creator);
  const heroDisplayName = isDuoCommunity ? communityDisplayName : creator.name;
  const accent = isDuoCommunity ? theme.colors.primary : resolveCreatorAccent(creator);
  const deviceInsets = useDeviceInsets();
  const tabBarScrollPad = useTabBarScrollPadding();
  const topInset = useStatusBarInset();
  const bottomScrollPad = Math.max(
    tabBarScrollPad + 48,
    BOTTOM_NAV_PILL_HEIGHT +
      Math.max(deviceInsets.bottom, Platform.OS === "ios" ? 10 : 8) +
      8 +
      56,
  );
  const { width: screenWidth } = useWindowDimensions();
  const heroHeight = Math.min(Math.round(screenWidth * 1.02), 460);
  const styles = createStyles(theme);

  const conversion = useCreatorConversionProfile(creator);
  const stats = useMemo(() => getCreatorStats(creator), [creator]);
  const routines = useMemo(
    () =>
      creator.workouts.map((workout) =>
        createCreatorWorkoutPreview(creator, workout),
      ),
    [creator],
  );

  const workoutCountLabel = coachWorkoutsMeta(stats.workoutCount);

  // Selling happens on the web. Tapping a "Start program" / coaching CTA hands
  // off to the coach's full-page Stripe checkout at fitfo.app/<handle>/checkout.
  const goToCheckout = useCallback(() => {
    const url = coachCheckoutUrlForCreator(creator);
    if (url) {
      void openCreatorProfileUrl(url);
    }
  }, [creator]);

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

  const coachFirstName = creator.name.trim().split(/\s+/)[0] || creator.name;
  const primaryCtaLabel = isCommunityMember
    ? isDuoCommunity
      ? `View ${communityDisplayName} community`
      : `View ${coachFirstName}'s community`
    : conversion.primaryCta;

  const handlePrimaryPress = useCallback(() => {
    if (isCommunityMember && onGoToCommunity) {
      onGoToCommunity();
      return;
    }
    handlePrimaryStart();
  }, [handlePrimaryStart, isCommunityMember, onGoToCommunity]);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: bottomScrollPad }}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.hero, { height: heroHeight + topInset }]}>
        {isDuoCommunity && creator.duoAvatarUrls && creator.duoAvatarUrls.length >= 2 ? (
          <DuoCommunityHero urls={creator.duoAvatarUrls} styles={styles} />
        ) : (
          <CreatorAvatar
            creator={creator}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            allowBundledFallback={false}
          />
        )}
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
            { top: 12 + topInset },
            pressed ? styles.pressed : null,
          ]}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons color="#0A0A0A" name="arrow-back" size={20} />
        </Pressable>

        <View style={styles.heroContent}>
          <View style={styles.verifiedRow}>
            <View style={[styles.verifiedBadge, { backgroundColor: accent }]}>
              <Ionicons color="#FFFFFF" name="checkmark" size={11} />
            </View>
            <Text style={styles.verifiedLabel}>
              {isDuoCommunity
                ? "Coaching community"
                : `${conversion.specialtyLabel.toLowerCase()} coach`}
            </Text>
          </View>
          <Text numberOfLines={isDuoCommunity ? 2 : 1} style={styles.heroName}>
            {heroDisplayName}
          </Text>

          {conversion.heroPromise.trim() ? (
            (() => {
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
            })()
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={primaryCtaLabel}
          onPress={handlePrimaryPress}
          style={({ pressed }) => [
            styles.heroActionWrap,
            isDuoCommunity ? styles.heroActionWrapDuo : null,
            pressed ? styles.pressed : null,
          ]}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.primaryCtaText,
              isDuoCommunity ? styles.primaryCtaTextDuo : null,
            ]}
          >
            {primaryCtaLabel}
          </Text>
        </Pressable>
      </View>

      <View style={styles.body}>
        <CreatorProfileConversionSections
          creator={creator}
          conversion={conversion}
          themeMode={themeMode}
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
    duoHeroRow: {
      ...StyleSheet.absoluteFillObject,
      flexDirection: "row",
    },
    duoHeroImage: {
      flex: 1,
      height: "100%",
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
      backgroundColor: "#FFFFFF",
    },
    heroContent: {
      paddingHorizontal: 20,
      paddingBottom: 14,
      gap: 4,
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
      flexShrink: 1,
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
      paddingTop: 8,
      paddingBottom: 8,
    },
    heroActionWrap: {
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
      paddingVertical: 16,
      alignSelf: "stretch",
      width: "100%",
      backgroundColor:
        theme.mode === "dark" ? "#120E0C" : theme.colors.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor:
        theme.mode === "dark"
          ? "rgba(255, 130, 56, 0.28)"
          : "rgba(71, 88, 240, 0.18)",
    },
    heroActionWrapDuo: {
      backgroundColor: "#FFFFFF",
      borderTopColor: "rgba(255, 255, 255, 0.16)",
    },
    primaryCtaText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    primaryCtaTextDuo: {
      color: "#0A0A0A",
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
