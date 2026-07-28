import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { CreatorAvatar } from "../CreatorAvatar";
import {
  getRestBrowseCreators,
  restBrowseProfileUrl,
} from "../../lib/restBrowseCreators";
import {
  coachSpecialtyLabel,
  formatCreatorHandle,
  type CreatorWorkoutCatalog,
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

function CreatorRow({ creator }: { creator: CreatorWorkoutCatalog }) {
  const accent = creator.accent ?? C.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${creator.name} on TikTok`}
      onPress={() => openUrl(restBrowseProfileUrl(creator))}
      style={({ pressed }) => [
        styles.creatorRow,
        pressed ? styles.rowPressed : null,
      ]}
    >
      <View style={[styles.creatorAccent, { backgroundColor: accent }]} />
      <CreatorAvatar creator={creator} style={styles.avatar} />
      <View style={styles.creatorCopy}>
        <Text style={styles.creatorName}>{creator.name}</Text>
        <Text numberOfLines={1} style={styles.creatorMeta}>
          {coachSpecialtyLabel(creator.specialty)} ·{" "}
          {formatCreatorHandle(creator.handle ?? "")}
        </Text>
      </View>
      <View style={styles.tiktokBadge}>
        <Ionicons color={C.textMuted} name="logo-tiktok" size={13} />
      </View>
      <Ionicons color={C.textMuted} name="chevron-forward" size={16} />
    </Pressable>
  );
}

export function RestCreatorScrollFeed({ creators }: RestCreatorScrollFeedProps) {
  const roster = creators?.length ? creators : getRestBrowseCreators();
  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.headerIcon}>
          <Ionicons color={C.primary} name="people" size={16} />
        </View>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>BROWSE WHILE YOU REST</Text>
          <Text style={styles.title}>Your creators</Text>
        </View>
      </View>

      <View style={styles.creatorList}>
        {roster.map((creator) => (
          <CreatorRow key={creator.id} creator={creator} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    borderRadius: 20,
    padding: 14,
    gap: 14,
    backgroundColor: "#121212",
    borderWidth: 1,
    borderColor: "rgba(255,111,34,0.28)",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  headerIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,111,34,0.14)",
    borderWidth: 1,
    borderColor: "rgba(255,111,34,0.35)",
  },
  headerCopy: {
    flex: 1,
    gap: 2,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: C.primary,
  },
  title: {
    fontFamily: F.black,
    fontSize: 20,
    letterSpacing: -0.4,
    color: C.textPrimary,
  },
  creatorList: {
    gap: 8,
  },
  creatorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    borderRadius: 15,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 11,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
  },
  creatorAccent: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
  },
  rowPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.985 }],
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1.5,
    borderColor: "rgba(255,111,34,0.45)",
  },
  creatorCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  creatorName: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: -0.2,
    color: C.textPrimary,
  },
  creatorMeta: {
    fontFamily: F.medium,
    fontSize: 12,
    color: C.textMuted,
  },
  tiktokBadge: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
});

export default RestCreatorScrollFeed;
