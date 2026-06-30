import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  getMyProfile,
  updateMyProfile,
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
 * does (`GET`/`PATCH /coaching/me`): identity, bio/pitch, socials, and the
 * "Calls" booking link + cadence note.
 */
export function CoachProfileScreen({ session, onSignOut, themeMode = "dark" }: CoachProfileScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const tabBarScrollPad = useTabBarScrollPadding();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const [form, setForm] = useState<CoachProfilePatch>({});

  const set = (key: keyof CoachProfilePatch, value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const p = await getMyProfile(session.token);
      setForm(seedForm(p));
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t load your profile.");
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await updateMyProfile(session.token, normalize(form));
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t save your changes.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={[styles.header, { paddingTop: 8 }]}>
        <View>
          <Text style={styles.title}>Profile</Text>
        </View>
        <Pressable onPress={onSignOut} hitSlop={8} style={styles.signOut}>
          <Ionicons color={theme.colors.textMuted} name="log-out-outline" size={20} />
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: tabBarScrollPad }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Section title="Identity" theme={theme}>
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
            <Field label="Email" value={form.email} onChange={(v) => set("email", v)} keyboardType="email-address" autoCapitalize="none" theme={theme} />
          </Section>

          <Section title="Pitch" theme={theme}>
            <Field label="One-liner" value={form.pitch} onChange={(v) => set("pitch", v)} theme={theme} />
            <Field label="Bio" value={form.bio} onChange={(v) => set("bio", v)} multiline theme={theme} />
            <Field label="Proof line" value={form.proof_line} onChange={(v) => set("proof_line", v)} theme={theme} />
          </Section>

          <Section title="Links" theme={theme}>
            <Field label="Instagram" value={form.instagram_url} onChange={(v) => set("instagram_url", v)} autoCapitalize="none" theme={theme} />
            <Field label="TikTok" value={form.tiktok_url} onChange={(v) => set("tiktok_url", v)} autoCapitalize="none" theme={theme} />
            <Field label="YouTube" value={form.youtube_url} onChange={(v) => set("youtube_url", v)} autoCapitalize="none" theme={theme} />
            <Field label="Website" value={form.website_url} onChange={(v) => set("website_url", v)} autoCapitalize="none" theme={theme} />
          </Section>

          <Section title="Calls" theme={theme}>
            <Field label="Booking link" value={form.calls_booking_url} onChange={(v) => set("calls_booking_url", v)} autoCapitalize="none" theme={theme} />
            <Field label="Cadence note" value={form.calls_note} onChange={(v) => set("calls_note", v)} theme={theme} />
          </Section>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}
        </ScrollView>
      )}

      {!loading ? (
        <View style={[styles.footer, { marginBottom: tabBarScrollPad }]}>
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
              <Text style={styles.saveBtnText}>{saved ? "Saved ✓" : "Save changes"}</Text>
            )}
          </Pressable>
        </View>
      ) : null}
    </KeyboardAvoidingView>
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
    calls_booking_url: p.calls_booking_url ?? "",
    calls_note: p.calls_note ?? "",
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

function Section({ title, children, theme }: { title: string; children: React.ReactNode; theme: Theme }) {
  const styles = createStyles(theme);
  return (
    <View style={styles.section}>
      <Text translate={false} style={styles.sectionLabel}>
        {title.toUpperCase()}
      </Text>
      <View style={styles.sectionBody}>{children}</View>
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
  const { colors } = theme;
  const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: {
      alignItems: "flex-start",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 22,
      paddingTop: 12,
    },
    title: { color: colors.textPrimary, fontFamily: F.display, fontSize: 30, letterSpacing: -0.6 },
    signOut: { padding: 4 },
    centered: { alignItems: "center", flex: 1, justifyContent: "center" },
    scroll: { gap: 18, paddingHorizontal: 16, paddingTop: 18 },
    section: { gap: 8 },
    sectionLabel: { color: colors.textMuted, fontFamily: MONO, fontSize: 11, letterSpacing: 1 },
    sectionBody: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      gap: 14,
      padding: 14,
    },
    field: { gap: 6 },
    fieldLabel: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 12, letterSpacing: 0.3 },
    inputShell: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 4,
      flexDirection: "row",
      paddingHorizontal: 12,
    },
    prefix: { color: colors.textMuted, fontFamily: F.medium, fontSize: 15 },
    input: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 46,
      paddingVertical: 10,
    },
    inputMultiline: { minHeight: 92, textAlignVertical: "top" },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 14 },
    footer: {
      backgroundColor: colors.background,
      borderTopColor: colors.borderSoft,
      borderTopWidth: 1,
      paddingHorizontal: 16,
      paddingTop: 12,
    },
    saveBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 4,
      justifyContent: "center",
      minHeight: 52,
    },
    saveBtnDisabled: { opacity: 0.5 },
    saveBtnText: { color: colors.background, fontFamily: F.black, fontSize: 16 },
    pressed: { opacity: 0.88 },
  });
}
