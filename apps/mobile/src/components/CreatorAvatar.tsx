import { useEffect, useMemo, useState } from "react";
import {
  Image,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
  type ImageStyle,
  type StyleProp,
} from "react-native";

import {
  resolveCreatorAvatarOrNull,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";

interface CreatorAvatarProps {
  creator: Pick<CreatorWorkoutCatalog, "id" | "handle" | "avatarUrl" | "name">;
  style: StyleProp<ImageStyle>;
  resizeMode?: "cover" | "contain" | "stretch" | "center";
  /** Coaching coaches should only show dashboard-uploaded photos, not bundled fallbacks. */
  allowBundledFallback?: boolean;
}

function initialsFor(creator: CreatorAvatarProps["creator"]): string {
  const source = (creator.name || creator.handle || "").replace(/^@/, "").trim();
  if (!source) return "?";
  const parts = source.split(/[\s_]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function CreatorAvatar({
  creator,
  style,
  resizeMode = "cover",
  allowBundledFallback = true,
}: CreatorAvatarProps) {
  const primary = useMemo<ImageSourcePropType | null>(
    () =>
      resolveCreatorAvatarOrNull({
        handle: creator.handle,
        id: creator.id,
        avatarUrl: creator.avatarUrl,
        preferRemote: !allowBundledFallback,
        allowBundledFallback,
      }),
    [allowBundledFallback, creator.avatarUrl, creator.handle, creator.id],
  );
  const [source, setSource] = useState<ImageSourcePropType | null>(primary);

  useEffect(() => {
    setSource(primary);
  }, [primary]);

  if (!source) {
    const flat = (StyleSheet.flatten(style) || {}) as ImageStyle;
    const dimension =
      typeof flat.width === "number"
        ? flat.width
        : typeof flat.height === "number"
          ? flat.height
          : 96;
    return (
      <View style={[style, styles.placeholder]}>
        <Text
          style={[
            styles.placeholderText,
            { fontSize: Math.max(14, Math.round(dimension * 0.4)) },
          ]}
        >
          {initialsFor(creator)}
        </Text>
      </View>
    );
  }

  return (
    <Image
      source={source}
      style={style}
      resizeMode={resizeMode}
      onError={() => setSource(null)}
    />
  );
}

const styles = StyleSheet.create({
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#211a15",
  },
  placeholderText: {
    color: "#9b8f84",
    fontWeight: "800",
    letterSpacing: 0.5,
  },
});
