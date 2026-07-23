import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { AccountMergeConfirmModal } from "./AccountMergeConfirmModal";
import {
  getAuthMethods,
  isIdentityConflictError,
  linkAppleAccount,
  linkEmailAccount,
  linkGoogleAccount,
  linkPhoneSend,
  linkPhoneVerify,
  mergeAccounts,
  mergePhoneSend,
  removeLoginCredential,
  unlinkGoogleAccount,
  unlinkPrimaryEmailPassword,
  type MergeAccountMethod,
} from "../lib/api";
import { isAppleSignInAvailable, signInWithApple } from "../lib/appleAuth";
import {
  GOOGLE_SIGN_IN_UNAVAILABLE_MESSAGE,
  isGoogleSignInAvailable,
  signInWithGoogle,
} from "../lib/googleAuth";
import { PhoneNumberField } from "./PhoneNumberField";
import { SmsMarketingConsentCheckbox } from "./SmsMarketingConsentCheckbox";
import {
  getDefaultPhoneCountryCode,
  phoneValidationMessage,
  toE164,
} from "../lib/phoneInput";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";
import type { AuthMethodsResponse, UserProfile } from "../types";

type LinkBusy =
  | "phone-send"
  | "phone-verify"
  | "email"
  | "apple"
  | "google"
  | "merge"
  | "merge-phone-send"
  | "unlink-primary-email"
  | "unlink-google"
  | `unlink-credential-${string}`
  | null;

type PendingMerge =
  | {
      method: "apple";
      identityToken: string;
      rawNonce: string;
    }
  | {
      method: "google";
      idToken: string;
    }
  | {
      method: "phone";
      phone: string;
      countryCode?: string;
      code?: string;
    };

interface SignInMethodsModalProps {
  visible: boolean;
  onClose: () => void;
  accessToken: string;
  themeMode?: ThemeMode;
  /** Receives the refreshed profile after a successful link. */
  onProfileUpdated?: (profile: UserProfile) => void;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Settings sheet listing the sign-in methods attached to this account —
 * phone (OTP-verified), email + password, Apple, and Google — with inline
 * flows to link each one, so any of them can log into the same FitFo account.
 */
export function SignInMethodsModal({
  visible,
  onClose,
  accessToken,
  themeMode = "dark",
  onProfileUpdated,
}: SignInMethodsModalProps) {
  const insets = useScreenInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [methods, setMethods] = useState<AuthMethodsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<LinkBusy>(null);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingMerge, setPendingMerge] = useState<PendingMerge | null>(null);
  const [isMergeConfirmOpen, setIsMergeConfirmOpen] = useState(false);

  const [appleAvailable, setAppleAvailable] = useState(false);
  const googleAvailable = isGoogleSignInAvailable();

  // Phone linking mini-flow.
  const [isPhoneFormOpen, setIsPhoneFormOpen] = useState(false);
  const [phoneCountryCode, setPhoneCountryCode] = useState(getDefaultPhoneCountryCode());
  const [phoneInput, setPhoneInput] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [otpPhone, setOtpPhone] = useState<string | null>(null);
  const [smsMarketingConsent, setSmsMarketingConsent] = useState(false);

  const [isEmailFormOpen, setIsEmailFormOpen] = useState(false);
  const [linkEmailInput, setLinkEmailInput] = useState("");
  const [linkPasswordInput, setLinkPasswordInput] = useState("");

  const resetFlows = useCallback(() => {
    setBusy(null);
    setFlowError(null);
    setNotice(null);
    setPendingMerge(null);
    setIsMergeConfirmOpen(false);
    setIsPhoneFormOpen(false);
    setPhoneCountryCode(getDefaultPhoneCountryCode());
    setPhoneInput("");
    setCodeInput("");
    setOtpPhone(null);
    setIsEmailFormOpen(false);
    setLinkEmailInput("");
    setLinkPasswordInput("");
  }, []);

