import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { VideoView, useVideoPlayer } from "expo-video";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  CHECKIN_VIDEO_MAX_SEC,
  pickCheckinVideoFromLibrary,
  recordCheckinVideo,
  type PickedCheckinVideo,
} from "../../lib/pickCheckinVideo";
import { getTheme, type ThemeMode } from "../../theme";

export type CheckinVideoValue = PickedCheckinVideo & {
  remote?: boolean;
};

type CheckInVideoSlotProps = {
  value: CheckinVideoValue | null;
  onChange: (next: CheckinVideoValue | null) => void;
  themeMode: ThemeMode;
  disabled?: boolean;
};

function CheckInVideoPreview({
  uri,
  style,
}: {
  uri: string;
  style: StyleProp<ViewStyle>;
}) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = true;
  });
  return (
    <VideoView
      player={player}
      style={style}
      nativeControls
      contentFit="contain"
    />
  );
}

export function CheckInVideoSlot({
  value,
  onChange,
  themeMode,
  disabled,
}: CheckInVideoSlotProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(themeMode);

  const attach = async (source: "library" | "camera") => {
    if (disabled) return;
    const picked =
      source === "camera"
        ? await recordCheckinVideo()
        : await pickCheckinVideoFromLibrary();
    if (!picked) return;
    onChange({ ...picked, remote: false });
  };

  return (
    <View style={styles.wrap}>
      <Text style={styles.hint}>
        Optional progress video — up to {CHECKIN_VIDEO_MAX_SEC} seconds (record or upload).
      </Text>
      {value ? (
        <View style={styles.previewWrap}>
          <CheckInVideoPreview uri={value.uri} style={styles.preview} />
          <Pressable
            disabled={disabled}
            onPress={() => onChange(null)}
            style={styles.clearBtn}
            hitSlop={8}
          >
            <Ionicons name="close-circle" size={22} color={theme.colors.textMuted} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.actions}>
          <Pressable
            disabled={disabled}
            onPress={() => void attach("camera")}
            style={styles.actionBtn}
          >
            <Ionicons name="videocam-outline" size={20} color={theme.colors.primary} />
            <Text style={styles.actionText}>Record</Text>
          </Pressable>
          <Pressable
            disabled={disabled}
            onPress={() => void attach("library")}
            style={styles.actionBtn}
          >
            <Ionicons name="folder-open-outline" size={20} color={theme.colors.primary} />
            <Text style={styles.actionText}>Upload</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function createStyles(themeMode: ThemeMode) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  return StyleSheet.create({
    wrap: { gap: 8 },
    hint: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
    },
    previewWrap: {
      position: "relative",
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: c.surfaceMuted,
    },
    preview: {
      width: "100%",
      aspectRatio: 4 / 5,
      backgroundColor: c.surfaceMuted,
    },
    clearBtn: {
      position: "absolute",
      top: 8,
      right: 8,
      backgroundColor: c.background,
      borderRadius: 999,
    },
    actions: {
      flexDirection: "row",
      gap: 10,
    },
    actionBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
    },
    actionText: {
      fontFamily: F.semibold,
      fontSize: 14,
      color: c.textPrimary,
    },
  });
}
