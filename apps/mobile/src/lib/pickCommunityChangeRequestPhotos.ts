import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";

import type { CommunityChangeRequestPhoto } from "./communityProgramming";

export const MAX_COMMUNITY_CHANGE_REQUEST_PHOTOS = 4;
const MAX_IMAGE_EDGE = 1600;

export async function pickCommunityChangeRequestPhotos(): Promise<
  CommunityChangeRequestPhoto[] | null
> {
  const current = await ImagePicker.getMediaLibraryPermissionsAsync();
  const permission = current.granted
    ? current
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Photos access needed",
      "Allow photo library access to attach pictures to your change request.",
    );
    return null;
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    quality: 0.8,
    allowsEditing: false,
    allowsMultipleSelection: true,
    selectionLimit: MAX_COMMUNITY_CHANGE_REQUEST_PHOTOS,
    orderedSelection: true,
  });
  if (result.canceled || !result.assets?.length) return null;

  return Promise.all(
    result.assets
      .slice(0, MAX_COMMUNITY_CHANGE_REQUEST_PHOTOS)
      .map(async (asset, index) => {
        const longestEdge = Math.max(asset.width || 0, asset.height || 0);
        const actions =
          longestEdge > MAX_IMAGE_EDGE
            ? [
                {
                  resize:
                    (asset.width || 0) >= (asset.height || 0)
                      ? { width: MAX_IMAGE_EDGE }
                      : { height: MAX_IMAGE_EDGE },
                },
              ]
            : [];
        const compressed = await manipulateAsync(asset.uri, actions, {
          compress: 0.72,
          format: SaveFormat.JPEG,
        });
        return {
          uri: compressed.uri,
          mimeType: "image/jpeg",
          name: `program-change-${index + 1}.jpg`,
        };
      }),
  );
}
