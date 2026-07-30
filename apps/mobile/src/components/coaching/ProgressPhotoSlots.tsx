import { Image, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { pickPostPhotoFromLibrary } from "../../lib/pickPostPhoto";
import { getTheme, type ThemeMode } from "../../theme";

export type ProgressPhotoAngle = "front" | "side" | "back";

export type AngledPickedPhoto = {
  angle: ProgressPhotoAngle;
  uri: string;
  mimeType?: string | null;
  remote?: boolean;
};

export const PROGRESS_PHOTO_ANGLES: ProgressPhotoAngle[] = ["front", "side", "back"];

const ANGLE_LABELS: Record<ProgressPhotoAngle, string> = {
  front: "Front",
  side: "Side",
  back: "Back",
};

export function allProgressPhotosFilled(
  photos: Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null | undefined>>,
): boolean {
  return PROGRESS_PHOTO_ANGLES.every((angle) => Boolean(photos[angle]?.uri));
}

/** Intake requires front; side and back stay optional. */
export function hasFrontProgressPhoto(
  photos: Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null | undefined>>,
): boolean {
  return Boolean(photos.front?.uri);
}

export function angledPhotosList(
  photos: Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null | undefined>>,
): AngledPickedPhoto[] {
  return PROGRESS_PHOTO_ANGLES.map((angle) => photos[angle]).filter(
    (photo): photo is AngledPickedPhoto => Boolean(photo?.uri),
  );
}

type ProgressPhotoSlotsProps = {
  photos: Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null | undefined>>;
  onChange: (
    next: Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null | undefined>>,
  ) => void;
  themeMode: ThemeMode;
  hint?: string;
  disabled?: boolean;
};

export function ProgressPhotoSlots({
  photos,
  onChange,
  themeMode,
  hint,
  disabled,
}: ProgressPhotoSlotsProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(themeMode);

  const pickForAngle = async (angle: ProgressPhotoAngle) => {
    if (disabled) return;
    const picked = await pickPostPhotoFromLibrary();
    if (!picked) return;
    onChange({
      ...photos,
      [angle]: { angle, uri: picked.uri, mimeType: picked.mimeType, remote: false },
    });
  };

  const clearAngle = (angle: ProgressPhotoAngle) => {
    if (disabled) return;
    onChange({ ...photos, [angle]: null });
  };

  return (
    <View style={styles.wrap}>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <View style={styles.row}>
        {PROGRESS_PHOTO_ANGLES.map((angle) => {
          const photo = photos[angle];
          return (
            <View key={angle} style={styles.slotCol}>
              <Pressable
                disabled={disabled}
                onPress={() => void pickForAngle(angle)}
                style={[styles.slot, photo ? styles.slotFilled : null]}
                accessibilityRole="button"
                accessibilityLabel={`${ANGLE_LABELS[angle]} progress photo`}
              >
                {photo?.uri ? (
                  <Image source={{ uri: photo.uri }} style={styles.img} />
                ) : (
                  <View style={styles.empty}>
                    <Ionicons name="camera-outline" size={22} color={theme.colors.primary} />
                    <Text style={styles.addText}>Add</Text>
                  </View>
                )}
                {photo?.uri ? (
                  <Pressable
                    disabled={disabled}
                    onPress={() => clearAngle(angle)}
                    style={styles.remove}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${ANGLE_LABELS[angle]} photo`}
                  >
                    <Ionicons name="close" size={14} color="#fff" />
                  </Pressable>
                ) : null}
              </Pressable>
              <Text style={styles.label}>{ANGLE_LABELS[angle]}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    wrap: { gap: 12 },
    hint: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
    },
    row: { flexDirection: "row", gap: 10 },
    slotCol: { flex: 1, alignItems: "center", gap: 8 },
    slot: {
      width: "100%",
      aspectRatio: 3 / 4,
      borderRadius: 14,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: c.border,
      overflow: "hidden",
      backgroundColor: c.surface,
    },
    slotFilled: {
      borderStyle: "solid",
      borderColor: c.borderSoft,
    },
    empty: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    addText: { fontFamily: F.semiBold, fontSize: 12, color: c.primary },
    img: { width: "100%", height: "100%" },
    remove: {
      position: "absolute",
      top: 6,
      right: 6,
      width: 22,
      height: 22,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.6)",
      alignItems: "center",
      justifyContent: "center",
    },
    label: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: c.textPrimary,
    },
  });
}
