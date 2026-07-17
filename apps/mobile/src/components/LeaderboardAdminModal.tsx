import { Pressable, StyleSheet, View } from "react-native";
import { FitFoModal } from "../lib/appInsets";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "./LocalizedText";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

type FitFoAdmin = {
  id: string;
  name: string;
  handle: string;
  status: string;
  persona: string;
  initials: string;
};

/** Hardcoded for now — not loaded from the API. */
const FITFO_ADMINS: readonly FitFoAdmin[] = [
  {
    id: "franco",
    name: "Franco",
    handle: "franco",
    status: "In the codebase",
    persona: "Architects the product, ships at midnight, still hits legs.",
    initials: "F",
  },
  {
    id: "nate",
    name: "Nate",
    handle: "nate",
    status: "Monitoring live",
    persona: "Keeps infra breathing while Franco deploys chaos.",
    initials: "N",
  },
] as const;

function AdminPersonaCard({
  admin,
  theme,
}: {
  admin: FitFoAdmin;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createCardStyles(theme);

  return (
    <View style={styles.card}>
      <View style={styles.avatar}>
        <Text style={styles.avatarInitials} translate={false}>
          {admin.initials}
        </Text>
      </View>

      <View style={styles.copy}>
        <View style={styles.nameRow}>
          <Text style={styles.name} translate={false}>
            {admin.name}
          </Text>
          <Text style={styles.handle} translate={false}>
            @{admin.handle}
          </Text>
        </View>
        <Text numberOfLines={1} style={styles.status} translate={false}>
          {admin.status}
        </Text>
        <Text numberOfLines={1} style={styles.persona} translate={false}>
          {admin.persona}
        </Text>
      </View>

      <Text style={styles.adminBadge} translate={false}>
        Admin
      </Text>
    </View>
  );
}

export function LeaderboardAdminModal({
  onClose,
  themeMode = "dark",
  visible,
}: {
  onClose: () => void;
  themeMode?: ThemeMode;
  visible: boolean;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  return (
    <FitFoModal animationType="fade" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close admin roster"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.modalShell}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} translate={false}>
                Admins
              </Text>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.closeButton,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Ionicons color={theme.colors.textSecondary} name="close" size={16} />
              </Pressable>
            </View>

            <View style={styles.adminList}>
              {FITFO_ADMINS.map((admin) => (
                <AdminPersonaCard key={admin.id} admin={admin} theme={theme} />
              ))}
            </View>
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0, 0, 0, 0.55)",
      justifyContent: "center",
      paddingHorizontal: 28,
    },
    modalShell: {
      width: "100%",
    },
    modalCard: {
      backgroundColor: theme.mode === "dark" ? "#141414" : theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      paddingBottom: 10,
      paddingHorizontal: 14,
      paddingTop: 12,
    },
    modalHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      marginBottom: 10,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.3,
    },
    closeButton: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 12,
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    adminList: {
      gap: 6,
    },
    pressed: {
      opacity: 0.82,
    },
  });
}

function createCardStyles(theme: ReturnType<typeof getTheme>) {
  return StyleSheet.create({
    card: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    avatar: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    avatarInitials: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    copy: {
      flex: 1,
      gap: 1,
      minWidth: 0,
    },
    nameRow: {
      alignItems: "baseline",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
    },
    name: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: -0.15,
    },
    handle: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    status: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 11,
    },
    persona: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 11,
      lineHeight: 14,
    },
    adminBadge: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 9,
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
  });
}
