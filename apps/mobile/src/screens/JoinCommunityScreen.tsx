import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ApiError,
  getCoachClaimPreview,
  previewLaunchCommunityCode,
  saveProfileEmail,
  type CoachClaimPreview,
} from "../lib/api";
import {
  emailSaveErrorMessage,
  hasRealEmail,
  isValidEmailInput,
} from "../lib/profileEmail";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";

interface JoinCommunityScreenProps {
  accessToken: string | null;
  userEmail?: string | null;
  onEmailSaved?: (email: string) => void;
  error?: string | null;
  isSubmitting?: boolean;
  onClaim: (code: string) => void;
  onSkip: () => void;
  themeMode?: ThemeMode;
}

type PreviewState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "found"; coach: NonNullable<CoachClaimPreview["coach"]> }
  | { status: "notfound" }
  | { status: "claimed" }
  | { status: "error" };

/** Access codes are uppercase, no spaces/dashes (e.g. "ABCD2345"). */
function normalizeCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 16);
}

const isNotFound = (e: unknown): boolean =>
  (e instanceof ApiError && e.status === 404) ||
  (e instanceof Error && e.message.includes("invalid_code"));

const isAlreadyClaimed = (e: unknown): boolean =>
  e instanceof ApiError && e.status === 409;

/**
 * Resolve a code to a preview state. Tries a coach claim code first, then falls
 * back to a 2:1 launch community access code (e.g. "JN-XXXXXX") so launch
 * buyers can redeem the code from their receipt in this same field.
 */
async function resolvePreview(
  accessToken: string,
  code: string,
): Promise<PreviewState> {
  try {
    const res = await getCoachClaimPreview(accessToken, code);
    if (res.already_claimed_by_me) {
      return { status: "claimed" };
    }
    if (res.coach) {
      return { status: "found", coach: res.coach };
    }
    // Not a coach claim code — fall through to the launch community lookup.
  } catch (e) {
    if (!isNotFound(e)) {
      return { status: "error" };
    }
  }

  try {
    const launch = await previewLaunchCommunityCode(accessToken, code);
    if (launch.already_claimed_by_me) {
      return { status: "claimed" };
    }
    const coach = launch.coach ?? {
      id: "launch-community",
      name: launch.community_name,
      handle: null,
      brand_name: launch.community_name,
      photo_url: null,
      bio: null,
    };
    return { status: "found", coach };
  } catch (e) {
    if (isAlreadyClaimed(e)) {
      return { status: "claimed" };
    }
    return isNotFound(e) ? { status: "notfound" } : { status: "error" };
  }
}

