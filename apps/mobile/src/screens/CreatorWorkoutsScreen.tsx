import {
  useMemo,
  useCallback,
} from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { getBrandAccent } from "../components/WorkoutCard";
import {
  coachSpecialtyLabel,
  coachWorkoutsMeta,
  createCreatorWorkoutPreview,
  pickSpotlightCreators,
  type CreatorWorkoutCatalog,
  type CreatorWorkoutCatalogEntry,
} from "../lib/creatorWorkouts";
import { useCreatorWorkoutCatalog } from "../hooks/useCreatorWorkoutCatalog";
import { useFollowedCreators } from "../hooks/useFollowedCreators";
import { creatorMatchesFollow } from "../lib/followedCreatorsStorage";
import {
  DEFAULT_AVAILABLE_EQUIPMENT,
  normalizeEquipmentList,
  workoutPlanMatchesEquipment,
} from "../lib/equipment";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { SavedRoutinePreview } from "../types";

interface CreatorWorkoutsScreenProps {
  onBack: () => void;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  themeMode?: ThemeMode;
  userId?: string | null;
  availableEquipment?: string[] | null;
}

interface ShelfItem {
  key: string;
  creator: CreatorWorkoutCatalog;
  workout: CreatorWorkoutCatalogEntry;
  routine: SavedRoutinePreview;
}

function ComingSoonPlaceholder({
  loading,
  styles,
  accent,
}: {
  loading: boolean;
  styles: ReturnType<typeof createStyles>;
  accent: string;
}) {
  return (
    <View style={styles.comingSoonCard}>
      <View style={styles.comingSoonIconWrap}>
        {loading ? (
          <ActivityIndicator color={accent} size="small" />
        ) : (
          <Ionicons color={accent} name="people-outline" size={26} />
        )}
      </View>
      <Text style={styles.comingSoonTitle}>Coming soon</Text>
      <Text style={styles.comingSoonBody}>
        Curated programs from top fitness creators are on the way.
      </Text>
    </View>
  );
}

