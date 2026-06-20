import { useMemo } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useCreatorWorkoutCatalog } from "../../hooks/useCreatorWorkoutCatalog";
import { useFollowedCreators } from "../../hooks/useFollowedCreators";
import { creatorMatchesFollow } from "../../lib/followedCreatorsStorage";
import {
  coachSpecialtyLabel,
  pickSpotlightCreators,
  type CreatorWorkoutCatalog,
} from "../../lib/creatorWorkouts";
import { getTheme, type ThemeMode } from "../../theme";
import { ProfileSection } from "./ProfileSection";

interface FollowedCoachesSectionProps {
  userId: string | null | undefined;
  themeMode?: ThemeMode;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  onBrowseCreators: () => void;
}

export function FollowedCoachesSection({
  userId,
  themeMode = "dark",
  onOpenCreator,
  onBrowseCreators,
}: FollowedCoachesSectionProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { catalog, loading: catalogLoading } = useCreatorWorkoutCatalog();
  const { followedRefs, ready: followsReady } = useFollowedCreators(userId);

  const followedCreators = useMemo(
    () => catalog.filter((creator) => creatorMatchesFollow(creator, followedRefs)),
    [catalog, followedRefs],
  );

  const loading = !followsReady || (catalogLoading && followedCreators.length === 0);
  const countLabel =
    followedCreators.length > 0
      ? `${followedCreators.length} coach${followedCreators.length === 1 ? "" : "es"}`
      : null;

  return (
    <ProfileSection subtitle={countLabel} themeMode={themeMode} title="Following">
      {loading ? (
        <View style={styles.loadingInner}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : followedCreators.length === 0 ? (
        <View style={styles.emptyState}>
          <View style={styles.emptyIconWrap}>
            <Ionicons color={theme.colors.primary} name="people-outline" size={20} />
          </View>
          <Text style={styles.emptyTitle}>Find coaches to follow</Text>
          <Text style={styles.emptyBody}>
            Follow coaches from the library to keep their workouts close at hand.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onBrowseCreators}
            style={({ pressed }) => [styles.emptyCta, pressed ? styles.pressed : null]}
          >
            <Text style={styles.emptyCtaText}>Browse coaches</Text>
            <Ionicons color={theme.colors.surface} name="arrow-forward" size={14} />
          </Pressable>
        </View>
      ) : (
        <ScrollView
          horizontal
          contentContainerStyle={styles.strip}
          showsHorizontalScrollIndicator={false}
        >
          {followedCreators.map((creator) => {
            const avatar =
              pickSpotlightCreators([creator], { limit: 1 })[0]?.source ?? creator.avatar;
            const accent = creator.accent ?? theme.colors.primary;

            return (
              <Pressable
                key={creator.id}
                accessibilityLabel={`Open ${creator.name}'s page`}
                accessibilityRole="button"
                onPress={() => onOpenCreator(creator)}
                style={({ pressed }) => [styles.coachTile, pressed ? styles.pressed : null]}
              >
                <View style={[styles.avatarRing, { borderColor: `${accent}44` }]}>
                  <Image source={avatar} style={styles.avatar} />
                </View>
                <Text numberOfLines={2} style={styles.coachName}>
                  {creator.name}
                </Text>
                <Text numberOfLines={1} style={styles.coachMeta}>
                  {coachSpecialtyLabel(creator.specialty)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </ProfileSection>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    loadingInner: {
      paddingVertical: 16,
      alignItems: "center",
    },
    emptyState: {
      alignItems: "center",
      gap: 6,
      paddingBottom: 4,
    },
    emptyIconWrap: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginBottom: 2,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontFamily: "satoshi",
      fontSize: 13,
      lineHeight: 18,
      textAlign: "center",
    },
    emptyCta: {
      marginTop: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    emptyCtaText: {
      color: theme.colors.surface,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    strip: {
      gap: 10,
      paddingRight: 4,
    },
    coachTile: {
      width: 88,
      alignItems: "center",
      gap: 3,
    },
    avatarRing: {
      width: 56,
      height: 56,
      borderRadius: 28,
      borderWidth: 1.5,
      padding: 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
    },
    avatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: theme.colors.surfaceMuted,
    },
    coachName: {
      marginTop: 2,
      color: theme.colors.textPrimary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      textAlign: "center",
      letterSpacing: -0.2,
    },
    coachMeta: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    pressed: {
      opacity: 0.82,
    },
  });
