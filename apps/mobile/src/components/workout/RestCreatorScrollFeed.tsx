import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { CreatorAvatar } from "../CreatorAvatar";
import {
  getRestBrowseCreators,
  restBrowseOpenUrl,
  restBrowseProfileUrl,
} from "../../lib/restBrowseCreators";
import {
  coachSpecialtyLabel,
  formatCreatorHandle,
  type CreatorWorkoutCatalog,
  type CreatorWorkoutCatalogEntry,
} from "../../lib/creatorWorkouts";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";

const C = darkColors;

interface RestCreatorScrollFeedProps {
  /** Optional live catalog (API) merged with bundled Jacob / Nuno / Jesse. */
  creators?: CreatorWorkoutCatalog[];
}

function openUrl(url: string | null) {
  if (!url) {
    return;
  }
  void Linking.openURL(url).catch(() => undefined);
}

function CreatorWorkoutTile({
  creator,
  workout,
}: {
  creator: CreatorWorkoutCatalog;
  workout: CreatorWorkoutCatalogEntry;
}) {
  const url = restBrowseOpenUrl(workout) ?? restBrowseProfileUrl(creator);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${workout.title} on TikTok`}
      onPress={() => openUrl(url)}
      style={({ pressed }) => [styles.tile, pressed ? styles.tilePressed : null]}
    >
      <View style={[styles.tileAccent, { backgroundColor: creator.accent ?? C.primary }]} />
      <Text numberOfLines={2} style={styles.tileTitle}>
        {workout.title}
      </Text>
      <View style={styles.tileMetaRow}>
        <Ionicons color={C.textMuted} name="logo-tiktok" size={13} />
        <Text style={styles.tileMeta}>TikTok</Text>
      </View>
    </Pressable>
  );
}

function CreatorComingSoonTile({ creator }: { creator: CreatorWorkoutCatalog }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${creator.name} on TikTok`}
      onPress={() => openUrl(restBrowseProfileUrl(creator))}
      style={({ pressed }) => [styles.tile, styles.tilePlaceholder, pressed ? styles.tilePressed : null]}
    >
      <Ionicons color={C.primaryBright} name="play-circle-outline" size={28} />
      <Text style={styles.tileTitle}>Videos coming soon</Text>
      <Text style={styles.tileMeta}>Follow on TikTok</Text>
    </Pressable>
  );
}

function CreatorSection({ creator }: { creator: CreatorWorkoutCatalog }) {
  const tiles = creator.workouts.length > 0 ? creator.workouts : null;
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${creator.name} on TikTok`}
        onPress={() => openUrl(restBrowseProfileUrl(creator))}
        style={({ pressed }) => [styles.sectionHeader, pressed ? styles.headerPressed : null]}
      >
        <CreatorAvatar creator={creator} style={styles.avatar} />
        <View style={styles.sectionCopy}>
          <Text style={styles.sectionName}>{creator.name}</Text>
          <Text style={styles.sectionMeta}>
            {coachSpecialtyLabel(creator.specialty)} · {formatCreatorHandle(creator.handle ?? "")}
          </Text>
        </View>
        <Ionicons color={C.textMuted} name="chevron-forward" size={18} />
      </Pressable>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tileRow}
      >
        {tiles
          ? tiles.map((workout) => (
              <CreatorWorkoutTile
                key={workout.id}
                creator={creator}
                workout={workout}
              />
            ))
          : (
              <CreatorComingSoonTile creator={creator} />
            )}
      </ScrollView>
    </View>
  );
}

export function RestCreatorScrollFeed({ creators }: RestCreatorScrollFeedProps) {
  const roster = creators?.length ? creators : getRestBrowseCreators();
  return (
    <View style={styles.wrap}>
      <Text style={styles.feedTitle}>Browse while you rest</Text>
      <Text style={styles.feedCaption}>
        Scroll Jacob, Nuno, and Jesse — TikTok workouts are rolling in soon.
      </Text>
      {roster.map((creator) => (
        <CreatorSection key={creator.id} creator={creator} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    gap: 14,
  },
  feedTitle: {
    fontFamily: F.bold,
    fontSize: 15,
    color: C.textPrimary,
    textAlign: "center",
  },
  feedCaption: {
    fontFamily: F.medium,
    fontSize: 12.5,
    lineHeight: 18,
    color: C.textMuted,
    textAlign: "center",
    paddingHorizontal: 8,
  },
  section: {
    gap: 10,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  headerPressed: {
    opacity: 0.88,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  sectionCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sectionName: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.textPrimary,
  },
  sectionMeta: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
  },
  tileRow: {
    gap: 10,
    paddingRight: 4,
  },
  tile: {
    width: 148,
    minHeight: 112,
    borderRadius: 16,
    padding: 12,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
    gap: 8,
    overflow: "hidden",
  },
  tilePlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  tilePressed: {
    opacity: 0.92,
    transform: [{ scale: 0.99 }],
  },
  tileAccent: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 3,
  },
  tileTitle: {
    fontFamily: F.bold,
    fontSize: 13,
    lineHeight: 17,
    color: C.textPrimary,
    marginTop: 4,
  },
  tileMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: "auto",
  },
  tileMeta: {
    fontFamily: F.medium,
    fontSize: 11,
    color: C.textMuted,
  },
});

export default RestCreatorScrollFeed;
