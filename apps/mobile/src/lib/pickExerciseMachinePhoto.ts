import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";

export type ExerciseMachinePhotoSource = "camera" | "library";

export interface PickedExerciseMachinePhoto {
  fileUri: string;
  mimeType: string;
}

const SCAN_PHOTO_OPTIONS: ImagePicker.ImagePickerOptions = {
  allowsEditing: false,
  mediaTypes: ImagePicker.MediaTypeOptions.Images,
  quality: 0.85,
};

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

  const asset = result.assets[0];
  return {
    fileUri: asset.uri,
    mimeType: asset.mimeType?.trim() || "image/jpeg",
  };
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

  const asset = result.assets[0];
  return {
    fileUri: asset.uri,
    mimeType: asset.mimeType?.trim() || "image/jpeg",
  };
}
