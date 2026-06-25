import { useMemo } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { CreatorAvatar } from "../CreatorAvatar";
import { useCoachingCoaches } from "../../hooks/useCoachingCoaches";
import { useFollowedCreators } from "../../hooks/useFollowedCreators";
import { creatorMatchesFollow } from "../../lib/followedCreatorsStorage";
import {
  coachSpecialtyLabel,
  type CreatorWorkoutCatalog,
} from "../../lib/creatorWorkouts";
import { getTheme, type ThemeMode } from "../../theme";
import { ProfileSection } from "./ProfileSection";

interface FollowedCoachesSectionProps {
  userId: string | null | undefined;
  themeMode?: ThemeMode;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  onBrowseCreators: () => void;
  /** Instagram-style slim strip placed right under the profile name/username. */
  compact?: boolean;
}

export function FollowedCoachesSection({
  userId,
  themeMode = "dark",
  onOpenCreator,
  onBrowseCreators,
  compact = false,
}: FollowedCoachesSectionProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { catalog, loading: catalogLoading } = useCoachingCoaches();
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

  if (compact) {
    if (loading) {
      return (
        <View style={styles.compactLoading}>
          <ActivityIndicator color={theme.colors.primary} size="small" />
        </View>
      );
    }
    if (followedCreators.length === 0) {
      return (
        <Pressable
          accessibilityRole="button"
          onPress={onBrowseCreators}
          style={({ pressed }) => [styles.compactPill, pressed ? styles.pressed : null]}
        >
          <Ionicons color={theme.colors.primary} name="people-outline" size={14} />
          <Text style={styles.compactPillText}>Follow coaches</Text>
          <Ionicons color={theme.colors.primary} name="arrow-forward" size={13} />
        </Pressable>
      );
    }
    return (
      <ScrollView
        horizontal
        contentContainerStyle={styles.compactStrip}
        showsHorizontalScrollIndicator={false}
      >
        {followedCreators.map((creator) => {
          const accent = creator.accent ?? theme.colors.primary;
          return (
            <Pressable
              key={creator.id}
              accessibilityLabel={`Open ${creator.name}'s page`}
              accessibilityRole="button"
              onPress={() => onOpenCreator(creator)}
              style={({ pressed }) => [styles.compactTile, pressed ? styles.pressed : null]}
            >
              <View style={[styles.compactRing, { borderColor: `${accent}55` }]}>
                <CreatorAvatar creator={creator} style={styles.compactAvatar} />
              </View>
              <Text numberOfLines={1} style={styles.compactName}>
                {creator.name.split(" ")[0]}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityLabel="Browse coaches"
          accessibilityRole="button"
          onPress={onBrowseCreators}
          style={({ pressed }) => [styles.compactTile, pressed ? styles.pressed : null]}
        >
          <View style={styles.compactAddRing}>
            <Ionicons color={theme.colors.primary} name="add" size={22} />
          </View>
          <Text numberOfLines={1} style={styles.compactName}>
            Browse
          </Text>
        </Pressable>
      </ScrollView>
    );
  }

  return (
    <ProfileSection subtitle={countLabel} themeMode={themeMode} title="Following">
      {loading ? (
        <View style={styles.loadingInner}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : followedCreators.length === 0 ? (
        <View style={styles.emptyState}>
          <View style={styles.emptyIconWrap}>
            <Ionicons color={theme.colors.primary} name="people-outline" size={22} />
          </View>
          <Text style={styles.emptyTitle}>Find coaches to follow</Text>
          <Text style={styles.emptyBody}>Keep their workouts close at hand.</Text>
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
                  <CreatorAvatar creator={creator} style={styles.avatar} />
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
      gap: 4,
      paddingVertical: 8,
    },
    emptyIconWrap: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.10)",
      marginBottom: 6,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    emptyBody: {
      maxWidth: 250,
      color: theme.colors.textSecondary,
      fontFamily: "satoshi",
      fontSize: 13,
      lineHeight: 19,
      textAlign: "center",
    },
    emptyCta: {
      marginTop: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 11,
      paddingHorizontal: 18,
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
    compactLoading: {
      paddingVertical: 8,
      alignItems: "center",
    },
    compactPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      alignSelf: "center",
      paddingVertical: 7,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
    },
    compactPillText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    compactStrip: {
      gap: 14,
      paddingHorizontal: 4,
      alignItems: "flex-start",
    },
    compactTile: {
      width: 60,
      alignItems: "center",
      gap: 4,
    },
    compactRing: {
      width: 56,
      height: 56,
      borderRadius: 28,
      borderWidth: 2,
      padding: 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
    },
    compactAvatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: theme.colors.surfaceMuted,
    },
    compactAddRing: {
      width: 56,
      height: 56,
      borderRadius: 28,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: theme.colors.border,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    compactName: {
      color: theme.colors.textSecondary,
      fontSize: 11.5,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
  });
