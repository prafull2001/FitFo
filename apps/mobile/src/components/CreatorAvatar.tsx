import { useEffect, useMemo, useState } from "react";
import {
  Image,
  type ImageSourcePropType,
  type ImageStyle,
  type StyleProp,
} from "react-native";

import {
  resolveCreatorAvatar,
  resolveCreatorAvatarFallback,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";

interface CreatorAvatarProps {
  creator: Pick<CreatorWorkoutCatalog, "id" | "handle" | "avatarUrl">;
  style: StyleProp<ImageStyle>;
  resizeMode?: "cover" | "contain" | "stretch" | "center";
}

export function CreatorAvatar({
  creator,
  style,
  resizeMode = "cover",
}: CreatorAvatarProps) {
  const primary = useMemo(
    () =>
      resolveCreatorAvatar({
        handle: creator.handle,
        id: creator.id,
        avatarUrl: creator.avatarUrl,
      }),
    [creator.avatarUrl, creator.handle, creator.id],
  );
  const fallback = useMemo(
    () =>
      resolveCreatorAvatarFallback({
        handle: creator.handle,
        id: creator.id,
      }),
    [creator.handle, creator.id],
  );
  const [source, setSource] = useState<ImageSourcePropType>(primary);

  useEffect(() => {
    setSource(primary);
  }, [primary]);

  return (
    <Image
      source={source}
      style={style}
      resizeMode={resizeMode}
      onError={() => {
        setSource((current) => (current === fallback ? current : fallback));
      }}
    />
  );
}
