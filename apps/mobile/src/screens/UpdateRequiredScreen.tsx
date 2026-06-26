import {
  Image,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { SafeAreaView } from "react-native-safe-area-context";

import { F } from "../lib/fonts";
import { getAppVersionPlatform, getNativeAppVersion } from "../lib/appVersion";
import { getStoreUpdateUrl } from "../lib/storeUrls";
import { STORE_NAME } from "../lib/storeCopy";
import { getTheme, type ThemeMode } from "../theme";

const APP_ICON = require("../../assets/vector-no-bg.png");

interface UpdateRequiredScreenProps {
  themeMode?: ThemeMode;
}

export function UpdateRequiredScreen({
  themeMode = "dark",
}: UpdateRequiredScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const currentVersion = getNativeAppVersion();

  const handleUpdate = () => {
    const url = getStoreUpdateUrl(getAppVersionPlatform());
    void Linking.openURL(url).catch(() => undefined);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <Image
          accessibilityIgnoresInvertColors
          resizeMode="contain"
          source={APP_ICON}
          style={styles.logo}
        />
        <Text style={styles.title}>Update required</Text>
        <Text style={styles.body}>
          {`Fitfo v2 is required. Update in ${STORE_NAME} to keep using Fitfo.`}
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
      </View>
    </SafeAreaView>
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
    buttonPressed: {
      opacity: 0.9,
    },
    buttonText: {
      color: theme.colors.surface,
      fontSize: 16,
      fontFamily: F.bold,
      fontWeight: "800",
    },
  });
