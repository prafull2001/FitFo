import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";

import type { ProgramPhotoImportFile } from "./coachApi";

/** Keep in sync with the API cap in coaching_coach._IMPORT_MAX_FILES. */
export const MAX_PROGRAM_PLAN_PHOTOS = 12;

async function ensurePhotoLibraryPermission(): Promise<boolean> {
  const current = await ImagePicker.getMediaLibraryPermissionsAsync();
  if (current.granted) return true;
  const next = await ImagePicker.requestMediaLibraryPermissionsAsync();
  return next.granted;
}

/**
 * Let the coach pick one or more screenshots/photos of a training plan to import.
 * Returns the assets shaped for `importProgramFromPhotos`, or `null` if cancelled.
 */
export async function pickProgramPlanPhotos(): Promise<ProgramPhotoImportFile[] | null> {
  const granted = await ensurePhotoLibraryPermission();
  if (!granted) {
    Alert.alert(
      "Photos access needed",
      "Allow photo library access to import a plan from screenshots.",
    );
    return null;
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    quality: 0.92,
    allowsEditing: false,
    allowsMultipleSelection: true,
    selectionLimit: MAX_PROGRAM_PLAN_PHOTOS,
    orderedSelection: true,
  });

  if (result.canceled || !result.assets?.length) return null;

  return result.assets.slice(0, MAX_PROGRAM_PLAN_PHOTOS).map((asset) => ({
    uri: asset.uri,
    mimeType: asset.mimeType ?? "image/jpeg",
    name: asset.fileName ?? null,
  }));
}
