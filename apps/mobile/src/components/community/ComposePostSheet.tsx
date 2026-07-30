import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "../LocalizedText";
import { FitFoModal } from "../../lib/appInsets";
import {
  createCommunityPost,
  MEMBER_POST_CHANNEL,
  uploadCommunityPhoto,
  type CommunityPost,
  type PostKind,
} from "../../lib/community";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { resolveCurrentPin } from "./LocationPinSheet";

const MAX_BODY_LENGTH = 2000;
/** Counter only earns its screen space once someone is actually close to the cap. */
const COUNTER_WARNING_AT = 1800;

const KIND_OPTIONS: { key: PostKind; label: string }[] = [
  { key: "text", label: "Update" },
  { key: "progress", label: "Progress" },
  { key: "question", label: "Question" },
];

interface ComposePostSheetProps {
  visible: boolean;
  accessToken: string | null;
  themeMode?: ThemeMode;
  /** Pre-filled pin from the member's saved location, so posting is one tap. */
  defaultPlaceLabel?: string | null;
  defaultPlaceLat?: number | null;
  defaultPlaceLng?: number | null;
  onClose: () => void;
  onPosted: (post: CommunityPost) => void;
}

/**
 * Bottom-sheet composer for a member feed post — the app's main "go viral"
 * write surface. Location is opt-out rather than opt-in: when the member has
 * a saved pin it rides along by default, because posts with a place are what
 * make Nearby worth opening.
 */
