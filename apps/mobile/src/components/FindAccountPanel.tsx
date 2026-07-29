import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { AppleSignInButton } from "./AppleSignInButton";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { Text, TextInput } from "./LocalizedText";
import { PhoneNumberField } from "./PhoneNumberField";
import { ProfileAvatarCircle } from "./ProfileAvatarCircle";
import { findAccount, requestPasswordReset } from "../lib/api";
import { FITFO_HELP_EMAILS, openHelpEmail } from "../lib/helpEmail";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type {
  FindAccountChannel,
  FindAccountMatch,
  FindAccountPath,
} from "../types";

type FindChannelOption = Exclude<FindAccountChannel, "auto">;

type FindAccountPanelProps = {
  themeMode: ThemeMode;
  initialCountryCode: string;
  onBack: () => void;
  onUsePhoneOtp: (phoneLocal: string, countryCode: string) => void;
  onUseEmailPassword: (email: string) => void;
  onUseUsernamePassword: (username: string) => void;
  onAppleSignIn: () => void;
  onGoogleSignIn?: () => void;
  isAppleAvailable?: boolean;
  isGoogleAvailable?: boolean;
};

const CHANNELS: Array<{
  key: FindChannelOption;
  label: string;
  hint: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  {
    key: "email",
    label: "Email",
    hint: "The address you signed up with",
    icon: "mail-outline",
  },
  {
    key: "username",
    label: "Username",
    hint: "Your @handle on FitFo",
    icon: "at-outline",
  },
  {
    key: "phone",
    label: "Phone",
    hint: "Number that got the login codes",
    icon: "call-outline",
  },
  {
    key: "name",
    label: "Name",
    hint: "Full name on the account",
    icon: "person-outline",
  },
];

