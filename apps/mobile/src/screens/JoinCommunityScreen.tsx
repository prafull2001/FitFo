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
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface JoinCommunityScreenProps {
  accessToken: string | null;
  userEmail?: string | null;
  onEmailSaved?: (email: string) => void;
  error?: string | null;
  isSubmitting?: boolean;
  onBack: () => void;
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
  | { status: "lapsed" }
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
    if (res.claim_lapsed) {
      return { status: "lapsed" };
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
    if (launch.claim_lapsed) {
      return { status: "lapsed" };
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
  onBack,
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

  const hintText = (() => {
    if (preview.status === "checking") {
      return "Looking up your code…";
    }
    if (preview.status === "found") {
      return null;
    }
    if (preview.status === "claimed") {
      return "You're already in this community.";
    }
    if (preview.status === "lapsed") {
      return "Your access to this community has lapsed. Resubscribe to rejoin.";
    }
    if (preview.status === "notfound") {
      return "We couldn't find that code. Double-check what your coach sent.";
    }
    if (preview.status === "error") {
      return "Couldn't check that right now. Try again.";
    }
    return "Your coach sends this when you sign up.";
  })();

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.root}
    >
      <View style={[styles.header, { paddingTop: topInset }]}>
        <Pressable
          accessibilityLabel="Go back from community setup"
          accessibilityRole="button"
          disabled={isSubmitting}
          hitSlop={8}
          onPress={onBack}
          style={({ pressed }) => [
            styles.headerSide,
            isSubmitting && styles.headerSideDisabled,
            pressed && styles.headerSidePressed,
          ]}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={24} />
        </Pressable>

        <View pointerEvents="none" style={styles.headerCenter}>
          <Image
            accessibilityIgnoresInvertColors
            accessibilityLabel="FitFo"
            resizeMode="contain"
            source={require("../../assets/vector-no-bg.png")}
            style={styles.headerLogo}
          />
        </View>

        <View style={styles.headerSide} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.content}>
          <View style={styles.titleRow}>
            <Ionicons color={theme.colors.primary} name="people" size={24} />
            <Text style={styles.title}>Join your community</Text>
          </View>

          <Text style={styles.subtitle}>
            {needsEmail
              ? "Add your email and the access code your coach sent you."
              : "Enter the access code your coach sent you."}
          </Text>

          {needsEmail ? (
            <>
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
              {emailError ? <Text style={styles.fieldError}>{emailError}</Text> : null}
            </>
          ) : null}

          <View style={styles.codeInputShell}>
            <TextInput
              autoCapitalize="characters"
              autoCorrect={false}
              autoFocus={!needsEmail}
              editable={!isSubmitting}
              keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
              onChangeText={(v) => setCode(normalizeCode(v))}
              onSubmitEditing={handleSubmit}
              placeholder="Access code"
              placeholderTextColor={theme.colors.textSecondary}
              returnKeyType="done"
              style={styles.codeInput}
              textAlignVertical="center"
              value={cleanCode}
            />
          </View>

          {preview.status === "checking" ? (
            <View style={styles.previewRow}>
              <ActivityIndicator color={theme.colors.textMuted} size="small" />
              <Text style={styles.hint}>{hintText}</Text>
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
                <Text style={styles.coachJoining}>Joining</Text>
                <Text style={styles.coachName} numberOfLines={1}>
                  {coachName(preview.coach)}
                </Text>
              </View>
              <Ionicons color={theme.colors.success} name="checkmark-circle" size={20} />
            </View>
          ) : hintText ? (
            <Text
              style={[
                styles.hint,
                preview.status === "claimed" && styles.hintValid,
                (preview.status === "notfound" ||
                  preview.status === "error" ||
                  preview.status === "lapsed") &&
                  styles.hintError,
              ]}
            >
              {hintText}
            </Text>
          ) : null}

          {error ? <Text style={styles.fieldError}>{error}</Text> : null}

          <Pressable
            accessibilityRole="button"
            disabled={isSubmitting}
            onPress={onSkip}
            style={({ pressed }) => [
              styles.noCodeButton,
              isSubmitting && styles.noCodeButtonDisabled,
              pressed && styles.noCodeButtonPressed,
            ]}
          >
            <Text style={styles.noCodeButtonText}>I don&apos;t have a code yet</Text>
          </Pressable>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={handleSubmit}
          style={({ pressed }) => [
            styles.primaryButton,
            !canSubmit && styles.primaryButtonDisabled,
            pressed && canSubmit && styles.primaryButtonPressed,
          ]}
        >
          {isSubmitting || savingEmail ? (
            <ActivityIndicator color={theme.colors.surface} size="small" />
          ) : (
            <Text style={styles.primaryButtonText}>Join community</Text>
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingBottom: 4,
    },
    headerSide: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      minWidth: 44,
    },
    headerCenter: {
      alignItems: "center",
      flex: 1,
      justifyContent: "center",
    },
    headerLogo: {
      height: 28,
      width: 28,
    },
    headerSideDisabled: {
      opacity: 0.5,
    },
    headerSidePressed: {
      opacity: 0.65,
    },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: 24,
      paddingTop: 12,
    },
    content: {
      gap: 12,
    },
    titleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 7,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 24,
      letterSpacing: -0.4,
      lineHeight: 28,
    },
    subtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 21,
      marginBottom: 8,
    },
    inputShell: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      minHeight: 52,
      paddingHorizontal: 14,
    },
    codeInputShell: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceStrong,
      borderColor: theme.colors.border,
      borderRadius: 14,
      borderWidth: 1.5,
      flexDirection: "row",
      minHeight: 56,
      paddingHorizontal: 16,
      ...theme.shadows.softCard,
    },
    input: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 18,
      minWidth: 0,
      paddingVertical: 12,
    },
    codeInput: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 20,
      letterSpacing: 1.2,
      minWidth: 0,
      paddingVertical: 12,
      textTransform: "uppercase",
    },
    previewRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    coachCard: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      padding: 12,
    },
    coachAvatar: {
      backgroundColor: theme.colors.surfaceStrong,
      borderRadius: 22,
      height: 44,
      width: 44,
    },
    coachAvatarFallback: {
      alignItems: "center",
      justifyContent: "center",
    },
    coachAvatarInitial: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 18,
    },
    coachCopy: {
      flex: 1,
      minWidth: 0,
    },
    coachJoining: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    coachName: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      marginTop: 2,
    },
    hint: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    hintValid: {
      color: theme.colors.success,
    },
    hintError: {
      color: theme.colors.error,
    },
    fieldError: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    noCodeButton: {
      alignItems: "center",
      alignSelf: "stretch",
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      justifyContent: "center",
      marginTop: 8,
      minHeight: 48,
      paddingHorizontal: 16,
    },
    noCodeButtonDisabled: {
      opacity: 0.5,
    },
    noCodeButtonPressed: {
      backgroundColor: theme.colors.surface,
      opacity: 0.92,
    },
    noCodeButtonText: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 21,
      textAlign: "center",
    },
    footer: {
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 24,
      paddingTop: 12,
    },
    primaryButton: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 14,
      justifyContent: "center",
      minHeight: 52,
    },
    primaryButtonDisabled: {
      opacity: 0.4,
    },
    primaryButtonPressed: {
      opacity: 0.88,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontFamily: F.bold,
      fontSize: 16,
    },
  });
