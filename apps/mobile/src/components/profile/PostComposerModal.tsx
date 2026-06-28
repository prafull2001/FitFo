import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  takePostPhotoFromCamera,
  type PickedPostPhoto,
} from "../../lib/pickPostPhoto";
import type { WorkoutPostStats } from "../../types";
import { getTheme, type ThemeMode } from "../../theme";

export interface PostComposerSubmit {
  caption: string;
  photo: PickedPostPhoto | null;
}

interface PostComposerModalProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (input: PostComposerSubmit) => void;
  isSaving?: boolean;
  /** Stats from the workout being posted, shown as a preview. */
  stats?: WorkoutPostStats | null;
  /** A photo already chosen for a story can be reused for a profile post. */
  initialPhotoUri?: string | null;
  themeMode?: ThemeMode;
}

/** Compose a workout post with a required camera photo. Upload/persist happens in the parent. */
export function PostComposerModal({
  visible,
  onClose,
  onSubmit,
  isSaving = false,
  stats = null,
  initialPhotoUri = null,
  themeMode = "dark",
}: PostComposerModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();

  const [photo, setPhoto] = useState<PickedPostPhoto | null>(null);
  const [isOpeningCamera, setIsOpeningCamera] = useState(false);
  const autoCameraLaunchedRef = useRef(false);

  const handleTakePhoto = useCallback(async () => {
    if (isSaving || isOpeningCamera) return;
    setIsOpeningCamera(true);
    try {
      const picked = await takePostPhotoFromCamera();
      if (picked) {
        setPhoto(picked);
      }
    } finally {
      setIsOpeningCamera(false);
    }
  }, [isOpeningCamera, isSaving]);

  useEffect(() => {
    if (!visible) {
      setPhoto(null);
      setIsOpeningCamera(false);
      autoCameraLaunchedRef.current = false;
      return;
    }

    if (initialPhotoUri) {
      setPhoto({ uri: initialPhotoUri });
      autoCameraLaunchedRef.current = true;
      return;
    }

    if (autoCameraLaunchedRef.current) {
      return;
    }
    autoCameraLaunchedRef.current = true;
    void handleTakePhoto();
  }, [handleTakePhoto, initialPhotoUri, visible]);

  const canPost = photo !== null && !isSaving && !isOpeningCamera;

  const handlePost = () => {
    if (!canPost || !photo) return;
    onSubmit({ caption: "", photo });
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={() => {
        if (!isSaving) onClose();
      }}
      transparent
      visible={visible}
    >
      <View style={styles.outer}>
        <Pressable
          disabled={isSaving}
          onPress={onClose}
          style={styles.backdrop}
        />
        <View style={styles.sheetWrap}>
          <View
            style={[
              styles.sheet,
              Platform.OS === "android"
                ? { paddingBottom: 32 + insets.bottom }
                : null,
            ]}
          >
            <View style={styles.handle} />
            <View style={styles.headerRow}>
              <Pressable disabled={isSaving} hitSlop={8} onPress={onClose}>
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Text style={styles.title}>Post photo</Text>
              <Pressable
                disabled={!canPost}
                hitSlop={8}
                onPress={handlePost}
                style={[styles.postButton, !canPost ? styles.postButtonDisabled : null]}
              >
                {isSaving ? (
                  <ActivityIndicator color={theme.colors.surface} size="small" />
                ) : (
                  <Text style={styles.postButtonText}>Post</Text>
                )}
              </Pressable>
            </View>

            {stats?.title ? (
              <View style={styles.statsPreview}>
                <Ionicons color={theme.colors.primary} name="barbell" size={14} />
                <Text style={styles.statsTitle} numberOfLines={1}>
                  {stats.title}
                </Text>
                {stats.durationMin ? (
                  <Text style={styles.statsMeta}>{stats.durationMin} min</Text>
                ) : null}
              </View>
            ) : null}

            {photo ? (
              <View style={styles.photoWrap}>
                <Image
                  resizeMode="cover"
                  source={{ uri: photo.uri }}
                  style={styles.photo}
                />
                <Pressable
                  accessibilityLabel="Retake photo"
                  disabled={isSaving || isOpeningCamera}
                  hitSlop={8}
                  onPress={() => {
                    void handleTakePhoto();
                  }}
                  style={styles.retakePhoto}
                >
                  <Ionicons color="#FFFFFF" name="camera-outline" size={16} />
                  <Text style={styles.retakePhotoText}>Retake</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                disabled={isSaving || isOpeningCamera}
                onPress={() => {
                  void handleTakePhoto();
                }}
                style={styles.takePhotoButton}
              >
                {isOpeningCamera ? (
                  <ActivityIndicator color={theme.colors.primary} size="small" />
                ) : (
                  <Ionicons color={theme.colors.primary} name="camera-outline" size={24} />
                )}
                <Text style={styles.takePhotoTitle}>
                  {isOpeningCamera ? "Opening camera…" : "Take a photo to post"}
                </Text>
                <Text style={styles.takePhotoHint}>
                  A photo is required to share on your profile.
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    outer: {
      flex: 1,
      justifyContent: "flex-end",
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    sheetWrap: {
      width: "100%",
    },
    sheet: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: 26,
      borderTopRightRadius: 26,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 32,
      gap: 14,
    },
    handle: {
      alignSelf: "center",
      width: 40,
      height: 5,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 4,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    cancelText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    postButton: {
      minWidth: 64,
      minHeight: 36,
      paddingHorizontal: 16,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    postButtonDisabled: {
      opacity: 0.45,
    },
    postButtonText: {
      color: theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statsPreview: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
    },
    statsTitle: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    statsMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    photoWrap: {
      position: "relative",
    },
    photo: {
      width: "100%",
      aspectRatio: 4 / 5,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
    },
    retakePhoto: {
      position: "absolute",
      top: 10,
      right: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.6)",
    },
    retakePhotoText: {
      color: "#FFFFFF",
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    takePhotoButton: {
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      minHeight: 220,
      borderRadius: 18,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.28)"
          : theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 24,
    },
    takePhotoTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    takePhotoHint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
  });
