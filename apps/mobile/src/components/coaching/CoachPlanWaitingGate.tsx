import { useEffect, useMemo, useState, type ReactNode } from "react";
import { FitFoModal } from "../../lib/appInsets";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  formatCoachDisplayName,
  isDuoCoachingIdentity,
} from "../../lib/coachingCommunityDisplay";
import { resolveCommunityAvatarSource } from "../../lib/communityFacepile";
import { resolveCreatorAvatarOrNull, resolveDuoAvatarUrls } from "../../lib/creatorWorkouts";
import {
  coachWaitModalBody,
  coachWaitModalTitle,
  readCoachWaitModalDismissed,
  writeCoachWaitModalDismissed,
  type CoachWaitIdentity,
} from "../../lib/coachingWaitState";
import { getTheme, type ThemeMode } from "../../theme";
import type { CoachingPlanDelivery } from "../../types";

interface CoachPlanWaitingGateProps {
  themeMode?: ThemeMode;
  coachName: string;
  coachPhotoUrl?: string | null;
  coachHandle?: string | null;
  coachId?: string | null;
  communityName?: string | null;
  /** Resolved duo headshots (Jacob & Nuno, or entitlement.directCoaches). */
  duoAvatarUrls?: string[] | null;
  /** Length of entitlement.directCoaches when present (2+ ⇒ 2:1). */
  directCoachCount?: number | null;
  clientId?: string | null;
  waiting: boolean;
  planDelivery?: CoachingPlanDelivery | null;
  variant: "plan" | "nutrition";
  /** Full empty state (plan tab) vs compact note at bottom (nutrition logging). */
  placement?: "top" | "footer";
  /** When false (e.g. coaching tab not focused), keep the banner but never overlay the app. */
  surfaceActive?: boolean;
  /** Secondary action under the empty state (e.g. edit questionnaire). */
  action?: ReactNode;
}

export function CoachPlanWaitingGate({
  themeMode = "dark",
  coachName,
  coachPhotoUrl = null,
  coachHandle = null,
  coachId = null,
  communityName = null,
  duoAvatarUrls = null,
  directCoachCount = null,
  clientId = null,
  waiting,
  planDelivery = null,
  variant,
  placement = "top",
  surfaceActive = true,
  action = null,
}: CoachPlanWaitingGateProps) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const [modalVisible, setModalVisible] = useState(false);
  const waitIdentity: CoachWaitIdentity = useMemo(
    () => ({
      coachName,
      handle: coachHandle,
      communityName,
      duoAvatarUrls,
      directCoachCount,
    }),
    [coachHandle, coachName, communityName, directCoachCount, duoAvatarUrls],
  );
  const isDuo = isDuoCoachingIdentity(waitIdentity);
  const displayName = formatCoachDisplayName({
    coachName,
    handle: coachHandle,
    communityName,
    fallback: isDuo ? "Your coaches" : "Your coach",
  });
  const coachFace = (
    <CoachFace
      coachName={displayName}
      coachPhotoUrl={coachPhotoUrl}
      coachHandle={coachHandle}
      coachId={coachId}
      communityName={communityName}
      duoAvatarUrls={duoAvatarUrls}
      isDuo={isDuo}
      styles={s}
      theme={theme}
    />
  );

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

  const isReview = planDelivery?.status === "pending_review";
  const coachLabel = displayName;
  const title =
    variant === "nutrition"
      ? isReview
        ? isDuo
          ? "Your coaches are reviewing"
          : "Your coach is reviewing"
        : "Building your meal plan"
      : coachWaitModalTitle(planDelivery, coachName, waitIdentity);
  const body = coachWaitModalBody(planDelivery, coachName, waitIdentity);

  const steps =
    variant === "plan"
      ? [
          {
            icon: "document-text-outline" as const,
            label: "Your questionnaire is in",
          },
          {
            icon: isReview ? ("eye-outline" as const) : ("construct-outline" as const),
            label: isReview
              ? isDuo
                ? `${coachLabel} are reviewing the program`
                : `${coachLabel} is reviewing the program`
              : isDuo
                ? `${coachLabel} are building your training plan`
                : `${coachLabel} is building your training plan`,
          },
          {
            icon: "notifications-outline" as const,
            label: "We'll notify you the moment it's ready",
          },
        ]
      : [
          {
            icon: "document-text-outline" as const,
            label: "Your questionnaire is in",
          },
          {
            icon: "restaurant-outline" as const,
            label: isDuo
              ? `${coachLabel} are building your meal plan`
              : `${coachLabel} is building your meal plan`,
          },
          {
            icon: "notifications-outline" as const,
            label: "We'll notify you the moment it's ready",
          },
        ];

  const waitModal = (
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
          <View style={s.modalFace}>{coachFace}</View>
          <Text style={s.modalTitle}>{title}</Text>
          <Text style={s.modalBody}>{body}</Text>
        </View>
      </View>
    </FitFoModal>
  );

  if (placement === "footer") {
    return (
      <>
        {waitModal}
        <View style={s.footerBanner}>
          <Ionicons color={theme.colors.primary} name="hourglass-outline" size={16} />
          <Text style={s.footerBody} numberOfLines={2}>
            Plan in progress. We&apos;ll notify you when it&apos;s ready.
          </Text>
        </View>
      </>
    );
  }

  return (
    <>
      {waitModal}
      <View style={s.emptyState}>
        <View style={s.emptyHero}>
          <View style={s.emptyFace}>{coachFace}</View>
          <Text style={s.emptyEyebrow}>In progress</Text>
          <Text style={s.emptyTitle}>{title}</Text>
          <Text style={s.emptyBody}>{body}</Text>
        </View>

        <View style={s.stepsCard}>
          <Text style={s.stepsLabel}>What happens next</Text>
          {steps.map((step, index) => (
            <View
              key={step.label}
              style={[s.stepRow, index === steps.length - 1 ? s.stepRowLast : null]}
            >
              <View style={s.stepIcon}>
                <Ionicons color={theme.colors.primary} name={step.icon} size={18} />
              </View>
              <Text style={s.stepText}>{step.label}</Text>
            </View>
          ))}
        </View>

        {action ? <View style={s.actionWrap}>{action}</View> : null}
      </View>
    </>
  );
}

