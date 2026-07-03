import { useMemo, useState } from "react";
import {
  Image as RNImage,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
  type ImageStyle,
  type StyleProp,
} from "react-native";
import { Image } from "expo-image";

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

function uriFromSource(source: ImageSourcePropType): string | null {
  if (typeof source === "object" && source && "uri" in source) {
    const uri = source.uri;
    return typeof uri === "string" && uri.trim() ? uri.trim() : null;
  }
  return null;
}

function isBundledSource(source: ImageSourcePropType): source is number {
  return typeof source === "number";
}

export function CreatorAvatar({
  creator,
  style,
  resizeMode = "cover",
  allowBundledFallback = true,
}: CreatorAvatarProps) {
  const source = useMemo<ImageSourcePropType | null>(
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
  const [failed, setFailed] = useState(false);
  const resolved = failed ? null : source;
  const remoteUri = resolved ? uriFromSource(resolved) : null;
  const recyclingKey = remoteUri ? `${creator.id}:${remoteUri}` : creator.id;

  if (!resolved) {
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

  if (isBundledSource(resolved)) {
    return <RNImage source={resolved} style={style} resizeMode={resizeMode} />;
  }

  return (
    <Image
      source={resolved}
      style={style}
      contentFit={resizeMode === "contain" ? "contain" : "cover"}
      cachePolicy="memory-disk"
      recyclingKey={recyclingKey}
      transition={0}
      onError={() => setFailed(true)}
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
