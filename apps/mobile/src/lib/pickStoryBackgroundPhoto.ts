import { ActionSheetIOS, Alert, Platform } from "react-native";
import * as ImagePicker from "expo-image-picker";

export type StoryPhotoSource = "camera" | "library";

const STORY_PHOTO_OPTIONS: ImagePicker.ImagePickerOptions = {
  allowsEditing: true,
  aspect: [9, 16],
  mediaTypes: ImagePicker.MediaTypeOptions.Images,
  quality: 0.92,
};

async function promptPhotoSource(): Promise<StoryPhotoSource | null> {
  if (Platform.OS === "ios") {
    return new Promise((resolve) => {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          cancelButtonIndex: 0,
          options: ["Cancel", "Take photo", "Choose from library"],
          title: "Add your pump pic",
        },
        (buttonIndex) => {
          if (buttonIndex === 1) {
            resolve("camera");
            return;
          }
          if (buttonIndex === 2) {
            resolve("library");
            return;
          }
          resolve(null);
        },
      );
    });
  }

  return new Promise((resolve) => {
    Alert.alert("Add your pump pic", undefined, [
      { style: "cancel", text: "Cancel", onPress: () => resolve(null) },
      { text: "Take photo", onPress: () => resolve("camera") },
      { text: "Choose from library", onPress: () => resolve("library") },
    ]);
  });
}

export async function pickStoryBackgroundPhoto(): Promise<string | null> {
  const source = await promptPhotoSource();
  if (!source) {
    return null;
  }
  return pickStoryPhotoFromSource(source);
}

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