function CoachFace({
  coachName,
  coachPhotoUrl,
  coachHandle,
  coachId,
  communityName,
  duoAvatarUrls,
  isDuo,
  styles,
  theme,
}: {
  coachName: string;
  coachPhotoUrl?: string | null;
  coachHandle?: string | null;
  coachId?: string | null;
  communityName?: string | null;
  duoAvatarUrls?: string[] | null;
  isDuo: boolean;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const duoUrls = isDuo
    ? resolveDuoAvatarUrls({
        apiUrls: duoAvatarUrls,
        communityName: communityName || coachName,
        avatarUrl: coachPhotoUrl ?? null,
        handle: coachHandle ?? null,
      }) ??
      (duoAvatarUrls && duoAvatarUrls.length >= 2
        ? duoAvatarUrls.slice(0, 2).filter(Boolean)
        : null)
    : null;

  if (duoUrls && duoUrls.length >= 2) {
    return (
      <View style={styles.duoWrap}>
        {duoUrls.slice(0, 2).map((url, index) => (
          <View
            key={`${url}-${index}`}
            style={[styles.duoAvatar, index === 0 ? styles.duoLead : styles.duoTrail]}
          >
            <Image
              source={resolveCommunityAvatarSource(url)}
              style={styles.avatarImage}
              contentFit="cover"
              transition={0}
            />
          </View>
        ))}
      </View>
    );
  }

  const remote = coachPhotoUrl?.trim();
  const avatarSource = remote
    ? { uri: remote }
    : resolveCreatorAvatarOrNull({
        handle: coachHandle,
        id: coachId,
        avatarUrl: coachPhotoUrl,
        preferRemote: true,
      });

  return (
    <View style={styles.avatar}>
      {avatarSource ? (
        <Image
          source={avatarSource}
          style={styles.avatarImage}
          contentFit="cover"
          transition={0}
        />
      ) : (
        <Ionicons color={theme.colors.primary} name="person" size={36} />
      )}
    </View>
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
    modalFace: {
      marginTop: 8,
      marginBottom: 2,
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
    emptyState: {
      flexGrow: 1,
      justifyContent: "center",
      gap: 28,
      paddingTop: 20,
      paddingBottom: 12,
      minHeight: 420,
    },
    emptyHero: {
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 8,
    },
    emptyFace: {
      marginBottom: 6,
    },
    avatar: {
      width: 88,
      height: 88,
      borderRadius: 44,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
      borderWidth: 2,
      borderColor: mode === "dark" ? "rgba(255,111,34,0.45)" : "rgba(71,88,240,0.35)",
    },
    avatarImage: {
      width: "100%",
      height: "100%",
    },
    duoWrap: {
      width: 110,
      height: 88,
      alignItems: "center",
      justifyContent: "center",
    },
    duoAvatar: {
      position: "absolute",
      width: 72,
      height: 72,
      borderRadius: 36,
      overflow: "hidden",
      borderWidth: 2,
      borderColor: c.background,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    duoLead: { left: 0, zIndex: 2 },
    duoTrail: { right: 0, zIndex: 1 },
    emptyEyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.primary,
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 24,
      lineHeight: 30,
      color: c.textPrimary,
      textAlign: "center",
    },
    emptyBody: {
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
      textAlign: "center",
      maxWidth: 300,
    },
    stepsCard: {
      borderRadius: 18,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 6,
      gap: 0,
    },
    stepsLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
      color: c.textMuted,
      marginBottom: 10,
    },
    stepRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    stepRowLast: {
      borderBottomWidth: 0,
    },
    stepIcon: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
    },
    stepText: {
      flex: 1,
      fontFamily: F.semiBold,
      fontSize: 14,
      lineHeight: 20,
      color: c.textPrimary,
    },
    actionWrap: {
      gap: 8,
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
