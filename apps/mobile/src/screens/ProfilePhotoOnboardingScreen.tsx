import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { ProfileAvatarCircle } from "../components/ProfileAvatarCircle";
import { useScreenTopInset } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface ProfilePhotoOnboardingScreenProps {
  avatarUrl?: string | null;
  avatarRevision?: string | null;
  fallbackInitials?: string;
  isBusy?: boolean;
  onBack?: () => void;
  onContinue: () => void;
  onManagePhoto: () => void;
  onSkip: () => void;
  themeMode?: ThemeMode;
}

export function ProfilePhotoOnboardingScreen({
  avatarUrl = null,
  avatarRevision = null,
  fallbackInitials = "F",
  isBusy = false,
  onBack,
  onContinue,
  onManagePhoto,
  onSkip,
  themeMode = "dark",
}: ProfilePhotoOnboardingScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(8);
  const hasPhoto = Boolean(avatarUrl?.trim());

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: topInset }]}>
        {onBack ? (
          <Pressable
            accessibilityLabel="Go back from profile photo setup"
            accessibilityRole="button"
            disabled={isBusy}
            hitSlop={8}
            onPress={onBack}
            style={({ pressed }) => [
              styles.headerSide,
              isBusy && styles.headerSideDisabled,
              pressed && styles.headerSidePressed,
            ]}
          >
            <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={24} />
          </Pressable>
        ) : (
          <View style={styles.headerSide} />
        )}

        <Pressable
          accessibilityLabel="Skip profile photo setup"
          accessibilityRole="button"
          disabled={isBusy}
          hitSlop={8}
          onPress={onSkip}
          style={({ pressed }) => [
            styles.headerSide,
            styles.headerSideRight,
            isBusy && styles.headerSideDisabled,
            pressed && styles.headerSidePressed,
          ]}
        >
          <Text style={styles.headerSkipText}>Skip</Text>
        </Pressable>
      </View>

      <View style={styles.content}>
        <Text style={styles.title}>Profile photo</Text>
        <Text style={styles.subtitle}>
          Optional. Add a photo so friends recognize you on FitFo.
        </Text>

        <View style={styles.avatarSection}>
          <View style={styles.avatarShell}>
            <Pressable
              accessibilityHint={
                hasPhoto
                  ? "Choose a different photo from your library or camera."
                  : "Add a profile photo from your library or camera."
              }
              accessibilityLabel="Profile photo"
              accessibilityRole="button"
              disabled={isBusy}
              hitSlop={8}
              onPress={onManagePhoto}
              style={({ pressed }) => [
                styles.avatar,
                pressed ? styles.avatarPressed : null,
                isBusy ? styles.avatarMuted : null,
              ]}
            >
              <ProfileAvatarCircle
                diameter={120}
                fallbackInitials={fallbackInitials}
                initialsBackgroundColor={theme.colors.surfaceMuted}
                initialsColor={theme.colors.textPrimary}
                revision={avatarRevision}
                uri={avatarUrl}
              />
              {isBusy ? (
                <View style={styles.avatarBusyOverlay}>
                  <ActivityIndicator color={theme.colors.surface} />
                </View>
              ) : null}
            </Pressable>
            {!isBusy ? (
              <View pointerEvents="none" style={styles.avatarEditBadge}>
                <Ionicons color={theme.colors.surface} name="camera" size={16} />
              </View>
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            disabled={isBusy}
            onPress={onManagePhoto}
            style={({ pressed }) => [
              styles.secondaryButton,
              isBusy && styles.secondaryButtonDisabled,
              pressed && !isBusy && styles.secondaryButtonPressed,
            ]}
          >
            <Text style={styles.secondaryButtonText}>
              {hasPhoto ? "Change photo" : "Add photo"}
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Pressable
          accessibilityRole="button"
          disabled={isBusy}
          onPress={onContinue}
          style={({ pressed }) => [
            styles.primaryButton,
            isBusy && styles.primaryButtonDisabled,
            pressed && !isBusy && styles.primaryButtonPressed,
          ]}
        >
          {isBusy ? (
            <ActivityIndicator color={theme.colors.surface} size="small" />
          ) : (
            <Text style={styles.primaryButtonText}>Continue</Text>
          )}
        </Pressable>
      </View>
    </View>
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
    headerSideRight: {
      alignItems: "flex-end",
    },
    headerSideDisabled: {
      opacity: 0.5,
    },
    headerSidePressed: {
      opacity: 0.65,
    },
    headerSkipText: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 16,
    },
    content: {
      flex: 1,
      gap: 12,
      paddingHorizontal: 24,
      paddingTop: 12,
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
      marginBottom: 16,
    },
    avatarSection: {
      alignItems: "center",
      gap: 18,
      paddingTop: 28,
    },
    avatarShell: {
      height: 120,
      position: "relative",
      width: 120,
    },
    avatar: {
      alignItems: "center",
      borderColor: theme.colors.borderSoft,
      borderRadius: 60,
      borderWidth: StyleSheet.hairlineWidth,
      height: 120,
      justifyContent: "center",
      overflow: "hidden",
      width: 120,
    },
    avatarPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.98 }],
    },
    avatarMuted: {
      opacity: 0.82,
    },
    avatarBusyOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      backgroundColor: "rgba(0,0,0,0.38)",
      borderRadius: 999,
      justifyContent: "center",
    },
    avatarEditBadge: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.background,
      borderRadius: 16,
      borderWidth: 2,
      bottom: 2,
      height: 32,
      justifyContent: "center",
      position: "absolute",
      right: 2,
      width: 32,
    },
    secondaryButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 40,
      paddingHorizontal: 12,
    },
    secondaryButtonDisabled: {
      opacity: 0.5,
    },
    secondaryButtonPressed: {
      opacity: 0.7,
    },
    secondaryButtonText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 16,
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
