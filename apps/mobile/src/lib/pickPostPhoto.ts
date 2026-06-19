import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";

const POST_PHOTO_OPTIONS: ImagePicker.ImagePickerOptions = {
  allowsEditing: true,
  aspect: [4, 5],
  mediaTypes: ImagePicker.MediaTypeOptions.Images,
  quality: 0.85,
};

export interface PickedPostPhoto {
  uri: string;
  mimeType?: string | null;
}

/** Picks a single photo from the library for a workout post. Returns null on cancel/denied. */
export async function pickPostPhotoFromLibrary(): Promise<PickedPostPhoto | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Photo library",
      "Allow photo library access in Settings to add a photo to your post.",
    );
    return null;
  }

  const result = await ImagePicker.launchImageLibraryAsync(POST_PHOTO_OPTIONS);
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset?.uri) {
    return null;
  }
  return { uri: asset.uri, mimeType: asset.mimeType };
}
