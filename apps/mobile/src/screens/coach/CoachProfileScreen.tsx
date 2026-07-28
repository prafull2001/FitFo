import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  getMyProfile,
  updateMyProfile,
  uploadMyAvatar,
  type CoachFullProfile,
  type CoachProfilePatch,
  type CoachSession,
} from "../../lib/coachApi";

type Theme = ReturnType<typeof getTheme>;

interface CoachProfileScreenProps {
  session: CoachSession;
  onSignOut: () => void;
  themeMode?: ThemeMode;
}

/**
 * Coach profile / settings — edits the same record the web CoachSettingsPanel
 * does (`GET`/`PATCH /coaching/me`): identity, bio/pitch, and socials.
 */
export function CoachProfileScreen({ session, onSignOut, themeMode = "dark" }: CoachProfileScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const footerBottomPad = Math.max(insets.bottom, 8) + 92;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const savedTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [form, setForm] = useState<CoachProfilePatch>({});
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);

  const set = (key: keyof CoachProfilePatch, value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const p = await getMyProfile(session.token);
      setForm(seedForm(p));
      setPhotoUrl(p.photo_url ?? null);
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t load your profile.");
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => clearTimeout(savedTimeout.current), []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await updateMyProfile(session.token, normalize(form));
      setSaved(true);
      clearTimeout(savedTimeout.current);
      savedTimeout.current = setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t save your changes.");
    } finally {
      setSaving(false);
    }
  };

  const pickAvatar = () => {
    Alert.alert("Profile photo", undefined, [
      {
        text: "Photo library",
        onPress: () => void chooseAvatar("library"),
      },
      {
        text: "Camera",
        onPress: () => void chooseAvatar("camera"),
      },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const chooseAvatar = async (source: "library" | "camera") => {
    const permission =
      source === "camera"
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        source === "camera" ? "Camera" : "Photo library",
        `Allow ${source === "camera" ? "camera" : "photo library"} access in Settings to update your profile photo.`,
      );
      return;
    }

    const result =
      source === "camera"
        ? await ImagePicker.launchCameraAsync({
            allowsEditing: true,
            aspect: [1, 1],
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 0.85,
          })
        : await ImagePicker.launchImageLibraryAsync({
            allowsEditing: true,
            aspect: [1, 1],
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 0.85,
          });

    const asset = result.canceled ? undefined : result.assets?.[0];
    if (!asset?.uri) return;

    setAvatarBusy(true);
    setError(null);
    try {
      const updated = await uploadMyAvatar(session.token, {
        uri: asset.uri,
        mimeType: asset.mimeType,
      });
      setPhotoUrl(updated.photo_url ?? null);
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t upload your photo.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const displayName = form.name?.trim() || form.brand_name?.trim() || "Coach";
  const initials = profileInitials(displayName);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.header}>
        <Text style={styles.title}>Profile</Text>
        <Pressable
          accessibilityLabel="Log out"
          accessibilityRole="button"
          onPress={onSignOut}
          style={({ pressed }) => [styles.signOutBtn, pressed ? styles.pressed : null]}
        >
          <Ionicons color="#FF6B6B" name="log-out-outline" size={18} />
          <Text style={styles.signOutText}>Log out</Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <ProfilePhoto
            busy={avatarBusy}
            handle={form.handle}
            initials={initials}
            name={displayName}
            onPress={pickAvatar}
            photoUrl={photoUrl}
            theme={theme}
          />

          <Section defaultOpen icon="person" title="Identity" theme={theme}>
            <Field label="Name" value={form.name} onChange={(v) => set("name", v)} theme={theme} />
            <Field label="Brand" value={form.brand_name} onChange={(v) => set("brand_name", v)} theme={theme} />
            <Field
              label="Handle"
              value={form.handle}
              onChange={(v) => set("handle", v.replace(/[^a-z0-9_]/gi, "").toLowerCase())}
              autoCapitalize="none"
              prefix="@"
              theme={theme}
            />
            <Field
              label="Email"
              value={form.email}
              onChange={(v) => set("email", v)}
              keyboardType="email-address"
              autoCapitalize="none"
              theme={theme}
            />
          </Section>

          <Section icon="sparkles" title="Pitch" theme={theme}>
            <Field label="One-liner" value={form.pitch} onChange={(v) => set("pitch", v)} theme={theme} />
            <Field label="Bio" value={form.bio} onChange={(v) => set("bio", v)} multiline theme={theme} />
            <Field label="Proof" value={form.proof_line} onChange={(v) => set("proof_line", v)} theme={theme} />
          </Section>

          <Section icon="link" title="Links" theme={theme}>
            <Field label="Instagram" value={form.instagram_url} onChange={(v) => set("instagram_url", v)} autoCapitalize="none" theme={theme} />
            <Field label="TikTok" value={form.tiktok_url} onChange={(v) => set("tiktok_url", v)} autoCapitalize="none" theme={theme} />
            <Field label="YouTube" value={form.youtube_url} onChange={(v) => set("youtube_url", v)} autoCapitalize="none" theme={theme} />
            <Field label="Website" value={form.website_url} onChange={(v) => set("website_url", v)} autoCapitalize="none" theme={theme} />
          </Section>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}
        </ScrollView>
      )}

      {!loading ? (
        <View style={[styles.footer, { marginBottom: footerBottomPad }]}>
          <Pressable
            disabled={saving}
            onPress={save}
            style={({ pressed }) => [
              styles.saveBtn,
              saving ? styles.saveBtnDisabled : null,
              pressed ? styles.pressed : null,
            ]}
          >
            {saving ? (
              <ActivityIndicator color={theme.colors.background} size="small" />
            ) : (
              <>
                <Ionicons
                  color={theme.colors.background}
                  name={saved ? "checkmark" : "save-outline"}
                  size={18}
                />
                <Text style={styles.saveBtnText}>{saved ? "Saved" : "Save"}</Text>
              </>
            )}
          </Pressable>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

function profileInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function ProfilePhoto({
  photoUrl,
  initials,
  name,
  handle,
  busy,
  onPress,
  theme,
}: {
  photoUrl: string | null;
  initials: string;
  name: string;
  handle?: string;
  busy: boolean;
  onPress: () => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const handleLabel = handle?.trim() ? `@${handle.replace(/^@/, "")}` : null;

  return (
    <View style={styles.photoCard}>
      <Pressable
        accessibilityLabel="Change profile photo"
        accessibilityRole="button"
        disabled={busy}
        onPress={onPress}
        style={({ pressed }) => [styles.photoTap, pressed && !busy ? styles.pressed : null]}
      >
        <View style={styles.photoWrap}>
          <View style={styles.photoRing}>
            <View style={styles.photoInner}>
              {photoUrl ? (
                <Image source={{ uri: photoUrl }} style={styles.photoImage} />
              ) : (
                <View style={styles.photoFallback}>
                  <Text style={styles.photoInitials}>{initials}</Text>
                </View>
              )}
              {busy ? (
                <View style={styles.photoOverlay}>
                  <ActivityIndicator color={theme.colors.primary} size="small" />
                </View>
              ) : null}
            </View>
          </View>
          {!busy ? (
            <View style={styles.cameraBadge}>
              <Ionicons color={theme.colors.background} name="camera" size={14} />
            </View>
          ) : null}
        </View>
      </Pressable>

      <View style={styles.photoMeta}>
        <Text numberOfLines={1} style={styles.photoName}>
          {name}
        </Text>
        {handleLabel ? (
          <Text numberOfLines={1} style={styles.photoHandle}>
            {handleLabel}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function seedForm(p: CoachFullProfile): CoachProfilePatch {
  return {
    name: p.name ?? "",
    brand_name: p.brand_name ?? "",
    handle: (p.handle ?? "").replace(/^@/, ""),
    email: p.email ?? "",
    bio: p.bio ?? "",
    pitch: p.pitch ?? "",
    proof_line: p.proof_line ?? "",
    instagram_url: p.instagram_url ?? "",
    tiktok_url: p.tiktok_url ?? "",
    youtube_url: p.youtube_url ?? "",
    website_url: p.website_url ?? "",
  };
}

/** Trim and drop empty strings so we only PATCH fields the coach actually set. */
function normalize(form: CoachProfilePatch): CoachProfilePatch {
  const out: CoachProfilePatch = {};
  (Object.keys(form) as (keyof CoachProfilePatch)[]).forEach((key) => {
    const v = form[key];
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed) (out as Record<string, unknown>)[key] = trimmed;
    } else if (v != null) {
      (out as Record<string, unknown>)[key] = v;
    }
  });
  return out;
}

function Section({
  title,
  icon,
  children,
  theme,
  defaultOpen = false,
}: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  children: React.ReactNode;
  theme: Theme;
  defaultOpen?: boolean;
}) {
  const styles = createStyles(theme);
  const [open, setOpen] = useState(defaultOpen);

  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        style={({ pressed }) => [styles.sectionHeader, pressed ? styles.pressed : null]}
      >
        <View style={styles.sectionIcon}>
          <Ionicons color={theme.colors.primary} name={icon} size={14} />
        </View>
        <Text style={styles.sectionTitle}>{title}</Text>
        <Ionicons
          color={theme.colors.textMuted}
          name={open ? "chevron-up" : "chevron-down"}
          size={18}
        />
      </Pressable>
      {open ? <View style={styles.sectionBody}>{children}</View> : null}
    </View>
  );
}

function Field({
  label,
  value,
  onChange,
  theme,
  multiline,
  prefix,
  keyboardType,
  autoCapitalize,
}: {
  label: string;
  value?: string;
  onChange: (v: string) => void;
  theme: Theme;
  multiline?: boolean;
  prefix?: string;
  keyboardType?: "default" | "email-address";
  autoCapitalize?: "none" | "sentences";
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.inputShell}>
        {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
        <TextInput
          autoCapitalize={autoCapitalize ?? "sentences"}
          autoCorrect={!multiline}
          keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
          keyboardType={keyboardType ?? "default"}
          multiline={multiline}
          onChangeText={onChange}
          placeholderTextColor={theme.colors.textMuted}
          style={[styles.input, multiline ? styles.inputMultiline : null]}
          value={value ?? ""}
        />
      </View>
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors, mode } = theme;
  const photoRingColor =
    mode === "dark" ? "rgba(255, 111, 34, 0.35)" : "rgba(71, 88, 240, 0.22)";
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingBottom: 8,
      paddingHorizontal: 20,
      paddingTop: 4,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 26,
      letterSpacing: -0.5,
    },
    signOutBtn: {
      alignItems: "center",
      backgroundColor: "rgba(255, 107, 107, 0.12)",
      borderColor: "rgba(255, 107, 107, 0.35)",
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: "row",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    signOutText: {
      color: "#FF6B6B",
      fontFamily: F.bold,
      fontSize: 13,
    },
    centered: { alignItems: "center", flex: 1, justifyContent: "center" },
    scroll: { gap: 22, paddingBottom: 12, paddingHorizontal: 20, paddingTop: 8 },
    photoCard: {
      alignItems: "center",
      gap: 12,
      paddingVertical: 8,
    },
    photoTap: { alignItems: "center" },
    photoWrap: {
      position: "relative",
    },
    photoRing: {
      borderColor: photoRingColor,
      borderRadius: 52,
      borderWidth: 2,
      padding: 3,
    },
    photoInner: {
      borderRadius: 46,
      height: 92,
      overflow: "hidden",
      position: "relative",
      width: 92,
    },
    photoImage: { height: "100%", width: "100%" },
    photoFallback: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      height: "100%",
      justifyContent: "center",
      width: "100%",
    },
    photoInitials: {
      color: colors.primary,
      fontFamily: F.display,
      fontSize: 24,
      letterSpacing: 0.8,
    },
    photoOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      backgroundColor: colors.overlay,
      justifyContent: "center",
    },
    cameraBadge: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderColor: colors.background,
      borderRadius: 14,
      borderWidth: 2,
      bottom: 2,
      height: 30,
      justifyContent: "center",
      position: "absolute",
      right: 2,
      width: 30,
    },
    photoMeta: { alignItems: "center", gap: 2, maxWidth: "100%" },
    photoName: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 22,
      letterSpacing: -0.4,
      textAlign: "center",
    },
    photoHandle: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      textAlign: "center",
    },
    section: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 18,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: "hidden",
    },
    sectionHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    sectionIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 9,
      height: 26,
      justifyContent: "center",
      width: 26,
    },
    sectionTitle: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 16,
    },
    sectionBody: {
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      gap: 10,
      paddingBottom: 14,
      paddingHorizontal: 14,
      paddingTop: 12,
    },
    field: { gap: 6 },
    fieldLabel: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      paddingHorizontal: 2,
    },
    inputShell: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      paddingHorizontal: 14,
    },
    prefix: { color: colors.textMuted, fontFamily: F.medium, fontSize: 15 },
    input: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 48,
      paddingVertical: 12,
    },
    inputMultiline: { minHeight: 96, textAlignVertical: "top" },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 14 },
    footer: {
      backgroundColor: colors.background,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    saveBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 16,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 52,
    },
    saveBtnDisabled: { opacity: 0.5 },
    saveBtnText: { color: colors.background, fontFamily: F.bold, fontSize: 16 },
    pressed: { opacity: 0.88 },
  });
}
