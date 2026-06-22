import { ActionSheetIOS, Alert, Platform } from "react-native";
import * as ImagePicker from "expo-image-picker";
import {
  manipulateAsync,
  SaveFormat,
} from "expo-image-manipulator";

import {
  STORY_EXPORT_HEIGHT,
  STORY_EXPORT_WIDTH,
} from "./storyShareLayout";

export type StoryPhotoSource = "camera" | "library";

const STORY_PHOTO_OPTIONS: ImagePicker.ImagePickerOptions = {
  allowsEditing: true,
  aspect: [9, 16],
  mediaTypes: ImagePicker.MediaTypeOptions.Images,
  quality: 0.92,
};

function getCenteredStoryCrop(width: number, height: number) {
  const storyAspectRatio = STORY_EXPORT_WIDTH / STORY_EXPORT_HEIGHT;
  const imageAspectRatio = width / height;

  if (imageAspectRatio > storyAspectRatio) {
    const cropWidth = Math.round(height * storyAspectRatio);
    return {
      originX: Math.max(0, Math.round((width - cropWidth) / 2)),
      originY: 0,
      width: cropWidth,
      height,
    };
  }

  const cropHeight = Math.round(width / storyAspectRatio);
  return {
    originX: 0,
    originY: Math.max(0, Math.round((height - cropHeight) / 2)),
    width,
    height: cropHeight,
  };
}

/**
 * Instagram only fills the Story canvas when the background itself is 9:16.
 * Normalize every picked photo to exactly 1080 × 1920 before sharing so it
 * cannot be letterboxed or treated as a square image.
 */
async function exportInstagramStoryBackground(
  asset: ImagePicker.ImagePickerAsset,
): Promise<string | null> {
  try {
    const crop = getCenteredStoryCrop(asset.width, asset.height);
    const result = await manipulateAsync(
      asset.uri,
      [
        { crop },
        {
          resize: {
            width: STORY_EXPORT_WIDTH,
            height: STORY_EXPORT_HEIGHT,
          },
        },
      ],
      {
        compress: 1,
        format: SaveFormat.JPEG,
      },
    );
    return result.uri;
  } catch {
    Alert.alert("Could not prepare photo", "Try choosing another gym photo.");
    return null;
  }
}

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
    const asset = result.canceled ? undefined : result.assets?.[0];
    if (!asset?.uri) {
      return null;
    }
    return exportInstagramStoryBackground(asset);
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
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset?.uri) {
    return null;
  }
  return exportInstagramStoryBackground(asset);
}
