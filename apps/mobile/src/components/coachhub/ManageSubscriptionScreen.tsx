import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  cancelCoachingSubscription,
  reactivateCoachingSubscription,
  type CoachingHubEntitlement,
} from "../../lib/api";
import { HubScreenHeader } from "./HubScreenHeader";

interface ManageSubscriptionScreenProps {
  accessToken: string;
  entitlement: CoachingHubEntitlement;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
  onChanged: () => void;
}

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

export function ManageSubscriptionScreen({
  accessToken,
  entitlement,
  coachName,
  themeMode,
  onBack,
  onChanged,
}: ManageSubscriptionScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);

  const sub = entitlement.subscription;
  const isSubscription = !!sub?.isSubscription;
  const cancelPending = !!sub?.cancelAtPeriodEnd;
  const periodEnd = formatDate(sub?.currentPeriodEnd);
  const planLabel = entitlement.offer?.title ?? "Coaching membership";

  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"cancelled" | "resumed" | null>(null);

  const doCancel = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await cancelCoachingSubscription(accessToken, {
        entitlementId: entitlement.id,
        reason: reason.trim() || undefined,
      });
      setDone("cancelled");
      setConfirming(false);
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Couldn't cancel right now. Please try again.");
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

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title="Manage Membership" onBack={onBack} />
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
        <View style={s.card}>
          <Text style={s.eyebrow}>{coachName}</Text>
          <Text style={s.plan}>{planLabel}</Text>

          <View style={s.statusRow}>
            <View style={[s.statusDot, endingSoon ? s.statusDotWarn : s.statusDotOk]} />
            <Text style={s.statusText}>
              {!isSubscription
                ? "One-time purchase"
                : endingSoon
                  ? periodEnd
                    ? `Ends on ${periodEnd}`
                    : "Ending at the end of the period"
                  : periodEnd
                    ? `Renews on ${periodEnd}`
                    : "Active"}
            </Text>
          </View>
        </View>

        {!isSubscription ? (
          <View style={s.note}>
            <Ionicons name="information-circle-outline" size={18} color={theme.colors.textMuted} />
            <Text style={s.noteText}>
              This was a one-time purchase, so there&apos;s no recurring subscription to cancel. Your
              access stays as-is.
            </Text>
          </View>
        ) : endingSoon ? (
          <>
            <View style={s.note}>
              <Ionicons name="time-outline" size={18} color={theme.colors.textSecondary} />
              <Text style={s.noteText}>
                Your membership won&apos;t renew. You&apos;ll keep full access
                {periodEnd ? ` until ${periodEnd}` : " until the end of your billing period"}.
              </Text>
            </View>
            <Pressable
              style={[s.primaryBtn, busy ? s.btnDisabled : null]}
              onPress={doResume}
              disabled={busy}
              accessibilityRole="button"
            >
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={s.primaryBtnText}>Resume membership</Text>
              )}
            </Pressable>
          </>
        ) : confirming ? (
          <View style={s.confirmCard}>
            <Text style={s.confirmTitle}>Cancel your membership?</Text>
            <Text style={s.confirmBody}>
              You&apos;ll keep access{periodEnd ? ` until ${periodEnd}` : " until your period ends"},
              then it won&apos;t renew. You can resume anytime before then.
            </Text>
            <Text style={s.reasonLabel}>Reason (optional)</Text>
            <TextInput
              value={reason}
              onChangeText={setReason}
              placeholder="Help your coach improve — tell them why"
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={s.reasonInput}
              maxLength={1000}
            />
            <Pressable
              style={[s.dangerBtn, busy ? s.btnDisabled : null]}
              onPress={doCancel}
              disabled={busy}
              accessibilityRole="button"
            >
              {busy ? (
                <ActivityIndicator color={theme.colors.error} />
              ) : (
                <Text style={s.dangerBtnText}>Confirm cancellation</Text>
              )}
            </Pressable>
            <Pressable style={s.ghostBtn} onPress={() => setConfirming(false)} disabled={busy}>
              <Text style={s.ghostText}>Keep my membership</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            style={s.cancelLink}
            onPress={() => setConfirming(true)}
            accessibilityRole="button"
          >
            <Text style={s.cancelLinkText}>Cancel membership</Text>
          </Pressable>
        )}

        {error ? <Text style={s.error}>{error}</Text> : null}
      </ScrollView>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    content: { padding: 16, gap: 16 },
    card: {
      backgroundColor: theme.colors.surface,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      padding: 18,
      gap: 6,
    },
    eyebrow: {
      fontFamily: F.semiBold,
      fontSize: 12,
      letterSpacing: 0.5,
      textTransform: "uppercase",
      color: theme.colors.primary,
    },
    plan: { fontFamily: F.display, fontSize: 22, color: theme.colors.textPrimary },
    statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 },
    statusDot: { width: 8, height: 8, borderRadius: 4 },
    statusDotOk: { backgroundColor: "#22C55E" },
    statusDotWarn: { backgroundColor: theme.colors.primary },
    statusText: { fontFamily: F.medium, fontSize: 14, color: theme.colors.textSecondary },
    note: {
      flexDirection: "row",
      gap: 10,
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 12,
      padding: 14,
    },
    noteText: { flex: 1, fontFamily: F.regular, fontSize: 13, lineHeight: 19, color: theme.colors.textSecondary },
    primaryBtn: {
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      paddingVertical: 15,
      alignItems: "center",
    },
    primaryBtnText: { fontFamily: F.semiBold, fontSize: 15, color: "#fff" },
    cancelLink: { paddingVertical: 14, alignItems: "center" },
    cancelLinkText: { fontFamily: F.medium, fontSize: 14, color: theme.colors.textMuted },
    confirmCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      padding: 18,
      gap: 10,
    },
    confirmTitle: { fontFamily: F.display, fontSize: 17, color: theme.colors.textPrimary },
    confirmBody: { fontFamily: F.regular, fontSize: 13, lineHeight: 19, color: theme.colors.textSecondary },
    reasonLabel: { fontFamily: F.semiBold, fontSize: 12, color: theme.colors.textSecondary, marginTop: 4 },
    reasonInput: {
      minHeight: 72,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 12,
      fontFamily: F.regular,
      fontSize: 14,
      color: theme.colors.textPrimary,
      textAlignVertical: "top",
    },
    dangerBtn: {
      borderRadius: 999,
      paddingVertical: 15,
      alignItems: "center",
      backgroundColor: theme.colors.errorSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.error,
      marginTop: 4,
    },
    dangerBtnText: { fontFamily: F.semiBold, fontSize: 15, color: theme.colors.error },
    ghostBtn: { paddingVertical: 12, alignItems: "center" },
    ghostText: { fontFamily: F.medium, fontSize: 14, color: theme.colors.textSecondary },
    btnDisabled: { opacity: 0.6 },
    error: { fontFamily: F.medium, fontSize: 13, color: theme.colors.error, textAlign: "center" },
  });
}
