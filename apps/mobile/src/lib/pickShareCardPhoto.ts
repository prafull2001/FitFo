import { ActionSheetIOS, Alert, Platform } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";

import { STORY_EXPORT_HEIGHT, STORY_EXPORT_WIDTH } from "./storyShareLayout";
import {
  WORKOUT_SHARE_CARD_HEIGHT,
  WORKOUT_SHARE_CARD_WIDTH,
} from "./workoutShareTemplates";

export type ShareCardPhotoSource = "camera" | "library";
export type ShareCardPhotoTarget = "background" | "overlay";

const CARD_ASPECT: [number, number] = [
  WORKOUT_SHARE_CARD_WIDTH,
  WORKOUT_SHARE_CARD_HEIGHT,
];

const OVERLAY_ASPECT: [number, number] = [4, 5];

function getCenteredCrop(
  width: number,
  height: number,
  aspectWidth: number,
  aspectHeight: number,
) {
  const targetRatio = aspectWidth / aspectHeight;
  const imageRatio = width / height;

  if (imageRatio > targetRatio) {
    const cropWidth = Math.round(height * targetRatio);
    return {
      originX: Math.max(0, Math.round((width - cropWidth) / 2)),
      originY: 0,
      width: cropWidth,
      height,
    };
  }

  const cropHeight = Math.round(width / targetRatio);
  return {
    originX: 0,
    originY: Math.max(0, Math.round((height - cropHeight) / 2)),
    width,
    height: cropHeight,
  };
}

async function exportShareCardPhoto(
  asset: ImagePicker.ImagePickerAsset,
  target: ShareCardPhotoTarget,
): Promise<string | null> {
  try {
    const aspect = target === "background" ? CARD_ASPECT : OVERLAY_ASPECT;
    const crop = getCenteredCrop(asset.width, asset.height, aspect[0], aspect[1]);
    const resize =
      target === "background"
        ? {
            width: STORY_EXPORT_WIDTH,
            height: STORY_EXPORT_HEIGHT,
          }
        : {
            width: 640,
            height: 800,
          };

    const result = await manipulateAsync(
      asset.uri,
      [{ crop }, { resize }],
      { compress: 0.92, format: SaveFormat.JPEG },
    );
    return result.uri;
  } catch {
    Alert.alert("Could not prepare photo", "Try choosing another gym photo.");
    return null;
  }
}

export interface ShareCardPhotoChoice {
  target: ShareCardPhotoTarget;
  source: ShareCardPhotoSource;
}

async function promptShareCardPhotoChoice(
  hasPhoto: boolean,
): Promise<ShareCardPhotoChoice | "remove" | "solid" | null> {
  if (Platform.OS === "ios") {
    return new Promise((resolve) => {
      const options = [
        "Cancel",
        "Take photo — card background",
        "Library — card background",
        "Take photo — on card",
        "Library — on card",
        ...(hasPhoto ? ["Remove photo"] : []),
        "Use solid color",
      ];
      ActionSheetIOS.showActionSheetWithOptions(
        {
          cancelButtonIndex: 0,
          options,
          title: "Add your gym photo",
          message:
            "Use a pump pic as the full card background, or place a photo on the card itself.",
        },
        (buttonIndex) => {
          if (buttonIndex === 1) {
            resolve({ target: "background", source: "camera" });
            return;
          }
          if (buttonIndex === 2) {
            resolve({ target: "background", source: "library" });
            return;
          }
          if (buttonIndex === 3) {
            resolve({ target: "overlay", source: "camera" });
            return;
          }
          if (buttonIndex === 4) {
            resolve({ target: "overlay", source: "library" });
            return;
          }
          if (hasPhoto && buttonIndex === 5) {
            resolve("remove");
            return;
          }
          if (buttonIndex === (hasPhoto ? 6 : 5)) {
            resolve("solid");
            return;
          }
          resolve(null);
        },
      );
    });
  }

  return new Promise((resolve) => {
    Alert.alert(
      "Add your gym photo",
      "Use a pump pic as the full card background, or place a photo on the card itself.",
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(null) },
        {
          text: "Take photo — background",
          onPress: () => resolve({ target: "background", source: "camera" }),
        },
        {
          text: "Library — background",
          onPress: () => resolve({ target: "background", source: "library" }),
        },
        {
          text: "Take photo — on card",
          onPress: () => resolve({ target: "overlay", source: "camera" }),
        },
        {
          text: "Library — on card",
          onPress: () => resolve({ target: "overlay", source: "library" }),
        },
        ...(hasPhoto
          ? [{ text: "Remove photo", onPress: () => resolve("remove" as const) }]
          : []),
        { text: "Use solid color", onPress: () => resolve("solid") },
      ],
    );
  });
}

async function pickPhotoFromSource(
  source: ShareCardPhotoSource,
  target: ShareCardPhotoTarget,
): Promise<string | null> {
  const aspect = target === "background" ? CARD_ASPECT : OVERLAY_ASPECT;
  const options: ImagePicker.ImagePickerOptions = {
    allowsEditing: true,
    aspect,
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    quality: 0.92,
  };

  if (source === "camera") {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        "Camera access",
        "Allow camera access in Settings to take your gym photo.",
      );
      return null;
    }
    const result = await ImagePicker.launchCameraAsync(options);
    const asset = result.canceled ? undefined : result.assets?.[0];
    return asset?.uri ? exportShareCardPhoto(asset, target) : null;
  }

  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Photo library",
      "Allow photo library access in Settings to pick your gym photo.",
    );
    return null;
  }
  const result = await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? undefined : result.assets?.[0];
  return asset?.uri ? exportShareCardPhoto(asset, target) : null;
}

export async function pickShareCardPhoto(input?: {
  hasPhoto?: boolean;
  preferredTarget?: ShareCardPhotoTarget;
  preferredSource?: ShareCardPhotoSource;
}): Promise<
  | { action: "set"; target: ShareCardPhotoTarget; uri: string }
  | { action: "remove" }
  | { action: "solid" }
  | null
> {
  let choice: ShareCardPhotoChoice | "remove" | "solid" | null;

  if (input?.preferredTarget && input?.preferredSource) {
    choice = { target: input.preferredTarget, source: input.preferredSource };
  } else {
    choice = await promptShareCardPhotoChoice(Boolean(input?.hasPhoto));
  }

  if (!choice) {
    return null;
  }
  if (choice === "remove") {
    return { action: "remove" };
  }
  if (choice === "solid") {
    return { action: "solid" };
  }

  const uri = await pickPhotoFromSource(choice.source, choice.target);
  if (!uri) {
    return null;
  }
  return { action: "set", target: choice.target, uri };
}
