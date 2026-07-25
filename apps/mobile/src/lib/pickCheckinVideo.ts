import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";

export const CHECKIN_VIDEO_MAX_SEC = 10;

export type PickedCheckinVideo = {
  uri: string;
  mimeType?: string | null;
  durationSec: number;
};

function durationSecFromAsset(asset: ImagePicker.ImagePickerAsset): number | null {
  const ms = asset.duration;
  if (ms == null || !Number.isFinite(ms)) return null;
  return ms / 1000;
}

function rejectIfTooLong(durationSec: number | null): boolean {
  if (durationSec == null) {
    Alert.alert(
      "Video length",
      `Pick a clip that is ${CHECKIN_VIDEO_MAX_SEC} seconds or shorter.`,
    );
    return true;
  }
  if (durationSec > CHECKIN_VIDEO_MAX_SEC + 0.35) {
    Alert.alert(
      "Video too long",
      `Check-in videos must be ${CHECKIN_VIDEO_MAX_SEC} seconds or less.`,
    );
    return true;
  }
  return false;
}

const VIDEO_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ImagePicker.MediaTypeOptions.Videos,
  videoMaxDuration: CHECKIN_VIDEO_MAX_SEC,
  quality: 0.85,
};

/** Pick a short progress video from the library (≤10s). */
export async function pickCheckinVideoFromLibrary(): Promise<PickedCheckinVideo | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Photo library",
      "Allow photo library access in Settings to attach a check-in video.",
    );
    return null;
  }
  const result = await ImagePicker.launchImageLibraryAsync(VIDEO_OPTIONS);
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset?.uri) return null;
  const durationSec = durationSecFromAsset(asset);
  if (rejectIfTooLong(durationSec)) return null;
  return {
    uri: asset.uri,
    mimeType: asset.mimeType,
    durationSec: durationSec ?? CHECKIN_VIDEO_MAX_SEC,
  };
}

/** Record a short progress video in-app (≤10s). */
export async function recordCheckinVideo(): Promise<PickedCheckinVideo | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    Alert.alert("Camera", "Allow camera access in Settings to record a check-in video.");
    return null;
  }
  const result = await ImagePicker.launchCameraAsync(VIDEO_OPTIONS);
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset?.uri) return null;
  const durationSec = durationSecFromAsset(asset);
  if (rejectIfTooLong(durationSec)) return null;
  return {
    uri: asset.uri,
    mimeType: asset.mimeType,
    durationSec: durationSec ?? CHECKIN_VIDEO_MAX_SEC,
  };
}