export function JoinCommunityScreen({
  accessToken,
  userEmail = null,
  onEmailSaved,
  error,
  isSubmitting = false,
  onClaim,
  onSkip,
  themeMode = "dark",
}: JoinCommunityScreenProps) {
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(8);
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [code, setCode] = useState("");
  const [emailDraft, setEmailDraft] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [preview, setPreview] = useState<PreviewState>({ status: "idle" });

  const cleanCode = useMemo(() => normalizeCode(code), [code]);
  const needsEmail = !hasRealEmail(userEmail);
  const canSubmit =
    cleanCode.length >= 4 &&
    preview.status === "found" &&
    !isSubmitting &&
    !savingEmail &&
    (!needsEmail || isValidEmailInput(emailDraft));

  // Debounced preview lookup so the user sees who they're joining before claim.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    if (!accessToken || cleanCode.length < 4) {
      setPreview({ status: "idle" });
      return;
    }
    setPreview({ status: "checking" });
    let cancelled = false;
    debounceRef.current = setTimeout(() => {
      void resolvePreview(accessToken, cleanCode).then((next) => {
        if (!cancelled) {
          setPreview(next);
        }
      });
    }, 350);
    return () => {
      cancelled = true;
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [accessToken, cleanCode]);

  const coachName = (coach: NonNullable<CoachClaimPreview["coach"]>) =>
    coach.brand_name || coach.name || "your coach";

  const handleSubmit = () => {
    void (async () => {
      if (!canSubmit || !accessToken) {
        return;
      }
      if (needsEmail) {
        const cleanEmail = emailDraft.trim().toLowerCase();
        if (!isValidEmailInput(cleanEmail)) {
          return;
        }
        setSavingEmail(true);
        setEmailError(null);
        try {
          await saveProfileEmail(accessToken, { email: cleanEmail });
          onEmailSaved?.(cleanEmail);
        } catch (cause: unknown) {
          setEmailError(emailSaveErrorMessage(cause));
          return;
        } finally {
          setSavingEmail(false);
        }
      }
      onClaim(cleanCode);
    })();
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.root}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: topInset,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topBar}>
          <View style={styles.topBarSpacer} />
          <Pressable
            accessibilityLabel="Skip joining a community"
            accessibilityRole="button"
            disabled={isSubmitting}
            onPress={onSkip}
            style={({ pressed }) => [
              styles.topSkipButton,
              isSubmitting && styles.topSkipButtonDisabled,
              pressed && styles.topSkipButtonPressed,
            ]}
          >
            <Text style={styles.topSkipButtonText}>Skip</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
        <View style={styles.iconShell}>
          <Ionicons color={theme.colors.primary} name="people" size={28} />
        </View>
        <Text style={styles.title}>Join your community</Text>
        <Text style={styles.subtitle}>
          Enter the access code your coach sent you to unlock your coaching and start
          training together.
        </Text>

        {needsEmail ? (
          <>
            <Text style={styles.emailHint}>
              Add your email so group chat can connect your account.
            </Text>
            <View style={styles.inputShell}>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isSubmitting && !savingEmail}
                keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                keyboardType="email-address"
                onChangeText={setEmailDraft}
                placeholder="you@example.com"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.input}
                textContentType="emailAddress"
                value={emailDraft}
              />
            </View>
            {emailError ? <Text style={styles.emailError}>{emailError}</Text> : null}
          </>
        ) : null}

        <View style={styles.inputShell}>
          <TextInput
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!isSubmitting}
            keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
            onChangeText={(v) => setCode(normalizeCode(v))}
            onSubmitEditing={handleSubmit}
            placeholder="Access code"
            placeholderTextColor={theme.colors.textMuted}
            returnKeyType="done"
            style={styles.input}
            textAlignVertical="center"
            value={cleanCode}
          />
        </View>

        {preview.status === "checking" ? (
          <View style={styles.previewRow}>
            <ActivityIndicator color={theme.colors.textMuted} size="small" />
            <Text style={styles.hint}>Looking up your code…</Text>
          </View>
        ) : preview.status === "found" ? (
          <View style={styles.coachCard}>
            {preview.coach.photo_url ? (
              <Image source={{ uri: preview.coach.photo_url }} style={styles.coachAvatar} />
            ) : (
              <View style={[styles.coachAvatar, styles.coachAvatarFallback]}>
                <Text style={styles.coachAvatarInitial}>
                  {coachName(preview.coach).charAt(0).toUpperCase()}
                </Text>
              </View>
            )}
            <View style={styles.coachCopy}>
              <Text style={styles.coachJoining}>You&apos;re joining</Text>
              <Text style={styles.coachName} numberOfLines={1}>
                {coachName(preview.coach)}
              </Text>
            </View>
            <Ionicons color={theme.colors.success} name="checkmark-circle" size={22} />
          </View>
        ) : preview.status === "claimed" ? (
          <Text style={[styles.hint, styles.hintValid]}>
            You&apos;re already in this community.
          </Text>
        ) : preview.status === "notfound" ? (
          <Text style={[styles.hint, styles.hintError]}>
            We couldn&apos;t find that code. Double-check the code your coach sent you.
          </Text>
        ) : preview.status === "error" ? (
          <Text style={[styles.hint, styles.hintError]}>
            Couldn&apos;t check that right now. Try again.
          </Text>
        ) : (
          <Text style={styles.hint}>Your coach DMs you this code when you sign up.</Text>
        )}

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.primaryButton,
            !canSubmit && styles.primaryButtonDisabled,
            pressed && styles.primaryButtonPressed,
          ]}
        >
          {isSubmitting || savingEmail ? (
            <ActivityIndicator color={theme.colors.surface} size="small" />
          ) : (
            <View style={styles.primaryButtonContent}>
              <Text numberOfLines={1} style={styles.primaryButtonText}>
                Join community
              </Text>
              <Ionicons color={theme.colors.surface} name="arrow-forward" size={18} />
            </View>
          )}
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={isSubmitting}
          onPress={onSkip}
          style={({ pressed }) => [
            styles.secondaryButton,
            isSubmitting && styles.secondaryButtonDisabled,
            pressed && styles.secondaryButtonPressed,
          ]}
        >
          <View style={styles.secondaryButtonContent}>
            <Ionicons color={theme.colors.textPrimary} name="time-outline" size={18} />
            <Text style={styles.secondaryButtonText}>I don&apos;t have a code yet</Text>
          </View>
        </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    topBar: {
      alignItems: "center",
      flexDirection: "row",
      marginBottom: 12,
      minHeight: 42,
    },
    topBarSpacer: {
      flex: 1,
    },
    topSkipButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      minHeight: 42,
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    topSkipButtonDisabled: {
      opacity: 0.5,
    },
    topSkipButtonPressed: {
      opacity: 0.72,
    },
    topSkipButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    card: {
      alignSelf: "stretch",
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
      padding: 24,
      gap: 14,
      maxWidth: "100%",
      width: "100%",
      ...theme.shadows.card,
    },
    iconShell: {
      width: 56,
      height: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 30,
      lineHeight: 34,
      fontFamily: "ClashDisplay-Semibold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    emailHint: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    emailError: {
      color: theme.colors.error,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    inputShell: {
      minHeight: 58,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
    },
    input: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 16,
      lineHeight: 22,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      letterSpacing: 0,
      paddingVertical: 12,
    },
    previewRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    coachCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 12,
    },
    coachAvatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: theme.colors.surfaceStrong,
    },
    coachAvatarFallback: {
      alignItems: "center",
      justifyContent: "center",
    },
    coachAvatarInitial: {
      color: theme.colors.primary,
      fontSize: 22,
      fontFamily: "ClashDisplay-Semibold",
      fontWeight: "800",
    },
    coachCopy: {
      flex: 1,
      minWidth: 0,
    },
    coachJoining: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textTransform: "uppercase",
      letterSpacing: 1,
    },
    coachName: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      marginTop: 2,
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    hintValid: {
      color: theme.colors.success,
    },
    hintError: {
      color: theme.colors.error,
    },
    errorCard: {
      borderRadius: 14,
      backgroundColor: theme.colors.errorSoft,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    primaryButton: {
      alignSelf: "stretch",
      minHeight: 54,
      borderRadius: 18,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
      maxWidth: "100%",
      overflow: "hidden",
      paddingHorizontal: 18,
      width: "100%",
    },
    primaryButtonDisabled: {
      opacity: 0.45,
    },
    primaryButtonPressed: {
      opacity: 0.88,
    },
    primaryButtonContent: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      maxWidth: "100%",
    },
    primaryButtonText: {
      color: theme.colors.surface,
      flexShrink: 1,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    secondaryButton: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.border,
      borderRadius: 18,
      borderWidth: 1.5,
      justifyContent: "center",
      maxWidth: "100%",
      minHeight: 52,
      overflow: "hidden",
      paddingHorizontal: 18,
      width: "100%",
    },
    secondaryButtonDisabled: {
      opacity: 0.5,
    },
    secondaryButtonPressed: {
      backgroundColor: theme.colors.surfaceStrong,
      opacity: 0.92,
    },
    secondaryButtonContent: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      maxWidth: "100%",
    },
    secondaryButtonText: {
      color: theme.colors.textPrimary,
      flexShrink: 1,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
