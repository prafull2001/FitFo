import { useEffect, useMemo, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import { Pressable, StyleSheet, View } from "react-native";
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

interface CoachPlanWaitingGateProps {
  themeMode?: ThemeMode;
  coachName: string;
  clientId?: string | null;
  waiting: boolean;
  planDelivery?: CoachingPlanDelivery | null;
  variant: "plan" | "nutrition";
  /** Full banner at top (plan tab) vs compact note at bottom (nutrition logging). */
  placement?: "top" | "footer";
  /** When false (e.g. coaching tab not focused), keep the banner but never overlay the app. */
  surfaceActive?: boolean;
}

export function CoachPlanWaitingGate({
  themeMode = "dark",
  coachName,
  clientId = null,
  waiting,
  planDelivery = null,
  variant,
  placement = "top",
  surfaceActive = true,
}: CoachPlanWaitingGateProps) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const [modalVisible, setModalVisible] = useState(false);

  useEffect(() => {
    if (!waiting || !surfaceActive) {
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
  }, [clientId, surfaceActive, waiting]);

  const dismissModal = () => {
    setModalVisible(false);
    void writeCoachWaitModalDismissed(clientId);
  };

  if (!waiting) return null;

  const waitingTitle =
    variant === "plan" ? "Building your training plan" : "Building your nutrition plan";

  if (placement === "footer") {
    return (
      <>
        <FitFoModal animationType="fade" onRequestClose={dismissModal} transparent visible={modalVisible}>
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
        </FitFoModal>

        <View style={s.footerBanner}>
          <Ionicons color={theme.colors.primary} name="hourglass-outline" size={16} />
          <Text style={s.footerBody} numberOfLines={2}>
            Plan in progress — we&apos;ll notify you when it&apos;s ready.
          </Text>
        </View>
      </>
    );
  }

  return (
    <>
      <FitFoModal animationType="fade" onRequestClose={dismissModal} transparent visible={modalVisible}>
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
      </FitFoModal>

      <View style={s.comingSoonBox}>
        <View style={s.comingSoonHead}>
          <Ionicons color={theme.colors.primary} name="hourglass-outline" size={18} />
          <Text style={s.comingSoonLabel} translate={false}>
            COMING SOON
          </Text>
        </View>
        <Text style={s.comingSoonTitle}>{waitingTitle}</Text>
        <Text style={s.comingSoonBody}>
          {coachWaitModalBody(planDelivery, coachName)}
        </Text>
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
      paddingHorizontal: 18,
      paddingVertical: 18,
      gap: 6,
    },
    comingSoonHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 22,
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
    footerBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.28)",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.10)" : "rgba(255,111,34,0.08)",
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    footerBody: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: c.textSecondary,
    },
  });
}
