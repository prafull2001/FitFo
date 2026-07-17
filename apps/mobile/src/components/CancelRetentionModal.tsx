import { useMemo } from "react";
import { FitFoModal } from "../lib/appInsets";
import {
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";

import type { CancelReasonId } from "../lib/cancelFeedback";
import {
  getCancelRetentionBody,
  getCancelRetentionHeadline,
  getCancelRetentionPromoCode,
} from "../lib/manageProRetention";
import { getTheme, type ThemeMode } from "../theme";

interface CancelRetentionModalProps {
  visible: boolean;
  cancelReason?: CancelReasonId | null;
  onAcceptOffer: (promoCode: string) => void;
  onContinueCancel: () => void;
  onClose: () => void;
  themeMode?: ThemeMode;
}

export function CancelRetentionModal({
  visible,
  cancelReason = null,
  onAcceptOffer,
  onContinueCancel,
  onClose,
  themeMode = "dark",
}: CancelRetentionModalProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const promoCode = getCancelRetentionPromoCode();
  const headline = getCancelRetentionHeadline(cancelReason);
  const body = getCancelRetentionBody(cancelReason);

  const handleCopyCode = async () => {
    await Clipboard.setStringAsync(promoCode);
    onAcceptOffer(promoCode);
  };

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onClose}
    >
      <Pressable accessibilityLabel="Dismiss" onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={(event) => event.stopPropagation()} style={styles.card}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onClose}
            style={styles.closeButton}
          >
            <Ionicons color={theme.colors.textMuted} name="close" size={20} />
          </Pressable>

          <View style={styles.iconWrap}>
            <Ionicons color={theme.colors.primary} name="gift-outline" size={24} />
          </View>
          <Text accessibilityRole="header" style={styles.title}>
            Are you sure?
          </Text>
          <Text style={styles.headline}>{headline}</Text>
          <Text style={styles.body}>{body}</Text>

          <View style={styles.codeCard}>
            <Text style={styles.codeLabel}>Your promo code</Text>
            <Text style={styles.codeValue}>{promoCode}</Text>
          </View>

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void handleCopyCode();
            }}
            style={({ pressed }) => [
              styles.primaryButton,
              pressed ? styles.primaryButtonPressed : null,
            ]}
          >
            <Text style={styles.primaryButtonText}>Copy code and keep Pro</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={onContinueCancel}
            style={({ pressed }) => [
              styles.secondaryButton,
              pressed ? styles.secondaryButtonPressed : null,
            ]}
          >
            <Text style={styles.secondaryButtonText}>Continue to cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.overlay,
      padding: 24,
    },
    card: {
      width: "100%",
      maxWidth: 400,
      borderRadius: 28,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 10,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    closeButton: {
      position: "absolute",
      top: 14,
      right: 14,
      zIndex: 2,
      height: 32,
      width: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    iconWrap: {
      alignSelf: "center",
      height: 48,
      width: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      marginTop: 8,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
      textAlign: "center",
    },
    headline: {
      color: theme.colors.primary,
      fontSize: 16,
      lineHeight: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
    },
    codeCard: {
      marginTop: 6,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      paddingVertical: 14,
      paddingHorizontal: 16,
      alignItems: "center",
      gap: 4,
    },
    codeLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    codeValue: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 2,
    },
    primaryButton: {
      marginTop: 8,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 14,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    primaryButtonPressed: {
      opacity: 0.92,
    },
    primaryButtonText: {
      color: "#1A0A02",
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    secondaryButton: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 12,
    },
    secondaryButtonPressed: {
      opacity: 0.75,
    },
    secondaryButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textDecorationLine: "underline",
    },
  });