export function ComposePostSheet({
  visible,
  accessToken,
  themeMode = "dark",
  defaultPlaceLabel = null,
  defaultPlaceLat = null,
  defaultPlaceLng = null,
  onClose,
  onPosted,
}: ComposePostSheetProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  const [body, setBody] = useState("");
  const [kind, setKind] = useState<PostKind>("text");
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [pinOn, setPinOn] = useState(Boolean(defaultPlaceLabel));
  const [pinLabel, setPinLabel] = useState<string | null>(defaultPlaceLabel);
  const [pinLat, setPinLat] = useState<number | null>(defaultPlaceLat);
  const [pinLng, setPinLng] = useState<number | null>(defaultPlaceLng);
  const [pinLocating, setPinLocating] = useState(false);
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset on close rather than on open — this way the sheet never flashes the
  // previous post's text/photo while it's animating away, and it comes back
  // pre-filled with whatever pin the member currently has saved.
  useEffect(() => {
    if (visible) return;
    setBody("");
    setKind("text");
    setPhotoUrl(null);
    setPhotoUploading(false);
    setPinOn(Boolean(defaultPlaceLabel));
    setPinLabel(defaultPlaceLabel);
    setPinLat(defaultPlaceLat);
    setPinLng(defaultPlaceLng);
    setPinLocating(false);
    setPinNotice(null);
    setSubmitting(false);
    setError(null);
  }, [defaultPlaceLabel, defaultPlaceLat, defaultPlaceLng, visible]);

  const pickPhoto = useCallback(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      allowsEditing: false,
      mediaTypes: ["images"],
      quality: 0.8,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (!asset?.uri) return;

    setPhotoUploading(true);
    setError(null);
    try {
      const url = await uploadCommunityPhoto(accessToken, {
        uri: asset.uri,
        mimeType: asset.mimeType,
      });
      setPhotoUrl(url);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Couldn't upload that photo.",
      );
    } finally {
      setPhotoUploading(false);
    }
  }, [accessToken]);

  const removePhoto = useCallback(() => setPhotoUrl(null), []);

  const togglePin = useCallback(async () => {
    setPinNotice(null);
    if (pinOn) {
      // Turning it off just hides it from this post — keep the resolved
      // label cached so flipping back on doesn't re-hit the device GPS.
      setPinOn(false);
      return;
    }
    if (pinLabel) {
      setPinOn(true);
      return;
    }
    setPinLocating(true);
    try {
      const resolved = await resolveCurrentPin();
      if (!resolved) {
        setPinNotice("Location permission is off — you can still post.");
        return;
      }
      setPinLabel(resolved.label);
      setPinLat(resolved.lat);
      setPinLng(resolved.lng);
      setPinOn(true);
    } finally {
      setPinLocating(false);
    }
  }, [pinLabel, pinOn]);

  const canPost = (body.trim().length > 0 || photoUrl != null) && !submitting;

  const submit = useCallback(async () => {
    if (!canPost) return;
    setSubmitting(true);
    setError(null);
    try {
      const post = await createCommunityPost(accessToken, {
        body: body.trim(),
        channel: MEMBER_POST_CHANNEL,
        kind,
        media_urls: photoUrl ? [photoUrl] : undefined,
        place: pinOn ? { label: pinLabel, lat: pinLat, lng: pinLng } : undefined,
      });
      onPosted(post);
      onClose();
    } catch (cause: unknown) {
      setError(
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Couldn't post that. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }, [accessToken, body, canPost, kind, onClose, onPosted, photoUrl, pinLat, pinLabel, pinLng, pinOn]);

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close"
          onPress={onClose}
          style={styles.dismiss}
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 14) + 6 },
          ]}
        >
          <View style={styles.handle} />

          <View style={styles.header}>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={onClose}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Text style={styles.headerTitle}>New post</Text>
            <Pressable
              accessibilityRole="button"
              disabled={!canPost}
              onPress={() => void submit()}
              style={[styles.postBtn, !canPost ? styles.postBtnDisabled : null]}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.postBtnText}>Post</Text>
              )}
            </Pressable>
          </View>

          <TextInput
            autoFocus
            maxLength={MAX_BODY_LENGTH}
            multiline
            onChangeText={setBody}
            placeholder="What did you train today?"
            placeholderTextColor={theme.colors.textMuted}
            style={styles.input}
            value={body}
          />
          {body.length > COUNTER_WARNING_AT ? (
            <Text style={styles.counter} translate={false}>
              {body.length} / {MAX_BODY_LENGTH}
            </Text>
          ) : null}

          <View style={styles.kindRow}>
            {KIND_OPTIONS.map((option) => {
              const active = option.key === kind;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  key={option.key}
                  onPress={() => setKind(option.key)}
                  style={({ pressed }) => [
                    styles.kindChip,
                    active ? styles.kindChipActive : null,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.kindChipText,
                      active ? styles.kindChipTextActive : null,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.row}>
            {photoUrl ? (
              <View style={styles.photoPreview}>
                <Image source={{ uri: photoUrl }} style={styles.photoThumb} />
                <Pressable
                  accessibilityLabel="Remove photo"
                  hitSlop={8}
                  onPress={removePhoto}
                  style={styles.photoRemove}
                >
                  <Ionicons color="#FFFFFF" name="close" size={13} />
                </Pressable>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                disabled={photoUploading}
                onPress={() => void pickPhoto()}
                style={({ pressed }) => [
                  styles.photoBtn,
                  pressed ? styles.pressed : null,
                ]}
              >
                {photoUploading ? (
                  <ActivityIndicator color={theme.colors.textSecondary} size="small" />
                ) : (
                  <Ionicons
                    color={theme.colors.textSecondary}
                    name="image-outline"
                    size={17}
                  />
                )}
                <Text style={styles.photoBtnText}>
                  {photoUploading ? "Uploading…" : "Add photo"}
                </Text>
              </Pressable>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: pinOn }}
              disabled={pinLocating}
              onPress={() => void togglePin()}
              style={({ pressed }) => [
                styles.pinChip,
                pinOn ? styles.pinChipActive : null,
                pressed ? styles.pressed : null,
              ]}
            >
              {pinLocating ? (
                <ActivityIndicator color={theme.colors.primary} size="small" />
              ) : (
                <Ionicons
                  color={pinOn ? theme.colors.primary : theme.colors.textSecondary}
                  name={pinOn ? "location" : "location-outline"}
                  size={16}
                />
              )}
              <Text
                numberOfLines={1}
                style={[styles.pinChipText, pinOn ? styles.pinChipTextActive : null]}
                translate={!pinOn}
              >
                {pinOn ? pinLabel ?? "Location" : "Add location"}
              </Text>
              {pinOn ? (
                <Ionicons color={theme.colors.primary} name="close-circle" size={14} />
              ) : null}
            </Pressable>
          </View>
          {pinNotice ? (
            <Text style={styles.pinNotice} translate={false}>
              {pinNotice}
            </Text>
          ) : null}

          {error ? (
            <Text style={styles.error} translate={false}>
              {error}
            </Text>
          ) : null}
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    dismiss: { flex: 1 },
    sheet: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: theme.radii.xlarge,
      borderTopRightRadius: theme.radii.xlarge,
      paddingHorizontal: 18,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.surfaceStrong,
      marginBottom: 10,
    },
    pressed: { opacity: 0.8 },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 14,
    },
    cancelText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 14.5,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    postBtn: {
      paddingHorizontal: 18,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      minWidth: 64,
      alignItems: "center",
    },
    postBtnDisabled: { opacity: 0.4 },
    postBtnText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 14 },
    input: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
      lineHeight: 22,
      minHeight: 110,
      textAlignVertical: "top",
    },
    counter: {
      alignSelf: "flex-end",
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11.5,
      marginTop: 4,
    },
    kindRow: { flexDirection: "row", gap: 8, marginTop: 14 },
    kindChip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
    },
    kindChipActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.coachAccentSoft,
    },
    kindChipText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
    },
    kindChipTextActive: { color: theme.colors.primary },
    row: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 },
    photoBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
    },
    photoBtnText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    photoPreview: { width: 56, height: 56 },
    photoThumb: {
      width: 56,
      height: 56,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
    },
    photoRemove: {
      position: "absolute",
      top: -6,
      right: -6,
      width: 20,
      height: 20,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.textPrimary,
    },
    // Prominent on purpose — the product goal is that most posts carry a pin.
    pinChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
      maxWidth: "70%",
    },
    pinChipActive: { backgroundColor: theme.colors.coachAccentSoft },
    pinChipText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 13,
      flexShrink: 1,
    },
    pinChipTextActive: { color: theme.colors.primary },
    pinNotice: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 8,
    },
    error: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 12.5,
      lineHeight: 18,
      marginTop: 12,
    },
  });
