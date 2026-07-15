import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";

export type ExerciseMachinePhotoSource = "camera" | "library";

export interface PickedExerciseMachinePhoto {
  fileUri: string;
  mimeType: string;
}

/** Keep uploads small — vision only needs enough detail to read the machine. */
const MAX_SCAN_EDGE_PX = 1280;
const SCAN_JPEG_QUALITY = 0.72;

const SCAN_PHOTO_OPTIONS: ImagePicker.ImagePickerOptions = {
  allowsEditing: false,
  mediaTypes: ImagePicker.MediaTypeOptions.Images,
  quality: 0.55,
};

export async function prepareExerciseMachinePhotoForScan(
  asset: ImagePicker.ImagePickerAsset,
): Promise<PickedExerciseMachinePhoto> {
  const width = asset.width ?? 0;
  const height = asset.height ?? 0;
  const longestEdge = Math.max(width, height);

  const actions =
    longestEdge > MAX_SCAN_EDGE_PX
      ? width >= height
        ? [{ resize: { width: MAX_SCAN_EDGE_PX } }]
        : [{ resize: { height: MAX_SCAN_EDGE_PX } }]
      : [];

  const result = await manipulateAsync(asset.uri, actions, {
    compress: SCAN_JPEG_QUALITY,
    format: SaveFormat.JPEG,
  });

  return {
    fileUri: result.uri,
    mimeType: "image/jpeg",
  };
}

export async function pickExerciseMachinePhotoFromCamera(): Promise<PickedExerciseMachinePhoto | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Camera access needed",
      "Allow camera access in Settings to scan gym equipment.",
    );
    return null;
  }

  const result = await ImagePicker.launchCameraAsync(SCAN_PHOTO_OPTIONS);
  if (result.canceled || !result.assets[0]?.uri) {
    return null;
  }

  try {
    return await prepareExerciseMachinePhotoForScan(result.assets[0]);
  } catch {
    Alert.alert("Couldn't prepare photo", "Try another angle or choose from your library.");
    return null;
  }
}

export async function pickExerciseMachinePhotoFromLibrary(): Promise<PickedExerciseMachinePhoto | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Photos access needed",
      "Allow photo library access in Settings to scan gym equipment.",
    );
    return null;
  }

  const result = await ImagePicker.launchImageLibraryAsync(SCAN_PHOTO_OPTIONS);
  if (result.canceled || !result.assets[0]?.uri) {
    return null;
  }

  try {
    return await prepareExerciseMachinePhotoForScan(result.assets[0]);
  } catch {
    Alert.alert("Couldn't prepare photo", "Try another photo.");
    return null;
  }
}
