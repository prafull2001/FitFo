import { ActionSheetIOS, Alert, Platform } from "react-native";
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

async function pickFromCamera(): Promise<PickedExerciseMachinePhoto | null> {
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

async function pickFromLibrary(): Promise<PickedExerciseMachinePhoto | null> {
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

export async function pickExerciseMachinePhoto(): Promise<PickedExerciseMachinePhoto | null> {
  if (Platform.OS === "ios") {
    return new Promise((resolve) => {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: ["Take photo", "Choose from library", "Cancel"],
          cancelButtonIndex: 2,
        },
        (index) => {
          if (index === 0) {
            void pickFromCamera().then(resolve);
            return;
          }
          if (index === 1) {
            void pickFromLibrary().then(resolve);
            return;
          }
          resolve(null);
        },
      );
    });
  }

  return new Promise((resolve) => {
    Alert.alert("Scan machine", "Snap the equipment you're about to use.", [
      { text: "Take photo", onPress: () => void pickFromCamera().then(resolve) },
      { text: "Choose photo", onPress: () => void pickFromLibrary().then(resolve) },
      { text: "Cancel", style: "cancel", onPress: () => resolve(null) },
    ]);
  });
}
