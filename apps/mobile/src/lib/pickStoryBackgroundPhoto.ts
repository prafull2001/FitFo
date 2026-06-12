import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";

export type StoryPhotoSource = "camera" | "library";

const STORY_PHOTO_OPTIONS: ImagePicker.ImagePickerOptions = {
  allowsEditing: true,
  aspect: [9, 16],
  mediaTypes: ImagePicker.MediaTypeOptions.Images,
  quality: 0.92,
};

export async function pickStoryPhotoFromSource(
  source: StoryPhotoSource,
): Promise<string | null> {
  if (source === "camera") {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        "Camera access",
        "Allow camera access in Settings to take your story photo.",
      );
      return null;
    }

    const result = await ImagePicker.launchCameraAsync(STORY_PHOTO_OPTIONS);
    if (result.canceled || !result.assets?.[0]?.uri) {
      return null;
    }
    return result.assets[0].uri;
  }

  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Photo library",
      "Allow photo library access in Settings to pick your story photo.",
    );
    return null;
  }

  const result = await ImagePicker.launchImageLibraryAsync(STORY_PHOTO_OPTIONS);
  if (result.canceled || !result.assets?.[0]?.uri) {
    return null;
  }
  return result.assets[0].uri;
}
