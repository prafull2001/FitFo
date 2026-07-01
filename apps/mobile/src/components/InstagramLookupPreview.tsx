import { Image, StyleSheet, View } from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import {
  formatInstagramFollowers,
  type InstagramLookupResponse,
} from "../lib/instagramLookup";
import { getTheme, type ThemeMode } from "../theme";

export function InstagramLookupPreview({
  loading,
  preview,
  themeMode = "dark",
}: {
  loading: boolean;
  preview: InstagramLookupResponse | null;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  if (loading) {
    return (
      <View style={styles.card}>
        <Text style={styles.muted}>Checking Instagram...</Text>
      </View>
    );
  }

  if (!preview) {
    return null;
  }

  if (preview.status === "valid") {
    const followers = formatInstagramFollowers(preview.followers_count);
    return (
      <View style={[styles.card, styles.cardValid]}>
        <View style={styles.validHeader}>
          <Ionicons color={theme.colors.success} name="checkmark-circle" size={18} />
          <Text style={styles.validTitle}>Found @{preview.username}</Text>
        </View>
        <View style={styles.validBody}>
          {preview.profile_picture_url ? (
            <Image
              source={{ uri: preview.profile_picture_url }}
              style={styles.avatar}
            />
          ) : (
            <View style={[styles.avatar, styles.avatarPlaceholder]}>
              <Ionicons color={theme.colors.textMuted} name="person" size={22} />
            </View>
          )}
          <View style={styles.validCopy}>
            <Text numberOfLines={1} style={styles.displayName}>
              {preview.display_name || preview.username}
            </Text>
            {followers ? <Text style={styles.meta}>{followers}</Text> : null}
            {preview.is_private ? (
              <Text style={styles.metaWarning}>
                We found the account, but limited info is available
              </Text>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  if (preview.status === "invalid") {
    return (
      <View style={[styles.card, styles.cardInvalid]}>
        <View style={styles.row}>
          <Ionicons color={theme.colors.error} name="close-circle" size={18} />
          <Text style={styles.invalidText}>Couldn&apos;t find that Instagram account</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.card, styles.cardUnavailable]}>
      <View style={styles.row}>
        <Ionicons color={theme.colors.warning} name="alert-circle" size={18} />
        <Text style={styles.unavailableText}>
          Couldn&apos;t check Instagram right now. You can still save it.
        </Text>
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    card: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 14,
      gap: 10,
    },
    cardValid: {
      borderColor: `${theme.colors.success}55`,
    },
    cardInvalid: {
      borderColor: `${theme.colors.error}44`,
    },
    cardUnavailable: {
      borderColor: `${theme.colors.warning}44`,
    },
    muted: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    validHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    validTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 14,
      fontWeight: "800",
      minWidth: 0,
    },
    validBody: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 12,
    },
    avatar: {
      width: 48,
      height: 48,
      borderRadius: 14,
      backgroundColor: theme.colors.surface,
    },
    avatarPlaceholder: {
      alignItems: "center",
      justifyContent: "center",
    },
    validCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    displayName: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    meta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    metaWarning: {
      color: theme.colors.warning,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    invalidText: {
      flex: 1,
      color: theme.colors.error,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    unavailableText: {
      flex: 1,
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
  });
}