  const loadMethods = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      setMethods(await getAuthMethods(accessToken));
    } catch (error) {
      setLoadError(
        errorMessage(error, "Couldn't load your sign-in methods. Try again."),
      );
    } finally {
      setIsLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    resetFlows();
    void loadMethods();
    void isAppleSignInAvailable().then(setAppleAvailable);
  }, [visible, loadMethods, resetFlows]);

  const handleMergeSuccess = useCallback(
    async (profile: UserProfile, message: string) => {
      setPendingMerge(null);
      setIsMergeConfirmOpen(false);
      setFlowError(null);
      setNotice(message);
      onProfileUpdated?.(profile);
      await loadMethods();
    },
    [loadMethods, onProfileUpdated],
  );

  const executeMerge = useCallback(async () => {
    if (!pendingMerge) {
      return;
    }

    setBusy("merge");
    setFlowError(null);
    try {
      if (pendingMerge.method === "phone" && !pendingMerge.code) {
        setBusy("merge-phone-send");
        const response = await mergePhoneSend(
          accessToken,
          pendingMerge.phone,
          pendingMerge.countryCode,
        );
        setPendingMerge({
          method: "phone",
          phone: response.normalized_phone,
          countryCode: pendingMerge.countryCode,
        });
        setOtpPhone(response.normalized_phone);
        setNotice(response.message);
        setIsMergeConfirmOpen(false);
        return;
      }

      const response = await mergeAccounts(accessToken, {
        method: pendingMerge.method,
        identity_token:
          pendingMerge.method === "apple" ? pendingMerge.identityToken : undefined,
        raw_nonce: pendingMerge.method === "apple" ? pendingMerge.rawNonce : undefined,
        id_token: pendingMerge.method === "google" ? pendingMerge.idToken : undefined,
        phone: pendingMerge.method === "phone" ? pendingMerge.phone : undefined,
        country_code:
          pendingMerge.method === "phone" ? pendingMerge.countryCode : undefined,
        code: pendingMerge.method === "phone" ? pendingMerge.code : undefined,
      });
      await handleMergeSuccess(response.profile, response.message);
    } catch (error) {
      setFlowError(errorMessage(error, "Couldn't merge accounts. Try again."));
      setIsMergeConfirmOpen(false);
    } finally {
      setBusy(null);
    }
  }, [accessToken, handleMergeSuccess, pendingMerge]);

  const handleLinkGoogle = useCallback(async () => {
    setFlowError(null);
    setNotice(null);
    setPendingMerge(null);
    let credential: Awaited<ReturnType<typeof signInWithGoogle>> = null;
    try {
      // Open Google first; only show busy while we hit our API.
      credential = await signInWithGoogle();
      if (!credential) {
        return;
      }
      setBusy("google");
      const response = await linkGoogleAccount(accessToken, credential.idToken);
      setNotice(response.message);
      onProfileUpdated?.(response.profile);
      await loadMethods();
    } catch (error) {
      if (isIdentityConflictError(error) && credential) {
        setPendingMerge({ method: "google", idToken: credential.idToken });
        setFlowError(error.message);
      } else {
        setFlowError(GOOGLE_SIGN_IN_UNAVAILABLE_MESSAGE);
      }
    } finally {
      setBusy(null);
    }
  }, [accessToken, loadMethods, onProfileUpdated]);

  const handleLinkApple = useCallback(async () => {
    setBusy("apple");
    setFlowError(null);
    setNotice(null);
    setPendingMerge(null);
    let credential: Awaited<ReturnType<typeof signInWithApple>> = null;
    try {
      credential = await signInWithApple();
      if (!credential) {
        return;
      }
      const response = await linkAppleAccount(
        accessToken,
        credential.identityToken,
        credential.rawNonce,
      );
      setNotice(response.message);
      onProfileUpdated?.(response.profile);
      await loadMethods();
    } catch (error) {
      if (isIdentityConflictError(error) && credential) {
        setPendingMerge({
          method: "apple",
          identityToken: credential.identityToken,
          rawNonce: credential.rawNonce,
        });
        setFlowError(error.message);
      } else {
        setFlowError(errorMessage(error, "Couldn't link your Apple ID. Try again."));
      }
    } finally {
      setBusy(null);
    }
  }, [accessToken, loadMethods, onProfileUpdated]);

  const handleSendPhoneCode = useCallback(async () => {
    if (!phoneInput.trim()) {
      setFlowError("Enter your phone number first.");
      return;
    }
    if (!smsMarketingConsent) {
      setFlowError("Check the SMS consent box before we can text you a code.");
      return;
    }
    const validationError = phoneValidationMessage(phoneInput, phoneCountryCode);
    if (validationError) {
      setFlowError(validationError);
      return;
    }
    const phone = toE164(phoneInput, phoneCountryCode);
    setBusy("phone-send");
    setFlowError(null);
    setNotice(null);
    setPendingMerge(null);
    try {
      const response = await linkPhoneSend(
        accessToken,
        phone,
        phoneCountryCode,
        smsMarketingConsent,
      );
      setOtpPhone(response.normalized_phone);
      setNotice(response.message);
    } catch (error) {
      if (isIdentityConflictError(error)) {
        setPendingMerge({ method: "phone", phone, countryCode: phoneCountryCode });
        setFlowError(error.message);
      } else {
        setFlowError(
          errorMessage(error, "Couldn't send the verification code. Try again."),
        );
      }
    } finally {
      setBusy(null);
    }
  }, [accessToken, phoneCountryCode, phoneInput, smsMarketingConsent]);

  const handleVerifyPhoneCode = useCallback(async () => {
    const code = codeInput.trim();
    if (!otpPhone || !code) {
      setFlowError("Enter the 5-digit code we texted you.");
      return;
    }
    setBusy("phone-verify");
    setFlowError(null);
    try {
      const response = await linkPhoneVerify(
        accessToken,
        otpPhone,
        code,
        phoneCountryCode,
        smsMarketingConsent,
      );
      setNotice(response.message);
      onProfileUpdated?.(response.profile);
      setIsPhoneFormOpen(false);
      setPhoneInput("");
      setCodeInput("");
      setOtpPhone(null);
      setPendingMerge(null);
      await loadMethods();
    } catch (error) {
      if (isIdentityConflictError(error)) {
        setPendingMerge({ method: "phone", phone: otpPhone, countryCode: phoneCountryCode, code });
        setFlowError(error.message);
      } else {
        setFlowError(errorMessage(error, "That code didn't work. Try again."));
      }
    } finally {
      setBusy(null);
    }
  }, [accessToken, codeInput, loadMethods, onProfileUpdated, otpPhone, phoneCountryCode, smsMarketingConsent]);

  const handleLinkEmail = useCallback(async () => {
    const email = linkEmailInput.trim().toLowerCase();
    const password = linkPasswordInput.trim();
    if (!email) {
      setFlowError("Enter your email first.");
      return;
    }
    if (password.length < 8) {
      setFlowError("Use a password with at least 8 characters.");
      return;
    }
    setBusy("email");
    setFlowError(null);
    setNotice(null);
    try {
      const response = await linkEmailAccount(accessToken, email, password);
      setNotice(response.message);
      onProfileUpdated?.(response.profile);
      setIsEmailFormOpen(false);
      setLinkEmailInput("");
      setLinkPasswordInput("");
      await loadMethods();
    } catch (error) {
      setFlowError(errorMessage(error, "Couldn't link your email. Try again."));
    } finally {
      setBusy(null);
    }
  }, [accessToken, linkEmailInput, linkPasswordInput, loadMethods, onProfileUpdated]);

  const handleUnlinkPrimaryEmail = useCallback(async () => {
    setBusy("unlink-primary-email");
    setFlowError(null);
    setNotice(null);
    try {
      const response = await unlinkPrimaryEmailPassword(accessToken);
      setNotice(response.message);
      onProfileUpdated?.(response.profile);
      await loadMethods();
    } catch (error) {
      setFlowError(errorMessage(error, "Couldn't remove email sign-in. Try again."));
    } finally {
      setBusy(null);
    }
  }, [accessToken, loadMethods, onProfileUpdated]);

  const handleUnlinkGoogle = useCallback(async () => {
    setBusy("unlink-google");
    setFlowError(null);
    setNotice(null);
    try {
      await unlinkGoogleAccount(accessToken);
      setNotice("Google sign-in removed.");
      await loadMethods();
    } catch (error) {
      setFlowError(errorMessage(error, "Couldn't remove Google sign-in. Try again."));
    } finally {
      setBusy(null);
    }
  }, [accessToken, loadMethods]);

  const handleRemoveCredential = useCallback(
    async (credentialId: string) => {
      setBusy(`unlink-credential-${credentialId}`);
      setFlowError(null);
      setNotice(null);
      try {
        await removeLoginCredential(accessToken, credentialId);
        setNotice("Email sign-in removed.");
        await loadMethods();
      } catch (error) {
        setFlowError(errorMessage(error, "Couldn't remove email sign-in. Try again."));
      } finally {
        setBusy(null);
      }
    },
    [accessToken, loadMethods],
  );

  const handlePreparePhoneMerge = useCallback(async () => {
    if (!pendingMerge || pendingMerge.method !== "phone") {
      return;
    }
    const code = codeInput.trim();
    if (otpPhone && code) {
      setPendingMerge({
        method: "phone",
        phone: otpPhone,
        countryCode: pendingMerge.countryCode ?? phoneCountryCode,
        code,
      });
      setIsMergeConfirmOpen(true);
      return;
    }
    setIsMergeConfirmOpen(true);
  }, [codeInput, otpPhone, pendingMerge, phoneCountryCode]);

  const renderStatusPill = (linked: boolean) => (
    <View style={[styles.statusPill, linked ? styles.statusPillLinked : null]}>
      <Text style={[styles.statusPillText, linked ? styles.statusPillTextLinked : null]}>
        {linked ? "Linked" : "Not linked"}
      </Text>
    </View>
  );

  const mergeMethod: MergeAccountMethod | null = pendingMerge?.method ?? null;

  return (
    <>
      <FitFoModal
        animationType="slide"
        onRequestClose={onClose}
        transparent
        visible={visible}
      >
        <View style={styles.outer}>
          <Pressable onPress={onClose} style={styles.backdrop} />
          <View
            style={[styles.sheet, { paddingBottom: 20 + insets.bottom }]}
          >
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Sign-in methods</Text>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                hitSlop={10}
                onPress={onClose}
                style={styles.closeButton}
              >
                <Ionicons color={theme.colors.textMuted} name="close" size={20} />
              </Pressable>
            </View>
            <Text style={styles.sheetCaption}>
              Link more ways to sign in. Any linked method opens this same account.
            </Text>

            {isLoading && !methods ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator color={theme.colors.primary} />
              </View>
            ) : loadError ? (
              <View style={styles.loadingWrap}>
                <Text style={styles.errorText}>{loadError}</Text>
                <Pressable onPress={() => void loadMethods()} style={styles.retryButton}>
                  <Text style={styles.retryButtonText}>Try again</Text>
                </Pressable>
              </View>
            ) : methods ? (
              <View style={styles.methodList}>
                {/* Phone */}
                <View style={styles.methodCard}>
                  <View style={styles.methodRow}>
                    <View style={styles.methodIcon}>
                      <Ionicons
                        color={theme.colors.primary}
                        name="call-outline"
                        size={18}
                      />
                    </View>
                    <View style={styles.methodCopy}>
                      <Text style={styles.methodTitle}>Phone number</Text>
                      <Text translate={false} style={styles.methodBody}>
                        {methods.phone ?? "Log in with an SMS code"}
                      </Text>
                    </View>
                    {methods.phone ? (
                      renderStatusPill(true)
                    ) : (
                      <Pressable
                        disabled={busy !== null}
                        onPress={() => {
                          setIsPhoneFormOpen((open) => !open);
                          setFlowError(null);
                          setNotice(null);
                          setPendingMerge(null);
                          setSmsMarketingConsent(false);
                        }}
                        style={styles.linkButton}
                      >
                        <Text style={styles.linkButtonText}>Link</Text>
                      </Pressable>
                    )}
                  </View>

                  {isPhoneFormOpen && !methods.phone ? (
                    <View style={styles.phoneForm}>
                      {otpPhone === null ? (
                        <>
                          <PhoneNumberField
                            label="Mobile number"
                            countryCode={phoneCountryCode}
                            onCountryCodeChange={setPhoneCountryCode}
                            onChangeText={setPhoneInput}
                            themeMode={themeMode}
                            value={phoneInput}
                          />
                          <SmsMarketingConsentCheckbox
                            checked={smsMarketingConsent}
                            disabled={busy !== null}
                            onToggle={setSmsMarketingConsent}
                            themeMode={themeMode}
                          />
                          <Pressable
                            disabled={busy !== null}
                            onPress={() => void handleSendPhoneCode()}
                            style={styles.primaryButton}
                          >
                            {busy === "phone-send" ? (
                              <ActivityIndicator color={theme.colors.surface} size="small" />
                            ) : (
                              <Text style={styles.primaryButtonText}>Send code</Text>
                            )}
                          </Pressable>
                        </>
                      ) : (
                        <>
                          <TextInput
                            autoComplete="one-time-code"
                            autoFocus
                            editable={busy === null}
                            keyboardType="number-pad"
                            maxLength={5}
                            onChangeText={setCodeInput}
                            placeholder="5-digit code"
                            placeholderTextColor={theme.colors.textMuted}
                            style={styles.input}
                            value={codeInput}
                          />
                          <Pressable
                            disabled={busy !== null}
                            onPress={() => void handleVerifyPhoneCode()}
                            style={styles.primaryButton}
                          >
                            {busy === "phone-verify" ? (
                              <ActivityIndicator color={theme.colors.surface} size="small" />
                            ) : (
                              <Text style={styles.primaryButtonText}>Verify & link</Text>
                            )}
                          </Pressable>
                        </>
                      )}
                    </View>
                  ) : null}
                </View>

                {/* Email */}
                <View style={styles.methodCard}>
                  <View style={styles.methodRow}>
                    <View style={styles.methodIcon}>
                      <Ionicons
                        color={theme.colors.primary}
                        name="mail-outline"
                        size={18}
                      />
                    </View>
                    <View style={styles.methodCopy}>
                      <Text style={styles.methodTitle}>Email + password</Text>
                      <Text style={styles.methodBody}>
                        Add up to {methods.credentials_limit ?? 5} extra email/password pairs.
                      </Text>
                    </View>
                    <Pressable
                      disabled={busy !== null}
                      onPress={() => {
                        setIsEmailFormOpen((open) => !open);
                        setLinkEmailInput(methods.email ?? "");
                        setFlowError(null);
                        setNotice(null);
                      }}
                      style={styles.linkButton}
                    >
                      <Text style={styles.linkButtonText}>
                        {isEmailFormOpen ? "Close" : "Add"}
                      </Text>
                    </Pressable>
                  </View>

                  {methods.password_linked && methods.email ? (
                    <View style={styles.linkedEmailRow}>
                      <View style={styles.linkedEmailCopy}>
                        <Text translate={false} style={styles.linkedEmailText}>
                          {methods.email}
                        </Text>
                        <Text style={styles.linkedEmailMeta}>Primary</Text>
                      </View>
                      <Pressable
                        disabled={busy !== null}
                        onPress={() => void handleUnlinkPrimaryEmail()}
                        style={styles.unlinkButton}
                      >
                        {busy === "unlink-primary-email" ? (
                          <ActivityIndicator color={theme.colors.error} size="small" />
                        ) : (
                          <Text style={styles.unlinkButtonText}>Remove</Text>
                        )}
                      </Pressable>
                    </View>
                  ) : null}

                  {(methods.login_credentials ?? [])
                    .filter((row) => !row.consumed)
                    .map((row) => (
                      <View key={row.id} style={styles.linkedEmailRow}>
                        <View style={styles.linkedEmailCopy}>
                          <Text translate={false} style={styles.linkedEmailText}>
                            {row.email}
                          </Text>
                          {row.one_time ? (
                            <Text style={styles.linkedEmailMeta}>One-time</Text>
                          ) : null}
                        </View>
                        <Pressable
                          disabled={busy !== null}
                          onPress={() => void handleRemoveCredential(row.id)}
                          style={styles.unlinkButton}
                        >
                          {busy === `unlink-credential-${row.id}` ? (
                            <ActivityIndicator color={theme.colors.error} size="small" />
                          ) : (
                            <Text style={styles.unlinkButtonText}>Remove</Text>
                          )}
                        </Pressable>
                      </View>
                    ))}

                  {isEmailFormOpen ? (
                    <View style={styles.phoneForm}>
                      <TextInput
                        autoCapitalize="none"
                        autoComplete="email"
                        autoCorrect={false}
                        editable={busy === null}
                        keyboardType="email-address"
                        onChangeText={setLinkEmailInput}
                        placeholder="you@example.com"
                        placeholderTextColor={theme.colors.textMuted}
                        style={styles.input}
                        value={linkEmailInput}
                      />
                      <TextInput
                        autoCapitalize="none"
                        autoComplete="password-new"
                        autoCorrect={false}
                        editable={busy === null}
                        onChangeText={setLinkPasswordInput}
                        placeholder="Password (8+ characters)"
                        placeholderTextColor={theme.colors.textMuted}
                        secureTextEntry
                        style={styles.input}
                        value={linkPasswordInput}
                      />
                      <Pressable
                        disabled={busy !== null}
                        onPress={() => void handleLinkEmail()}
                        style={styles.primaryButton}
                      >
                        {busy === "email" ? (
                          <ActivityIndicator color={theme.colors.surface} size="small" />
                        ) : (
                          <Text style={styles.primaryButtonText}>Add email sign-in</Text>
                        )}
                      </Pressable>
                    </View>
                  ) : null}
                </View>

                {/* Apple — the sheet only runs on iOS */}
                {appleAvailable || methods.apple_linked ? (
                  <View style={styles.methodCard}>
                    <View style={styles.methodRow}>
                      <View style={styles.methodIcon}>
                        <Ionicons
                          color={theme.colors.primary}
                          name="logo-apple"
                          size={18}
                        />
                      </View>
                      <View style={styles.methodCopy}>
                        <Text style={styles.methodTitle}>Apple</Text>
                        <Text style={styles.methodBody}>Sign in with Apple</Text>
                      </View>
                      {methods.apple_linked ? (
                        renderStatusPill(true)
                      ) : (
                        <Pressable
                          disabled={busy !== null}
                          onPress={() => void handleLinkApple()}
                          style={styles.linkButton}
                        >
                          {busy === "apple" ? (
                            <ActivityIndicator color={theme.colors.primary} size="small" />
                          ) : (
                            <Text style={styles.linkButtonText}>Link</Text>
                          )}
                        </Pressable>
                      )}
                    </View>
                  </View>
                ) : null}

                {/* Google */}
                {googleAvailable || methods.google_linked ? (
                  <View style={styles.methodCard}>
                    <View style={styles.methodRow}>
                      <View style={styles.methodIcon}>
                        <Ionicons
                          color={theme.colors.primary}
                          name="logo-google"
                          size={18}
                        />
                      </View>
                      <View style={styles.methodCopy}>
                        <Text style={styles.methodTitle}>Google</Text>
                        <Text style={styles.methodBody}>Sign in with Google</Text>
                      </View>
                      {!methods.google_linked ? (
                        <Pressable
                          disabled={busy !== null}
                          onPress={() => void handleLinkGoogle()}
                          style={styles.linkButton}
                        >
                          {busy === "google" ? (
                            <ActivityIndicator color={theme.colors.primary} size="small" />
                          ) : (
                            <Text style={styles.linkButtonText}>Link</Text>
                          )}
                        </Pressable>
                      ) : null}
                    </View>

                    {methods.google_linked ? (
                      <View style={styles.linkedEmailRow}>
                        <View style={styles.linkedEmailCopy}>
                          <Text translate={false} style={styles.linkedEmailText}>
                            {methods.google_email ?? "Google account linked"}
                          </Text>
                        </View>
                        <Pressable
                          disabled={busy !== null}
                          onPress={() => void handleUnlinkGoogle()}
                          style={styles.unlinkButton}
                        >
                          {busy === "unlink-google" ? (
                            <ActivityIndicator color={theme.colors.error} size="small" />
                          ) : (
                            <Text style={styles.unlinkButtonText}>Remove</Text>
                          )}
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {flowError ? <Text style={styles.errorText}>{flowError}</Text> : null}

                {pendingMerge ? (
                  <View style={styles.mergeCard}>
                    <Text style={styles.mergeTitle}>Own both accounts?</Text>
                    <Text style={styles.mergeBody}>
                      You can merge the other account into this one. This account keeps
                      your username and settings; only workout history is imported.
                    </Text>
                    {pendingMerge.method === "phone" && !pendingMerge.code ? (
                      <>
                        {!otpPhone ? (
                          <Pressable
                            disabled={busy !== null}
                            onPress={() => void executeMerge()}
                            style={styles.primaryButton}
                          >
                            {busy === "merge-phone-send" ? (
                              <ActivityIndicator color={theme.colors.surface} size="small" />
                            ) : (
                              <Text style={styles.primaryButtonText}>
                                Send verification code
                              </Text>
                            )}
                          </Pressable>
                        ) : (
                          <>
                            <TextInput
                              autoComplete="one-time-code"
                              editable={busy === null}
                              keyboardType="number-pad"
                              maxLength={5}
                              onChangeText={setCodeInput}
                              placeholder="5-digit code"
                              placeholderTextColor={theme.colors.textMuted}
                              style={styles.input}
                              value={codeInput}
                            />
                            <Pressable
                              disabled={busy !== null || !codeInput.trim()}
                              onPress={() => void handlePreparePhoneMerge()}
                              style={styles.mergeButton}
                            >
                              <Text style={styles.mergeButtonText}>Merge accounts</Text>
                            </Pressable>
                          </>
                        )}
                      </>
                    ) : (
                      <Pressable
                        disabled={busy !== null}
                        onPress={() => setIsMergeConfirmOpen(true)}
                        style={styles.mergeButton}
                      >
                        <Text style={styles.mergeButtonText}>Merge accounts</Text>
                      </Pressable>
                    )}
                    <Pressable
                      disabled={busy !== null}
                      onPress={() => {
                        setPendingMerge(null);
                        setFlowError(null);
                      }}
                      style={styles.dismissMergeButton}
                    >
                      <Text style={styles.dismissMergeButtonText}>Keep accounts separate</Text>
                    </Pressable>
                  </View>
                ) : null}

                {notice && !flowError ? (
                  <Text style={styles.noticeText}>{notice}</Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </FitFoModal>

      {mergeMethod ? (
        <AccountMergeConfirmModal
          isMerging={busy === "merge"}
          method={mergeMethod}
          onCancel={() => setIsMergeConfirmOpen(false)}
          onConfirm={() => void executeMerge()}
          themeMode={themeMode}
          visible={isMergeConfirmOpen}
        />
      ) : null}
    </>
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
      backgroundColor: "rgba(0,0,0,0.5)",
    },
    sheet: {
      backgroundColor: theme.colors.background,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingHorizontal: 18,
      paddingTop: 16,
      gap: 10,
    },
    sheetHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    sheetTitle: {
      color: theme.colors.textPrimary,
      fontSize: 19,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    closeButton: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    sheetCaption: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    loadingWrap: {
      paddingVertical: 28,
      alignItems: "center",
      gap: 10,
    },
    methodList: {
      gap: 10,
      paddingTop: 4,
    },
    methodCard: {
      borderRadius: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 12,
      gap: 10,
    },
    methodRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    methodIcon: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.08)",
    },
    methodCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    methodTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    methodBody: {
      color: theme.colors.textMuted,
      fontSize: 12.5,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    statusPill: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    statusPillLinked: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(72, 199, 116, 0.16)" : "rgba(46, 160, 90, 0.12)",
    },
    statusPillText: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    statusPillTextLinked: {
      color: theme.mode === "dark" ? "#48C774" : "#2EA05A",
    },
    linkButton: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1.5,
      borderColor: theme.colors.primary,
      minWidth: 62,
      alignItems: "center",
    },
    linkButtonText: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    phoneForm: {
      gap: 8,
    },
    linkedEmailRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      borderRadius: 10,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    linkedEmailCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    linkedEmailText: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    linkedEmailMeta: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    unlinkButton: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.error,
      minWidth: 72,
      alignItems: "center",
    },
    unlinkButtonText: {
      color: theme.colors.error,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    input: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      color: theme.colors.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      fontFamily: "Satoshi-Medium",
    },
    primaryButton: {
      borderRadius: 12,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 11,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    mergeCard: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.08)" : "rgba(71, 88, 240, 0.06)",
      padding: 14,
      gap: 10,
    },
    mergeTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    mergeBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    mergeButton: {
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 11,
      backgroundColor: theme.colors.surface,
    },
    mergeButtonText: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dismissMergeButton: {
      alignItems: "center",
      paddingVertical: 4,
    },
    dismissMergeButtonText: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    errorText: {
      color: theme.colors.error,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    noticeText: {
      color: theme.mode === "dark" ? "#48C774" : "#2EA05A",
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    retryButton: {
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1.5,
      borderColor: theme.colors.primary,
    },
    retryButtonText: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
