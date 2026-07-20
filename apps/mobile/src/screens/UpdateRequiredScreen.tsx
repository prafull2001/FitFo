import { useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";

import { F } from "../lib/fonts";
import { getAppVersionPlatform, getNativeAppVersion } from "../lib/appVersion";
import { getStoreUpdateUrl } from "../lib/storeUrls";
import { STORE_NAME } from "../lib/storeCopy";
import { getTheme, type ThemeMode } from "../theme";

const APP_ICON = require("../../assets/vector-no-bg.png");
const SUPPORT_EMAIL = "support@fitfo.app";

interface UpdateRequiredScreenProps {
  themeMode?: ThemeMode;
  onRecheck?: () => Promise<void>;
}

export function UpdateRequiredScreen({
  themeMode = "dark",
  onRecheck,
}: UpdateRequiredScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const currentVersion = getNativeAppVersion();
  const [isRechecking, setIsRechecking] = useState(false);

  const handleUpdate = () => {
    const url = getStoreUpdateUrl(getAppVersionPlatform());
    void Linking.openURL(url).catch(() => undefined);
  };

  const handleRecheck = () => {
    if (!onRecheck || isRechecking) {
      return;
    }
    setIsRechecking(true);
    void onRecheck().finally(() => {
      setIsRechecking(false);
    });
  };

  const handleContactSupport = () => {
    const subject = encodeURIComponent("FitFo update screen stuck");
    const body = encodeURIComponent(
      `Platform: ${Platform.OS}\nInstalled version: ${currentVersion || "unknown"}\n\nI updated/reinstalled but I'm still stuck on the update screen.`,
    );
    void Linking.openURL(
      `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`,
    ).catch(() => undefined);
  };

  return (
    <View style={styles.safeArea}>
      <View style={styles.container}>
        <Image
          accessibilityIgnoresInvertColors
          resizeMode="contain"
          source={APP_ICON}
          style={styles.logo}
        />
        <Text style={styles.title}>Update required</Text>
        <Text style={styles.body}>
          {`A newer version of FitFo is required. Update in ${STORE_NAME}, then return here and tap Check again.`}
        </Text>
        {currentVersion ? (
          <Text style={styles.versionMeta}>Installed version {currentVersion}</Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Update FitFo in ${STORE_NAME}`}
          onPress={handleUpdate}
          style={({ pressed }) => [
            styles.button,
            pressed ? styles.buttonPressed : null,
          ]}
        >
          <Text style={styles.buttonText}>Update App</Text>
        </Pressable>
        {onRecheck ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Check again after updating FitFo"
            disabled={isRechecking}
            onPress={handleRecheck}
            style={({ pressed }) => [
              styles.secondaryButton,
              pressed ? styles.buttonPressed : null,
              isRechecking ? styles.buttonDisabled : null,
            ]}
          >
            {isRechecking ? (
              <ActivityIndicator color={theme.colors.textPrimary} />
            ) : (
              <Text style={styles.secondaryButtonText}>Check again</Text>
            )}
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Contact FitFo support"
          onPress={handleContactSupport}
          style={({ pressed }) => [
            styles.linkButton,
            pressed ? styles.buttonPressed : null,
          ]}
        >
          <Text style={styles.linkButtonText}>Contact support</Text>
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    container: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 28,
      gap: 14,
    },
    logo: {
      width: 88,
      height: 88,
      marginBottom: 8,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      lineHeight: 34,
      fontFamily: F.bold,
      fontWeight: "800",
      textAlign: "center",
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 16,
      lineHeight: 22,
      fontFamily: F.medium,
      fontWeight: "500",
      textAlign: "center",
      maxWidth: 320,
    },
    versionMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: F.medium,
      fontWeight: "500",
      textAlign: "center",
    },
    button: {
      marginTop: 10,
      minHeight: 54,
      minWidth: 220,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    secondaryButton: {
      minHeight: 48,
      minWidth: 220,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    secondaryButtonText: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: F.bold,
      fontWeight: "700",
    },
    linkButton: {
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    linkButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 18,
      fontFamily: F.medium,
      fontWeight: "600",
      textDecorationLine: "underline",
      textAlign: "center",
    },
    buttonPressed: {
      opacity: 0.9,
    },
    buttonDisabled: {
      opacity: 0.6,
    },
    buttonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: F.bold,
      fontWeight: "800",
    },
  });
