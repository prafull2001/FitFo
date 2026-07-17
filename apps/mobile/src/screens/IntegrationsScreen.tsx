import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { AppleHealthCard } from "../components/AppleHealthCard";
import { WhoopCard } from "../components/WhoopCard";
import { useScreenTopInset } from "../lib/appInsets";
import { F } from "../lib/fonts";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";

interface IntegrationsScreenProps {
  accessToken?: string | null;
  onBack: () => void;
  themeMode?: ThemeMode;
}

export function IntegrationsScreen({
  accessToken = null,
  onBack,
  themeMode = "dark",
}: IntegrationsScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const topInset = useScreenTopInset(4);
  const tabBarScrollPad = useTabBarScrollPadding();

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        { paddingTop: topInset, paddingBottom: tabBarScrollPad },
      ]}
      showsVerticalScrollIndicator={false}
      style={styles.container}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={styles.backButton}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Integrations</Text>
          <Text style={styles.headerSubtitle}>
            Health and training apps
          </Text>
        </View>
      </View>

      <View style={styles.group}>
        <AppleHealthCard embedded themeMode={themeMode} />
        <WhoopCard
          embedded
          accessToken={accessToken}
          themeMode={themeMode}
        />
      </View>
    </ScrollView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    content: {
      gap: 18,
      paddingHorizontal: 16,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
      paddingTop: 4,
    },
    backButton: {
      alignItems: "center",
      height: 36,
      justifyContent: "center",
      marginLeft: -6,
      width: 36,
    },
    headerCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 20,
      letterSpacing: -0.3,
    },
    headerSubtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    group: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: "hidden",
    },
  });