function CoachListCard({
  creators,
  emptyMessage,
  loading,
  onOpenCreator,
  styles,
  theme,
}: {
  creators: CreatorWorkoutCatalog[];
  emptyMessage: string;
  loading: boolean;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const accent = getBrandAccent(theme);

  if (loading && creators.length === 0) {
    return (
      <View style={styles.coachCard}>
        <View style={styles.coachEmpty}>
          <ActivityIndicator color={accent} />
        </View>
      </View>
    );
  }

  if (creators.length === 0) {
    return (
      <View style={styles.coachCard}>
        <View style={styles.coachEmpty}>
          <Text style={styles.stateText}>{emptyMessage}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.coachCard}>
      {creators.map((creator, index) => {
        const avatar =
          pickSpotlightCreators([creator], { limit: 1 })[0]?.source ??
          creator.avatar;
        return (
          <Pressable
            key={creator.id}
            accessibilityRole="button"
            accessibilityLabel={`Open ${creator.name}'s page`}
            onPress={() => onOpenCreator(creator)}
            style={({ pressed }) => [
              styles.coachRow,
              index > 0 ? styles.coachRowDivider : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Image source={avatar} style={styles.coachAvatar} />
            <View style={styles.coachTextBlock}>
              <Text numberOfLines={1} style={styles.coachName}>
                {creator.name}
              </Text>
              <Text numberOfLines={1} style={styles.coachMeta}>
                {coachSpecialtyLabel(creator.specialty)}
                {"  ·  "}
                {coachWorkoutsMeta(creator.workouts.length)}
              </Text>
            </View>
            <Ionicons
              color={theme.colors.textMuted}
              name="chevron-forward"
              size={18}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

export function CreatorWorkoutsScreen({
  onBack,
  onOpenCreator,
  onOpenWorkout,
  themeMode = "dark",
  userId = null,
  availableEquipment = null,
}: CreatorWorkoutsScreenProps) {
  const theme = getTheme(themeMode);
  const accent = getBrandAccent(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const styles = createStyles(theme, accent);
  const equipmentFilter = useMemo(
    () =>
      normalizeEquipmentList(availableEquipment).length > 0
        ? normalizeEquipmentList(availableEquipment)
        : [...DEFAULT_AVAILABLE_EQUIPMENT],
    [availableEquipment],
  );

  const { catalog, loading } = useCreatorWorkoutCatalog();
  const { followedRefs } = useFollowedCreators(userId);

  const creatorHasCompatibleWorkout = useCallback(
    (creator: CreatorWorkoutCatalog) =>
      creator.workouts.some((workout) =>
        workoutPlanMatchesEquipment(workout.plan, equipmentFilter),
      ),
    [equipmentFilter],
  );

  const followedCreators = useMemo(
    () =>
      catalog
        .filter((creator) => creatorMatchesFollow(creator, followedRefs))
        .filter(creatorHasCompatibleWorkout),
    [catalog, creatorHasCompatibleWorkout, followedRefs],
  );

  const discoverCreators = useMemo(
    () =>
      catalog
        .filter((creator) => !creatorMatchesFollow(creator, followedRefs))
        .filter(creatorHasCompatibleWorkout),
    [catalog, creatorHasCompatibleWorkout, followedRefs],
  );

  const shelf = useMemo<ShelfItem[]>(() => {
    const items: ShelfItem[] = [];
    for (const creator of catalog) {
      for (const workout of creator.workouts) {
        if (!workoutPlanMatchesEquipment(workout.plan, equipmentFilter)) {
          continue;
        }
        items.push({
          key: `${creator.id}:${workout.id}`,
          creator,
          workout,
          routine: createCreatorWorkoutPreview(creator, workout),
        });
      }
    }
    return items;
  }, [catalog, equipmentFilter]);

  const featured = shelf[0] ?? null;
  const trending = featured ? shelf.slice(1) : shelf;
  const showComingSoon = !loading && shelf.length === 0;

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
        <Text style={[styles.eyebrow, { color: accent }]}>DISCOVER</Text>
        <Text style={styles.title}>Creator Workouts</Text>
        <Text style={styles.subtitle}>
          {showComingSoon || loading
            ? "Programs from the coaches you follow."
            : "Train with the coaches you follow."}
        </Text>
      </View>

      {showComingSoon || (loading && shelf.length === 0) ? (
        <ComingSoonPlaceholder
          accent={accent}
          loading={loading}
          styles={styles}
        />
      ) : null}

      {featured ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Featured: ${featured.workout.title} by ${featured.creator.name}`}
          onPress={() => onOpenWorkout(featured.routine)}
          style={({ pressed }) => [
            styles.featured,
            pressed ? styles.pressedCard : null,
          ]}
        >
          <Image
            source={featured.creator.avatar}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
          />
          <LinearGradient
            colors={[
              "rgba(0,0,0,0.05)",
              "rgba(0,0,0,0.2)",
              "rgba(0,0,0,0.85)",
            ]}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.featuredBadge}>
            <View style={[styles.featuredDot, { backgroundColor: accent }]} />
            <Text style={styles.featuredBadgeText}>FEATURED</Text>
          </View>
          <View style={styles.featuredBottom}>
            <Text style={styles.featuredMeta}>
              {featured.creator.name}
              {"  ·  "}
              {featured.creator.specialty}
            </Text>
            <View style={styles.featuredTitleRow}>
              <Text numberOfLines={2} style={styles.featuredTitle}>
                {featured.workout.title}
              </Text>
              <View style={[styles.featuredPlay, { backgroundColor: accent }]}>
                <Ionicons color="#FFFFFF" name="play" size={20} />
              </View>
            </View>
          </View>
        </Pressable>
      ) : null}

      {trending.length > 0 ? (
        <>
          <View style={styles.shelfHeader}>
            <Text style={styles.shelfTitle}>Trending programs</Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.shelfRow}
          >
            {trending.map((item) => {
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.workout.title} by ${item.creator.name}`}
                  onPress={() => onOpenWorkout(item.routine)}
                  style={({ pressed }) => [
                    styles.shelfCard,
                    pressed ? styles.pressedCard : null,
                  ]}
                >
                  <View style={styles.shelfCover}>
                    <Image
                      source={item.creator.avatar}
                      style={StyleSheet.absoluteFill}
                      resizeMode="cover"
                    />
                    <LinearGradient
                      colors={["rgba(0,0,0,0)", "rgba(0,0,0,0.55)"]}
                      pointerEvents="none"
                      style={StyleSheet.absoluteFill}
                    />
                    <View style={styles.shelfCoverBadge}>
                      <Text style={styles.shelfCoverBadgeText}>
                        {item.routine.metaLeft}
                      </Text>
                    </View>
                  </View>
                  <Text numberOfLines={1} style={styles.shelfCardTitle}>
                    {item.workout.title}
                  </Text>
                  <Text numberOfLines={1} style={styles.shelfCardMeta}>
                    {item.creator.name}
                    {"  ·  "}
                    {item.creator.specialty}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      ) : null}

      {!showComingSoon && !loading ? (
        <>
      <View style={[styles.shelfHeader, styles.coachesHeader]}>
        <Text style={styles.shelfTitle}>Coaches you follow</Text>
      </View>

      <CoachListCard
        creators={followedCreators}
        emptyMessage="You haven't followed any coaches yet. Open a coach and tap Follow to add them here."
        loading={loading}
        onOpenCreator={onOpenCreator}
        styles={styles}
        theme={theme}
      />

      <View style={[styles.shelfHeader, styles.coachesHeader]}>
        <Text style={styles.shelfTitle}>Discover Coaches</Text>
      </View>

      <CoachListCard
        creators={discoverCreators}
        emptyMessage="No more coaches to discover right now."
        loading={loading}
        onOpenCreator={onOpenCreator}
        styles={styles}
        theme={theme}
      />
        </>
      ) : null}
    </ScrollView>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, accent: string) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingTop: 20,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 18,
      paddingHorizontal: 20,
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
      paddingHorizontal: 22,
      marginBottom: 22,
    },
    eyebrow: {
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.6,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -1.3,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontSize: 15,
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    comingSoonCard: {
      marginHorizontal: 22,
      marginTop: 8,
      paddingVertical: 56,
      paddingHorizontal: 28,
      alignItems: "center",
      gap: 10,
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    comingSoonIconWrap: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 4,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.1)"
          : "rgba(255, 111, 34, 0.06)",
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.18)"
          : "rgba(255, 111, 34, 0.12)",
    },
    comingSoonTitle: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
      textAlign: "center",
    },
    comingSoonBody: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
      maxWidth: 260,
    },
    stateBlock: {
      marginHorizontal: 22,
      paddingVertical: 48,
      alignItems: "center",
      justifyContent: "center",
    },
    stateText: {
      color: theme.colors.textMuted,
      fontSize: 15,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    featured: {
      marginHorizontal: 22,
      height: 230,
      borderRadius: 22,
      overflow: "hidden",
      marginBottom: 34,
      backgroundColor: theme.colors.surfaceMuted,
      ...theme.shadows.card,
    },
    featuredBadge: {
      position: "absolute",
      top: 14,
      left: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingVertical: 6,
      paddingHorizontal: 11,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.4)",
    },
    featuredDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    featuredBadgeText: {
      color: "#FFFFFF",
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 10,
      letterSpacing: 1.6,
    },
    featuredBottom: {
      position: "absolute",
      left: 18,
      right: 18,
      bottom: 18,
    },
    featuredMeta: {
      color: "rgba(255,255,255,0.82)",
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      marginBottom: 1,
    },
    featuredTitleRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-between",
      gap: 12,
    },
    featuredTitle: {
      flex: 1,
      color: "#FFFFFF",
      fontSize: 27,
      lineHeight: 29,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.8,
    },
    featuredPlay: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      ...theme.shadows.card,
    },
    shelfHeader: {
      paddingHorizontal: 22,
      marginBottom: 14,
    },
    coachesHeader: {
      marginTop: 18,
    },
    shelfTitle: {
      color: theme.colors.textPrimary,
      fontSize: 21,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    shelfRow: {
      paddingHorizontal: 22,
      gap: 14,
      paddingBottom: 4,
      marginBottom: 0,
    },
    shelfCard: {
      width: 158,
    },
    shelfCover: {
      width: 158,
      height: 158,
      borderRadius: 16,
      overflow: "hidden",
      marginBottom: 10,
      backgroundColor: theme.colors.surfaceMuted,
    },
    shelfCoverBadge: {
      position: "absolute",
      left: 10,
      bottom: 10,
      paddingVertical: 4,
      paddingHorizontal: 9,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.45)",
    },
    shelfCoverBadgeText: {
      color: "#FFFFFF",
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.4,
    },
    shelfCardTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
      marginBottom: 3,
    },
    shelfCardMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    coachCard: {
      marginHorizontal: 22,
      marginTop: 0,
      borderRadius: 20,
      overflow: "hidden",
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    coachEmpty: {
      paddingVertical: 32,
      paddingHorizontal: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    coachRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 15,
      paddingHorizontal: 17,
      paddingVertical: 15,
    },
    coachRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    coachAvatar: {
      width: 58,
      height: 58,
      borderRadius: 29,
      backgroundColor: theme.colors.surfaceMuted,
    },
    coachTextBlock: {
      flex: 1,
      minWidth: 0,
    },
    coachName: {
      color: theme.colors.textPrimary,
      fontSize: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.3,
    },
    coachMeta: {
      marginTop: 2,
      color: theme.colors.textMuted,
      fontSize: 13.5,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    pressed: {
      opacity: 0.82,
    },
    pressedCard: {
      opacity: 0.9,
    },
  });
}
