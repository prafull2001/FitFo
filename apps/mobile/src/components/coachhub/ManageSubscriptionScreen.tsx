import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  Share,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  acceptCoachingRetentionOffer,
  cancelCoachingSubscription,
  fetchCommunityInvite,
  reactivateCoachingSubscription,
  type CoachingHubEntitlement,
  type CommunityInviteSummary,
} from "../../lib/api";
import { COACHING_PAGE, createCoachingPageStyles } from "../coaching/coachingTabStyles";
import { CANCEL_REASONS, type CancelReasonId } from "../../lib/cancelFeedback";
import { HubScreenHeader } from "./HubScreenHeader";
import { openCoachingCancelEmail } from "../../lib/helpEmail";
import {
  COACHING_PAYMENTS_BETA_MESSAGE,
  isJacobOrNunoUser,
} from "../../lib/coachingPaymentsBeta";

interface ManageSubscriptionScreenProps {
  accessToken: string;
  entitlement: CoachingHubEntitlement;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
  onChanged: () => void;
  userId?: string | null;
  userEmail?: string | null;
  username?: string | null;
}

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(Math.round(cents / 100));
}

export function ManageSubscriptionScreen({
  accessToken,
  entitlement,
  coachName,
  themeMode,
  onBack,
  onChanged,
  userId = null,
  userEmail = null,
  username = null,
}: ManageSubscriptionScreenProps) {
  const theme = getTheme(themeMode);
  const shared = createCoachingPageStyles(theme);
  const s = createStyles(themeMode);
  const c = theme.colors;
  const insets = useSafeAreaInsets();

  const sub = entitlement.subscription;
  const isSubscription = !!sub?.isSubscription;
  const billingActive = sub?.billingActive ?? false;
  const billingRequired = !!sub?.billingRequired;
  const canManageBilling = !!sub?.canManageBilling;
  const checkoutUrl = sub?.launchCheckoutUrl?.trim() || null;
  const priceLabel =
    sub?.priceCents != null ? `${formatMoney(sub.priceCents)} / mo` : "$100 / mo";
  const cancelPending = !!sub?.cancelAtPeriodEnd;
  const periodEnd = formatDate(sub?.currentPeriodEnd);
  const planLabel = entitlement.offer?.title ?? "Coaching membership";

  const openCheckout = async () => {
    if (!paymentsBetaEnabled || !checkoutUrl) return;
    try {
      await Linking.openURL(checkoutUrl);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Couldn't open billing page.");
    }
  };

  const [step, setStep] = useState<"idle" | "retention" | "confirm">("idle");
  const [reasonId, setReasonId] = useState<CancelReasonId | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"cancelled" | "resumed" | "retained" | null>(null);
  const [invite, setInvite] = useState<CommunityInviteSummary | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const inviteCopiedTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const discountedPriceLabel =
    sub?.priceCents != null
      ? `${formatMoney(Math.round(sub.priceCents / 2))} next month`
      : "50% off next month";

  const coachId = entitlement.coach?.id || "";

  const loadInvite = useCallback(async () => {
    if (!coachId || !accessToken) return;
    setInviteLoading(true);
    try {
      setInvite(await fetchCommunityInvite(accessToken, String(coachId)));
    } catch {
      setInvite(null);
    } finally {
      setInviteLoading(false);
    }
  }, [accessToken, coachId]);

  useEffect(() => {
    void loadInvite();
  }, [loadInvite]);

  useEffect(() => () => clearTimeout(inviteCopiedTimeout.current), []);

  const shareInvite = useCallback(async () => {
    if (!invite) return;
    const message = `Join me in ${coachName}'s community on FitFo — use my link and I get 50% off next month. ${invite.link}`;
    try {
      await Share.share({ message, url: invite.link });
    } catch {
      /* dismissed */
    }
  }, [coachName, invite]);

  const copyInvite = useCallback(async () => {
    if (!invite) return;
    await Clipboard.setStringAsync(invite.link);
    setInviteCopied(true);
    clearTimeout(inviteCopiedTimeout.current);
    inviteCopiedTimeout.current = setTimeout(() => setInviteCopied(false), 1600);
  }, [invite]);

  const MIN_REASON_TEXT = 8;
  const trimmedReason = reason.trim();
  const canConfirmCancel =
    Boolean(reasonId) && trimmedReason.length >= MIN_REASON_TEXT && !busy;

  const doCancel = async () => {
    if (busy || !reasonId || trimmedReason.length < MIN_REASON_TEXT) return;
    setBusy(true);
    setError(null);
    try {
      const reasonLabel =
        CANCEL_REASONS.find((entry) => entry.id === reasonId)?.label ?? reasonId;
      await cancelCoachingSubscription(accessToken, {
        entitlementId: entitlement.id,
        reason: `${reasonLabel}: ${trimmedReason}`.slice(0, 1000),
      });
      setDone("cancelled");
      setStep("idle");
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Couldn't cancel right now. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const doAcceptRetention = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await acceptCoachingRetentionOffer(accessToken, { entitlementId: entitlement.id });
      setDone("retained");
      setStep("idle");
      onChanged();
    } catch (e: unknown) {
      setError(
        e instanceof Error ? e.message : "Couldn't apply the offer right now. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const doResume = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await reactivateCoachingSubscription(accessToken, { entitlementId: entitlement.id });
      setDone("resumed");
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Couldn't resume right now. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const endingSoon = cancelPending || done === "cancelled";
  const needsBillingSetup = billingRequired || (isSubscription && !billingActive && !!checkoutUrl);
  const showEmailCancel = isSubscription && !needsBillingSetup && !canManageBilling;
  const paymentsBetaEnabled = isJacobOrNunoUser({
    email: userEmail,
    username,
  });

  const openCancelEmail = () => {
    openCoachingCancelEmail({
      coaching: {
        coachName,
        coachHandle: entitlement.coach?.handle ?? null,
        coachId: entitlement.coach?.id ?? null,
        planLabel,
        entitlementId: entitlement.id,
        status: sub?.status ?? null,
        periodEndLabel: periodEnd,
        cancelAtPeriodEnd: cancelPending,
        priceLabel,
        interval: sub?.interval ?? null,
      },
      profile: {
        id: userId,
        email: userEmail,
        username,
      },
    });
  };

  const statusLabel = needsBillingSetup
    ? "Billing not set up"
    : endingSoon
        ? periodEnd
          ? `Ends ${periodEnd}`
          : "Ending soon"
        : periodEnd
          ? `Renews ${periodEnd}`
          : sub?.interval === "year"
            ? "Annual subscription"
            : "Monthly subscription";

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} onBack={onBack} />
      <View style={[s.content, { paddingBottom: Math.max(insets.bottom, 24) + 16 }]}>
        <View style={[shared.card, shared.cardMuted, s.membershipCard]}>
          <Text style={shared.eyebrow}>{coachName}</Text>
          <Text style={shared.cardTitle}>{planLabel}</Text>
          <View style={shared.statusRow}>
            <View style={[shared.statusDot, endingSoon ? s.statusDotWarn : null]} />
            <Text style={[shared.subtitle, s.statusText, !endingSoon ? s.statusTextActive : null]}>
              {statusLabel}
            </Text>
          </View>
        </View>

        {inviteLoading && !invite ? (
          <View style={s.note}>
            <ActivityIndicator color={c.textMuted} />
            <Text style={s.noteText}>Loading your invite link…</Text>
          </View>
        ) : invite ? (
          <View style={[shared.card, shared.cardMuted, s.confirmCard]}>
            <Text style={s.confirmTitle}>Invite friends · 50% off</Text>
            <Text style={shared.cardBody}>
              When someone joins {coachName}&apos;s community with your link, you get{" "}
              {invite.reward.label} on coaching.
            </Text>
            {(invite.stats.rewarded > 0 || invite.stats.pending > 0) && (
              <Text style={s.reasonLabel}>
                {invite.stats.rewarded} rewarded
                {invite.stats.pending > 0 ? ` · ${invite.stats.pending} pending` : ""}
              </Text>
            )}
            <Pressable
              style={[shared.primaryBtn, s.fullWidthBtn]}
              onPress={() => void shareInvite()}
              accessibilityRole="button"
            >
              <Text style={[shared.primaryBtnText, s.fullWidthBtnText]}>Share invite link</Text>
            </Pressable>
            <Pressable style={s.ghostBtn} onPress={() => void copyInvite()}>
              <Text style={s.ghostText}>
                {inviteCopied ? "Link copied" : `Copy link · ${invite.code}`}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {!isSubscription ? (
          <View style={s.note}>
            <Ionicons name="information-circle-outline" size={18} color={c.textMuted} />
            <Text style={s.noteText}>
              This community access does not include a paid coaching subscription.
            </Text>
          </View>
        ) : needsBillingSetup ? (
          <>
            {!paymentsBetaEnabled ? (
              <View style={s.betaBanner}>
                <Text style={s.betaBannerTitle}>Do not tap</Text>
                <Text style={s.betaBannerText}>{COACHING_PAYMENTS_BETA_MESSAGE}</Text>
              </View>
            ) : null}
            <View style={s.note}>
              <Ionicons name="card-outline" size={18} color={c.textSecondary} />
              <Text style={s.noteText}>
                Your coaching access is active, but {priceLabel} billing isn&apos;t connected yet.
                Set it up to keep your membership going after launch.
              </Text>
            </View>
            <Pressable
              style={[
                shared.primaryBtn,
                s.fullWidthBtn,
                !checkoutUrl || !paymentsBetaEnabled ? s.btnDisabled : null,
              ]}
              onPress={() => void openCheckout()}
              disabled={!checkoutUrl || !paymentsBetaEnabled}
              accessibilityRole="button"
            >
              <Text style={[shared.primaryBtnText, s.fullWidthBtnText]}>
                {billingActive ? "Update billing" : `Start ${priceLabel} membership`}
              </Text>
            </Pressable>
          </>
        ) : !canManageBilling ? (
          <>
            <View style={s.note}>
              <Ionicons name="information-circle-outline" size={18} color={c.textMuted} />
              <Text style={s.noteText}>
                Your coaching subscription is active. Billing changes are not available in the app
                for this membership yet; contact FitFo support if you need help managing it.
              </Text>
            </View>
            {showEmailCancel ? (
              <Pressable
                style={({ pressed }) => [s.cancelLink, pressed ? s.cancelLinkPressed : null]}
                onPress={openCancelEmail}
                accessibilityRole="button"
              >
                <Ionicons name="mail-outline" size={18} color={c.error} />
                <Text style={s.cancelLinkText}>Cancel coaching subscription</Text>
              </Pressable>
            ) : null}
          </>
        ) : endingSoon ? (
          <>
            <View style={s.note}>
              <Ionicons name="time-outline" size={18} color={c.textSecondary} />
              <Text style={s.noteText}>
                Your membership won&apos;t renew. You&apos;ll keep full access
                {periodEnd ? ` until ${periodEnd}` : " until the end of your billing period"}.
              </Text>
            </View>
            <Pressable
              style={[shared.primaryBtn, s.fullWidthBtn, busy ? s.btnDisabled : null]}
              onPress={doResume}
              disabled={busy}
              accessibilityRole="button"
            >
              {busy ? (
                <ActivityIndicator color={theme.mode === "dark" ? "#1a1208" : "#fff"} />
              ) : (
                <Text style={[shared.primaryBtnText, s.fullWidthBtnText]}>Resume membership</Text>
              )}
            </Pressable>
          </>
        ) : done === "retained" ? (
          <View style={s.note}>
            <Ionicons name="checkmark-circle-outline" size={18} color={c.textSecondary} />
            <Text style={s.noteText}>
              You&apos;re staying on coaching — next month is {discountedPriceLabel} (50% off). After
              that, billing returns to {priceLabel}.
            </Text>
          </View>
        ) : step === "retention" ? (
          <View style={[shared.card, shared.cardMuted, s.confirmCard]}>
            <Text style={s.confirmTitle}>Before you go — 50% off next month</Text>
            <Text style={shared.cardBody}>
              Stay with {coachName} and pay {discountedPriceLabel} instead of {priceLabel}. One month
              only, applied automatically to your next invoice.
            </Text>
            <Pressable
              style={[shared.primaryBtn, s.fullWidthBtn, busy ? s.btnDisabled : null]}
              onPress={() => void doAcceptRetention()}
              disabled={busy}
              accessibilityRole="button"
            >
              {busy ? (
                <ActivityIndicator color={theme.mode === "dark" ? "#1a1208" : "#fff"} />
              ) : (
                <Text style={[shared.primaryBtnText, s.fullWidthBtnText]}>
                  Stay — get {discountedPriceLabel}
                </Text>
              )}
            </Pressable>
            <Pressable
              style={s.ghostBtn}
              onPress={() => setStep("confirm")}
              disabled={busy}
              accessibilityRole="button"
            >
              <Text style={s.ghostText}>Continue canceling</Text>
            </Pressable>
            <Pressable style={s.ghostBtn} onPress={() => setStep("idle")} disabled={busy}>
              <Text style={s.ghostText}>Never mind</Text>
            </Pressable>
          </View>
        ) : step === "confirm" ? (
          <View style={[shared.card, shared.cardMuted, s.confirmCard]}>
            <Text style={s.confirmTitle}>Cancel your membership?</Text>
            <Text style={shared.cardBody}>
              You&apos;ll keep access{periodEnd ? ` until ${periodEnd}` : " until your period ends"},
              then it won&apos;t renew. You can resume anytime before then.
            </Text>
            <Text style={s.reasonLabel}>Why are you cancelling?</Text>
            <View style={s.reasonChips}>
              {CANCEL_REASONS.map((entry) => {
                const selected = entry.id === reasonId;
                return (
                  <Pressable
                    key={entry.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => setReasonId(entry.id)}
                    style={[s.chip, selected ? s.chipSelected : null]}
                  >
                    <Text style={[s.chipText, selected ? s.chipTextSelected : null]}>
                      {entry.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={s.reasonLabel}>Tell us more (required)</Text>
            <TextInput
              value={reason}
              onChangeText={setReason}
              placeholder="Help your coach improve — tell them why"
              placeholderTextColor={c.textMuted}
              multiline
              style={s.reasonInput}
              maxLength={1000}
            />
            <Pressable
              style={[s.dangerBtn, !canConfirmCancel ? s.btnDisabled : null]}
              onPress={() => void doCancel()}
              disabled={!canConfirmCancel}
              accessibilityRole="button"
            >
              {busy ? (
                <ActivityIndicator color={c.error} />
              ) : (
                <Text style={s.dangerBtnText}>Confirm cancellation</Text>
              )}
            </Pressable>
            <Pressable
              style={s.ghostBtn}
              onPress={() => setStep("retention")}
              disabled={busy}
            >
              <Text style={s.ghostText}>Back to offer</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            style={({ pressed }) => [s.cancelLink, pressed ? s.cancelLinkPressed : null]}
            onPress={() => setStep("retention")}
            accessibilityRole="button"
          >
            <Ionicons name="close-circle-outline" size={18} color={c.error} />
            <Text style={s.cancelLinkText}>Cancel membership</Text>
          </Pressable>
        )}

        {error ? <Text style={s.error}>{error}</Text> : null}
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: {
      flex: 1,
      width: "100%",
      alignSelf: "stretch",
      backgroundColor: c.background,
    },
    content: {
      flex: 1,
      width: "100%",
      alignSelf: "stretch",
      paddingHorizontal: 20,
      paddingTop: 20,
      gap: 12,
    },
    membershipCard: {
      alignSelf: "stretch",
      gap: 6,
      paddingVertical: 18,
      paddingHorizontal: 16,
    },
    statusDotWarn: { backgroundColor: c.primary },
    statusText: { marginTop: 2 },
    statusTextActive: { color: c.textPrimary, fontFamily: F.medium },
    note: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      alignSelf: "stretch",
      borderRadius: COACHING_PAGE.cardRadius,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: COACHING_PAGE.cardPad,
    },
    noteText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
    },
    betaBanner: {
      alignSelf: "stretch",
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 2,
      borderColor: c.primary,
      backgroundColor: c.warningSoft,
      padding: COACHING_PAGE.cardPad,
      gap: 8,
    },
    betaBannerTitle: {
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: 0.5,
      textAlign: "center",
      textTransform: "uppercase",
      color: c.textPrimary,
    },
    betaBannerText: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      textAlign: "center",
      color: c.textSecondary,
    },
    fullWidthBtn: {
      alignSelf: "stretch",
      justifyContent: "center",
      paddingVertical: 14,
      borderRadius: 14,
    },
    fullWidthBtnText: {
      fontSize: 14,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    cancelLink: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      alignSelf: "stretch",
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.error,
      backgroundColor: c.errorSoft,
    },
    cancelLinkPressed: { opacity: 0.88 },
    cancelLinkText: { fontFamily: F.bold, fontSize: 14, color: c.error },
    confirmCard: {
      alignSelf: "stretch",
      gap: 10,
      paddingVertical: 18,
      paddingHorizontal: 16,
    },
    confirmTitle: {
      fontFamily: F.bold,
      fontSize: 18,
      letterSpacing: -0.35,
      color: c.textPrimary,
    },
    reasonLabel: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.textSecondary,
      marginTop: 4,
    },
    reasonInput: {
      minHeight: 88,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
      padding: 12,
      fontFamily: F.medium,
      fontSize: 14,
      color: c.textPrimary,
      textAlignVertical: "top",
    },
    reasonChips: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      backgroundColor: c.surfaceMuted,
      borderColor: c.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    chipSelected: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipText: {
      color: c.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    chipTextSelected: {
      color: "#151515",
    },
    dangerBtn: {
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: "center",
      backgroundColor: c.errorSoft,
      borderWidth: 1,
      borderColor: c.error,
      marginTop: 4,
    },
    dangerBtnText: { fontFamily: F.bold, fontSize: 14, color: c.error },
    ghostBtn: { paddingVertical: 12, alignItems: "center" },
    ghostText: { fontFamily: F.medium, fontSize: 14, color: c.textSecondary },
    btnDisabled: { opacity: 0.6 },
    error: { fontFamily: F.medium, fontSize: 13, color: c.error, textAlign: "center" },
  });
}
