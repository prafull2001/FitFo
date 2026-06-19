import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { pickPostPhotoFromLibrary, type PickedPostPhoto } from "../../lib/pickPostPhoto";
import type { WorkoutPostStats } from "../../types";
import { getTheme, type ThemeMode } from "../../theme";

const MAX_CAPTION = 500;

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
  themeMode?: ThemeMode;
}

/** Compose a workout post: caption + optional photo. Upload/persist happens in the parent. */
export function PostComposerModal({
  visible,
  onClose,
  onSubmit,
  isSaving = false,
  stats = null,
  themeMode = "dark",
}: PostComposerModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [caption, setCaption] = useState("");
  const [photo, setPhoto] = useState<PickedPostPhoto | null>(null);

  useEffect(() => {
    if (visible) {
      setCaption("");
      setPhoto(null);
    }
  }, [visible]);

  const canPost = (caption.trim().length > 0 || photo !== null) && !isSaving;

  const handlePickPhoto = async () => {
    if (isSaving) return;
    const picked = await pickPostPhotoFromLibrary();
    if (picked) {
      setPhoto(picked);
    }
  };

  const handlePost = () => {
    if (!canPost) return;
    onSubmit({ caption: caption.trim(), photo });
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
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.sheetWrap}
        >
          <View style={styles.sheet}>
            <View style={styles.handle} />
            <View style={styles.headerRow}>
              <Pressable disabled={isSaving} hitSlop={8} onPress={onClose}>
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Text style={styles.title}>New post</Text>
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

            <TextInput
              editable={!isSaving}
              maxLength={MAX_CAPTION}
              multiline
              onChangeText={setCaption}
              placeholder="How did it go? Share a quick update…"
              placeholderTextColor={theme.colors.textMuted}
              selectionColor={theme.colors.primary}
              style={styles.input}
              value={caption}
            />

            {photo ? (
              <View style={styles.photoWrap}>
                <Image
                  resizeMode="cover"
                  source={{ uri: photo.uri }}
                  style={styles.photo}
                />
                <Pressable
                  accessibilityLabel="Remove photo"
                  disabled={isSaving}
                  hitSlop={8}
                  onPress={() => setPhoto(null)}
                  style={styles.removePhoto}
                >
                  <Ionicons color="#FFFFFF" name="close" size={16} />
                </Pressable>
              </View>
            ) : (
              <Pressable
                disabled={isSaving}
                onPress={handlePickPhoto}
                style={styles.addPhotoButton}
              >
                <Ionicons color={theme.colors.primary} name="image-outline" size={20} />
                <Text style={styles.addPhotoText}>Add a photo</Text>
              </Pressable>
            )}
          </View>
        </KeyboardAvoidingView>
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
    input: {
      minHeight: 96,
      maxHeight: 200,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: theme.colors.textPrimary,
      fontSize: 16,
      lineHeight: 22,
      fontFamily: "satoshi",
      textAlignVertical: "top",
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
    removePhoto: {
      position: "absolute",
      top: 10,
      right: 10,
      width: 30,
      height: 30,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0,0,0,0.6)",
    },
    addPhotoButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      minHeight: 52,
      borderRadius: 16,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
    },
    addPhotoText: {
      color: theme.colors.primary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