function initialsFrom(name: string | null | undefined, username: string | null | undefined) {
  const source = (name || username || "?").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function FindAccountPanel({
  themeMode,
  initialCountryCode,
  onBack,
  onUsePhoneOtp,
  onUseEmailPassword,
  onUseUsernamePassword,
  onAppleSignIn,
  onGoogleSignIn,
  isAppleAvailable = true,
  isGoogleAvailable = false,
}: FindAccountPanelProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const isDark = themeMode === "dark";

  const [channel, setChannel] = useState<FindChannelOption | null>(null);
  const [query, setQuery] = useState("");
  const [phoneLocal, setPhoneLocal] = useState("");
  const [countryCode, setCountryCode] = useState(initialCountryCode);
  const [searching, setSearching] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [matches, setMatches] = useState<FindAccountMatch[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const searchValue = channel === "phone" ? phoneLocal.trim() : query.trim();
  const canSearch = searchValue.length >= 2 && !searching;

  const resetResults = useCallback(() => {
    setMatches(null);
    setMessage(null);
    setError(null);
    setNotice(null);
  }, []);

  const handleSearch = useCallback(async () => {
    if (!channel || !canSearch) {
      return;
    }
    setSearching(true);
    setError(null);
    setNotice(null);
    setMatches(null);
    setMessage(null);
    try {
      const response = await findAccount({
        query: channel === "phone" ? phoneLocal.trim() : query.trim(),
        channel,
        country_code: channel === "phone" ? countryCode : undefined,
      });
      setMatches(response.matches);
      setMessage(response.message);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't search right now. Try again.",
      );
    } finally {
      setSearching(false);
    }
  }, [canSearch, channel, countryCode, phoneLocal, query]);

  const handlePath = useCallback(
    async (match: FindAccountMatch, path: FindAccountPath) => {
      setError(null);
      setNotice(null);
      switch (path.action) {
        case "phone_otp":
          onUsePhoneOtp(phoneLocal.trim() || "", countryCode);
          return;
        case "email_password": {
          const email =
            channel === "email" ? query.trim().toLowerCase() : "";
          onUseEmailPassword(email);
          return;
        }
        case "username_password": {
          const username =
            match.username_exact ||
            (channel === "username" ? query.replace(/^@/, "").trim().toLowerCase() : "");
          onUseUsernamePassword(username);
          return;
        }
        case "password_reset": {
          setResetting(true);
          try {
            const resetQuery =
              channel === "email"
                ? query.trim().toLowerCase()
                : match.username_exact ||
                  (channel === "username"
                    ? query.replace(/^@/, "").trim().toLowerCase()
                    : "");
            if (!resetQuery) {
              setError("Enter the email or username again so we can send a reset.");
              return;
            }
            const response = await requestPasswordReset(
              resetQuery.includes("@")
                ? { email: resetQuery }
                : { username: resetQuery.replace(/^@/, "") },
            );
            setNotice(response.message);
          } catch (err) {
            setError(
              err instanceof Error
                ? err.message
                : "Couldn't send a reset email right now.",
            );
          } finally {
            setResetting(false);
          }
          return;
        }
        case "apple":
          onAppleSignIn();
          return;
        case "google":
          onGoogleSignIn?.();
          return;
        case "support":
          openHelpEmail();
          return;
        default:
          return;
      }
    },
    [
      channel,
      countryCode,
      onAppleSignIn,
      onGoogleSignIn,
      onUseEmailPassword,
      onUsePhoneOtp,
      onUseUsernamePassword,
      phoneLocal,
      query,
    ],
  );

  return (
    <View style={styles.root}>
      {!channel ? (
        <>
          <View style={styles.focusPanel}>
            <Text style={styles.lead}>
              Forgot if you used a username, phone, email, or Apple? Search any
              way you still remember.
            </Text>
            <View style={styles.channelGrid}>
              {CHANNELS.map((option) => (
                <Pressable
                  key={option.key}
                  accessibilityRole="button"
                  onPress={() => {
                    setChannel(option.key);
                    resetResults();
                  }}
                  style={({ pressed }) => [
                    styles.channelCard,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.channelIcon}>
                    <Ionicons
                      color={theme.colors.primary}
                      name={option.icon}
                      size={18}
                    />
                  </View>
                  <View style={styles.channelCopy}>
                    <Text style={styles.channelLabel}>{option.label}</Text>
                    <Text style={styles.channelHint}>{option.hint}</Text>
                  </View>
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="chevron-forward"
                    size={16}
                  />
                </Pressable>
              ))}
            </View>
          </View>

          {(isAppleAvailable || (isGoogleAvailable && onGoogleSignIn)) && (
            <View style={styles.socialBlock}>
              <View style={styles.socialDivider}>
                <View style={styles.socialLine} />
                <Text style={styles.socialLabel}>Or jump straight back in</Text>
                <View style={styles.socialLine} />
              </View>
              <View style={styles.socialButtons}>
                {isAppleAvailable ? (
                  <AppleSignInButton
                    onPress={onAppleSignIn}
                    themeMode={themeMode}
                  />
                ) : null}
                {isGoogleAvailable && onGoogleSignIn ? (
                  <GoogleSignInButton
                    onPress={onGoogleSignIn}
                    themeMode={themeMode}
                  />
                ) : null}
              </View>
            </View>
          )}
        </>
      ) : matches == null ? (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setChannel(null);
              setQuery("");
              setPhoneLocal("");
              resetResults();
            }}
            style={({ pressed }) => [styles.inlineBack, pressed && styles.pressed]}
          >
            <Ionicons
              color={theme.colors.textSecondary}
              name="chevron-back"
              size={18}
            />
            <Text style={styles.inlineBackText}>All search options</Text>
          </Pressable>

          <View style={styles.focusPanel}>
            <View style={styles.panelHeader}>
              <Text style={styles.channelTitle}>
                {CHANNELS.find((item) => item.key === channel)?.label}
              </Text>
              <Text style={styles.lead}>
                {CHANNELS.find((item) => item.key === channel)?.hint}
              </Text>
            </View>

            {channel === "phone" ? (
              <PhoneNumberField
                countryCode={countryCode}
                onChangeText={setPhoneLocal}
                onCountryCodeChange={setCountryCode}
                themeMode={themeMode}
                value={phoneLocal}
                variant="auth"
              />
            ) : (
              <View style={styles.inputShell}>
                <Ionicons
                  color={theme.colors.textMuted}
                  name={
                    channel === "email"
                      ? "mail-outline"
                      : channel === "username"
                        ? "at-outline"
                        : "person-outline"
                  }
                  size={18}
                />
                <TextInput
                  autoCapitalize={channel === "name" ? "words" : "none"}
                  autoCorrect={channel === "name"}
                  keyboardAppearance={isDark ? "dark" : "light"}
                  keyboardType={channel === "email" ? "email-address" : "default"}
                  onChangeText={setQuery}
                  placeholder={
                    channel === "email"
                      ? "you@example.com"
                      : channel === "username"
                        ? "yourhandle"
                        : "Alex Rivera"
                  }
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.input}
                  value={query}
                />
              </View>
            )}

            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              disabled={!canSearch}
              onPress={() => void handleSearch()}
              style={({ pressed }) => [
                styles.searchBtn,
                !canSearch && styles.searchBtnDisabled,
                pressed && styles.pressed,
              ]}
            >
              {searching ? (
                <ActivityIndicator color={isDark ? "#080808" : "#FFFFFF"} />
              ) : (
                <>
                  <Text style={styles.searchBtnText}>Search</Text>
                  <Ionicons
                    color={isDark ? "#080808" : "#FFFFFF"}
                    name="search"
                    size={16}
                  />
                </>
              )}
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={resetResults}
            style={({ pressed }) => [styles.inlineBack, pressed && styles.pressed]}
          >
            <Ionicons
              color={theme.colors.textSecondary}
              name="chevron-back"
              size={18}
            />
            <Text style={styles.inlineBackText}>Search again</Text>
          </Pressable>

          <View style={styles.focusPanel}>
            {message ? <Text style={styles.lead}>{message}</Text> : null}

            {matches.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>No match yet</Text>
                <Text style={styles.emptyBody}>
                  Try a different detail — people often remember a phone or
                  @handle even when the email is gone.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setChannel(null);
                    resetResults();
                  }}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.secondaryBtnText}>Try another way</Text>
                </Pressable>
              </View>
            ) : (
              matches.map((match, index) => (
                <View
                  key={`${match.username || match.name_hint || "match"}-${index}`}
                  style={styles.matchCard}
                >
                  <View style={styles.matchHeader}>
                    <ProfileAvatarCircle
                      diameter={44}
                      fallbackInitials={initialsFrom(
                        match.name_hint,
                        match.username,
                      )}
                      initialsBackgroundColor={
                        isDark ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.12)"
                      }
                      initialsColor={theme.colors.primary}
                      uri={match.avatar_url}
                    />
                    <View style={styles.matchCopy}>
                      {match.username ? (
                        <Text style={styles.matchUsername}>@{match.username}</Text>
                      ) : null}
                      {match.name_hint ? (
                        <Text style={styles.matchName}>{match.name_hint}</Text>
                      ) : null}
                      <Text style={styles.matchVia}>
                        Matched via {match.matched_via}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.pathList}>
                    {match.paths.map((path) => (
                      <Pressable
                        key={`${path.action}-${path.label}`}
                        accessibilityRole="button"
                        disabled={resetting && path.action === "password_reset"}
                        onPress={() => void handlePath(match, path)}
                        style={({ pressed }) => [
                          styles.pathBtn,
                          pressed && styles.pressed,
                        ]}
                      >
                        <View style={styles.pathIcon}>
                          <Ionicons
                            color={theme.colors.primary}
                            name={
                              path.action === "phone_otp"
                                ? "chatbubble-ellipses-outline"
                                : path.action === "password_reset"
                                  ? "key-outline"
                                  : path.action === "apple"
                                    ? "logo-apple"
                                    : path.action === "google"
                                      ? "logo-google"
                                      : path.action === "support"
                                        ? "help-circle-outline"
                                        : path.action === "username_password"
                                          ? "at-outline"
                                          : "mail-outline"
                            }
                            size={16}
                          />
                        </View>
                        <View style={styles.pathCopy}>
                          <Text style={styles.pathLabel}>{path.label}</Text>
                          {path.detail ? (
                            <Text style={styles.pathDetail}>{path.detail}</Text>
                          ) : null}
                        </View>
                        {resetting && path.action === "password_reset" ? (
                          <ActivityIndicator color={theme.colors.primary} />
                        ) : (
                          <Ionicons
                            color={theme.colors.textMuted}
                            name="arrow-forward"
                            size={16}
                          />
                        )}
                      </Pressable>
                    ))}
                  </View>
                </View>
              ))
            )}

            {notice ? (
              <View style={styles.noticeCard}>
                <Text style={styles.noticeText}>{notice}</Text>
              </View>
            ) : null}
            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}
          </View>
        </>
      )}

      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={onBack}
          style={({ pressed }) => [styles.footerHit, pressed && styles.pressed]}
        >
          <Text style={styles.footerLink}>Back to sign in</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => openHelpEmail()}
          style={({ pressed }) => [styles.footerHit, pressed && styles.pressed]}
        >
          <Text translate={false} style={styles.footerMuted}>
            Stuck? {FITFO_HELP_EMAILS[0]}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const isDark = mode === "dark";
  return StyleSheet.create({
    root: {
      gap: 16,
    },
    focusPanel: {
      backgroundColor: isDark ? "#141414" : theme.colors.surfaceMuted,
      borderColor: isDark ? "rgba(255,255,255,0.08)" : theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 14,
      padding: 16,
      width: "100%",
    },
    panelHeader: {
      gap: 4,
    },
    lead: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
    },
    channelGrid: {
      gap: 8,
    },
    channelCard: {
      alignItems: "center",
      backgroundColor: isDark ? "#1A1A1A" : theme.colors.surface,
      borderRadius: 8,
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    channelIcon: {
      alignItems: "center",
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    channelCopy: {
      flex: 1,
      gap: 2,
    },
    channelLabel: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
    },
    channelHint: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
    },
    socialBlock: {
      gap: 14,
      width: "100%",
    },
    socialDivider: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
    },
    socialLine: {
      backgroundColor: isDark ? "rgba(255,255,255,0.10)" : theme.colors.border,
      flex: 1,
      height: StyleSheet.hairlineWidth,
    },
    socialLabel: {
      color: theme.colors.textMuted,
      flexShrink: 0,
      fontFamily: F.medium,
      fontSize: 11,
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    socialButtons: {
      gap: 10,
      width: "100%",
    },
    inlineBack: {
      alignItems: "center",
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 2,
      marginBottom: -2,
    },
    inlineBackText: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
    },
    channelTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 20,
      letterSpacing: -0.3,
    },
    inputShell: {
      alignItems: "center",
      backgroundColor: isDark ? "#1A1A1A" : theme.colors.surface,
      borderRadius: 8,
      flexDirection: "row",
      gap: 10,
      minHeight: 56,
      paddingHorizontal: 14,
    },
    input: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 16,
      padding: 0,
    },
    searchBtn: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 8,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 52,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    searchBtnDisabled: {
      opacity: 0.4,
    },
    searchBtnText: {
      color: isDark ? "#080808" : "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 15,
    },
    matchCard: {
      gap: 12,
      paddingVertical: 2,
    },
    matchHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
    },
    matchCopy: {
      flex: 1,
      gap: 2,
    },
    matchUsername: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    matchName: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
    },
    matchVia: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 11,
      textTransform: "capitalize",
    },
    pathList: {
      gap: 8,
    },
    pathBtn: {
      alignItems: "center",
      backgroundColor: isDark ? "#1A1A1A" : theme.colors.surface,
      borderRadius: 8,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    pathIcon: {
      alignItems: "center",
      height: 24,
      justifyContent: "center",
      width: 24,
    },
    pathCopy: {
      flex: 1,
      gap: 2,
    },
    pathLabel: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
    },
    pathDetail: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
    },
    emptyCard: {
      gap: 8,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 19,
    },
    secondaryBtn: {
      alignSelf: "flex-start",
      marginTop: 4,
      paddingVertical: 8,
    },
    secondaryBtnText: {
      color: theme.colors.primary,
      fontFamily: F.medium,
      fontSize: 14,
    },
    noticeCard: {
      backgroundColor: isDark
        ? "rgba(255, 111, 34, 0.12)"
        : "rgba(71, 88, 240, 0.10)",
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    noticeText: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    errorCard: {
      backgroundColor: theme.colors.errorSoft,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
    },
    footer: {
      alignItems: "center",
      gap: 6,
      marginTop: 8,
      paddingTop: 4,
      width: "100%",
    },
    footerHit: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 36,
      paddingHorizontal: 12,
    },
    footerLink: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
    },
    footerMuted: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      opacity: 0.85,
      textAlign: "center",
    },
    pressed: {
      opacity: 0.72,
    },
  });
}
