import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";

export interface PickedAskChatMedia {
  uri: string;
  mimeType?: string | null;
  kind: "image" | "video";
}

const ASK_MEDIA_OPTIONS: ImagePicker.ImagePickerOptions = {
  allowsEditing: false,
  mediaTypes: ImagePicker.MediaTypeOptions.All,
  quality: 0.85,
  videoMaxDuration: 120,
};

function classifyAsset(asset: ImagePicker.ImagePickerAsset): PickedAskChatMedia | null {
  if (!asset.uri) return null;
  const mime = asset.mimeType?.trim().toLowerCase() ?? "";
  const isVideo =
    asset.type === "video" ||
    mime.startsWith("video/") ||
    asset.uri.toLowerCase().includes(".mov") ||
    asset.uri.toLowerCase().includes(".mp4");
  return {
    uri: asset.uri,
    mimeType: asset.mimeType,
    kind: isVideo ? "video" : "image",
  };
}

export async function pickAskChatMediaFromLibrary(): Promise<PickedAskChatMedia | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Photo library",
      "Allow photo library access in Settings to share progress pics or form videos.",
    );
    return null;
  }

  const result = await ImagePicker.launchImageLibraryAsync(ASK_MEDIA_OPTIONS);
  const asset = result.canceled ? undefined : result.assets?.[0];
  return asset ? classifyAsset(asset) : null;
}

export async function takeAskChatPhotoFromCamera(): Promise<PickedAskChatMedia | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    Alert.alert(
      "Camera",
      "Allow camera access in Settings to share a progress pic or form video.",
    );
    return null;
  }

  const result = await ImagePicker.launchCameraAsync({
    ...ASK_MEDIA_OPTIONS,
    mediaTypes: ImagePicker.MediaTypeOptions.All,
  });
  const asset = result.canceled ? undefined : result.assets?.[0];
  return asset ? classifyAsset(asset) : null;
}
