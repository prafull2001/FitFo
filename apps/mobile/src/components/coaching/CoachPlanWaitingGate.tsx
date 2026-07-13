import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  coachWaitModalBody,
  coachWaitModalTitle,
  readCoachWaitModalDismissed,
  writeCoachWaitModalDismissed,
} from "../../lib/coachingWaitState";
import { getTheme, type ThemeMode } from "../../theme";
import type { CoachingPlanDelivery } from "../../types";

const COMING_SOON_PLAN = [
  "Custom training split built from your questionnaire",
  "Sets, reps, and coaching notes for every exercise",
  "Weekly check-ins that unlock the next phase",
  "One-tap start for each session from the app",
] as const;

const COMING_SOON_NUTRITION = [
  "Daily calorie and macro targets from your coach",
  "Meals matched to your goal phase",
  "Food logging against your targets",
  "Hydration and step goals in one place",
] as const;

interface CoachPlanWaitingGateProps {
  themeMode?: ThemeMode;
  coachName: string;
  clientId?: string | null;
  waiting: boolean;
  planDelivery?: CoachingPlanDelivery | null;
  variant: "plan" | "nutrition";
  /** Full banner at top (plan tab) vs compact note at bottom (nutrition logging). */
  placement?: "top" | "footer";
}

export function CoachPlanWaitingGate({
  themeMode = "dark",
  coachName,
  clientId = null,
  waiting,
  planDelivery = null,
  variant,
  placement = "top",
}: CoachPlanWaitingGateProps) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const [modalVisible, setModalVisible] = useState(false);

  useEffect(() => {
    if (!waiting) {
      setModalVisible(false);
      return;
    }
    let cancelled = false;
    void readCoachWaitModalDismissed(clientId).then((dismissed) => {
      if (!cancelled && !dismissed) {
        setModalVisible(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [clientId, waiting]);

  const dismissModal = () => {
    setModalVisible(false);
    void writeCoachWaitModalDismissed(clientId);
  };

  if (!waiting) return null;

  const waitingTitle =
    variant === "plan"
      ? `${coachName} is building your training plan`
      : `${coachName} is building your nutrition plan`;

  if (placement === "footer") {
    return (
      <>
        <Modal animationType="fade" onRequestClose={dismissModal} transparent visible={modalVisible}>
          <View style={s.overlay}>
            <View style={s.sheet}>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                hitSlop={10}
                onPress={dismissModal}
                style={s.closeBtn}
              >
                <Ionicons color={theme.colors.textMuted} name="close" size={22} />
              </Pressable>
              <View style={s.modalIcon}>
                <Ionicons color={theme.colors.primary} name="hourglass-outline" size={28} />
              </View>
              <Text style={s.modalTitle}>{coachWaitModalTitle(planDelivery, coachName)}</Text>
              <Text style={s.modalBody}>{coachWaitModalBody(planDelivery, coachName)}</Text>
            </View>
          </View>
        </Modal>

        <View style={s.footerBanner}>
          <Ionicons color={theme.colors.primary} name="hourglass-outline" size={18} />
          <View style={s.footerCopy}>
            <Text style={s.footerTitle}>{waitingTitle}</Text>
            <Text style={s.footerBody}>
              Keep logging meals now — we&apos;ll notify you when your coach&apos;s plan is ready.
            </Text>
          </View>
        </View>
      </>
    );
  }

  return (
    <>
      <Modal animationType="fade" onRequestClose={dismissModal} transparent visible={modalVisible}>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={10}
              onPress={dismissModal}
              style={s.closeBtn}
            >
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
            <View style={s.modalIcon}>
              <Ionicons color={theme.colors.primary} name="hourglass-outline" size={28} />
            </View>
            <Text style={s.modalTitle}>{coachWaitModalTitle(planDelivery, coachName)}</Text>
            <Text style={s.modalBody}>{coachWaitModalBody(planDelivery, coachName)}</Text>
          </View>
        </View>
      </Modal>

      <View style={s.comingSoonBox}>
        <View style={s.comingSoonHead}>
          <Ionicons color={theme.colors.primary} name="hourglass-outline" size={18} />
          <Text style={s.comingSoonLabel} translate={false}>
            COMING SOON
          </Text>
        </View>
        <Text style={s.comingSoonTitle}>{waitingTitle}</Text>
        <Text style={s.comingSoonBody}>{coachWaitModalBody(planDelivery, coachName)}</Text>
        <View style={s.comingSoonList}>
          {(variant === "plan" ? COMING_SOON_PLAN : COMING_SOON_NUTRITION).map((line) => (
            <View key={line} style={s.comingSoonRow}>
              <View style={s.comingSoonDot} />
              <Text style={s.comingSoonItem}>{line}</Text>
            </View>
          ))}
        </View>
        <View style={s.comingSoonFooter}>
          <Ionicons color={theme.colors.primary} name="notifications-outline" size={14} />
          <Text style={s.comingSoonFooterText}>We'll notify you when it's ready.</Text>
        </View>
      </View>
    </>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.62)",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    sheet: {
      width: "100%",
      maxWidth: 360,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      paddingHorizontal: 22,
      paddingTop: 18,
      paddingBottom: 22,
      gap: 10,
      alignItems: "center",
    },
    closeBtn: {
      position: "absolute",
      top: 12,
      right: 12,
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
    },
    modalIcon: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
      marginTop: 8,
    },
    modalTitle: {
      fontFamily: F.bold,
      fontSize: 20,
      lineHeight: 26,
      color: c.textPrimary,
      textAlign: "center",
    },
    modalBody: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 21,
      color: c.textSecondary,
      textAlign: "center",
    },
    comingSoonBox: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.38)",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(255,111,34,0.10)",
      paddingHorizontal: 16,
      paddingVertical: 16,
      gap: 10,
    },
    comingSoonHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    comingSoonLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      color: c.primary,
    },
    comingSoonTitle: {
      fontFamily: F.bold,
      fontSize: 18,
      lineHeight: 24,
      color: c.textPrimary,
    },
    comingSoonBody: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      color: c.textSecondary,
    },
    comingSoonList: {
      gap: 8,
      paddingTop: 2,
    },
    comingSoonRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    comingSoonDot: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: c.primary,
      marginTop: 6,
    },
    comingSoonItem: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      color: c.textPrimary,
    },
    comingSoonFooter: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: "rgba(255,111,34,0.25)",
      paddingTop: 10,
      marginTop: 2,
    },
    comingSoonFooterText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: c.primary,
    },
    footerBanner: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.28)",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.10)" : "rgba(255,111,34,0.08)",
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    footerCopy: {
      flex: 1,
      gap: 4,
    },
    footerTitle: {
      fontFamily: F.bold,
      fontSize: 14,
      lineHeight: 19,
      color: c.textPrimary,
    },
    footerBody: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: c.textSecondary,
    },
  });
}
