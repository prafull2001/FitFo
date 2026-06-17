import { memo } from "react";
import { View, Image, type ImageSourcePropType } from "react-native";

export interface StackedCreatorAvatarItem {
  id: string;
  source: ImageSourcePropType;
}

interface StackedCreatorAvatarsProps {
  avatars: StackedCreatorAvatarItem[];
  size?: number;
  overlap?: number;
  borderColor: string;
  backgroundColor: string;
}

export function stackedAvatarRowWidth(
  count: number,
  size: number,
  overlap: number,
): number {
  if (count <= 0) return 0;
  return size + (count - 1) * (size - overlap);
}

export const StackedCreatorAvatars = memo(function StackedCreatorAvatars({
  avatars,
  size = 46,
  overlap = 14,
  borderColor,
  backgroundColor,
}: StackedCreatorAvatarsProps) {
  if (avatars.length === 0) {
    return null;
  }

  const rowWidth = stackedAvatarRowWidth(avatars.length, size, overlap);
  const radius = size / 2;

  return (
    <View
      style={{
        width: rowWidth,
        height: size,
        flexDirection: "row",
        alignItems: "center",
        overflow: "visible",
      }}
    >
      {avatars.map((item, index) => {
        const layer = avatars.length - index;
        return (
          <View
            key={item.id}
            style={{
              width: size,
              height: size,
              marginLeft: index > 0 ? -overlap : 0,
              borderRadius: radius,
              borderWidth: 2,
              borderColor,
              backgroundColor,
              overflow: "hidden",
              zIndex: layer,
              elevation: layer,
            }}
          >
            <Image
              source={item.source}
              style={{ width: "100%", height: "100%" }}
              resizeMode="cover"
            />
          </View>
        );
      })}
    </View>
  );
});
