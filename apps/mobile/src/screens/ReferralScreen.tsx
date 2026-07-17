import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../components/LocalizedText";
import { fetchReferralSummary, type ReferralSummary } from "../lib/api";
import { useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";

interface ReferralScreenProps {
  accessToken: string;
  onBack: () => void;
  themeMode?: ThemeMode;
}

const REWARD_MONTHS = 1;

export function ReferralScreen({
  accessToken,
  onBack,
  themeMode = "dark",
}: ReferralScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(0);
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;

  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSummary(await fetchReferralSummary(accessToken));
    } catch {
      setError("Couldn't load your invites. Pull to retry.");
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => clearTimeout(copiedTimeout.current), []);

  const shareMessage = summary
    ? `Train with me on Fitfo — use my code ${summary.code} and we both get a free month of Pro. ${summary.link}`
    : "";

  const onShare = useCallback(async () => {
    if (!summary) return;
    try {
      await Share.share({ message: shareMessage, url: summary.link });
    } catch {
      /* user dismissed the sheet — no-op */
    }
  }, [summary, shareMessage]);

  const onCopy = useCallback(async () => {
    if (!summary) return;
    await Clipboard.setStringAsync(summary.code);
    setCopied(true);
    clearTimeout(copiedTimeout.current);
    copiedTimeout.current = setTimeout(() => setCopied(false), 1800);
  }, [summary]);

  return (
    <View style={[styles.root, { paddingTop: topInset }]}>
      <View style={styles.header}>
        <Pressable onPress={onBack} hitSlop={12} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.textPrimary} />
        </Pressable>
        <Text style={styles.headerTitle}>Invite friends</Text>
        <View style={styles.backBtn} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => void load()} style={styles.retryBtn}>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : summary ? (
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            androidBottomInset > 0
              ? { paddingBottom: 48 + androidBottomInset }
              : null,
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Hero */}
          <View style={styles.hero}>
            <View style={styles.heroBadge}>
              <Ionicons name="gift" size={22} color={theme.colors.primary} />
            </View>
            <Text style={styles.heroTitle}>Give a month, get a month</Text>
            <Text style={styles.heroBody}>
              Gift a friend {REWARD_MONTHS} free month of Fitfo Pro. When they join,
              you get {REWARD_MONTHS} month too.
            </Text>
          </View>

          {/* Invite code */}
          <Text style={styles.label}>Your invite code</Text>
          <View style={styles.codeRow}>
            <View style={styles.codeBox}>
              <Text style={styles.codeText}>{summary.code}</Text>
            </View>
            <Pressable onPress={() => void onCopy()} style={styles.copyBtn}>
              <Ionicons
                name={copied ? "checkmark" : "copy-outline"}
                size={18}
                color={theme.colors.primary}
              />
              <Text style={styles.copyText}>{copied ? "Copied" : "Copy"}</Text>
            </Pressable>
          </View>

          {/* Primary share CTA — native share sheet */}
          <Pressable onPress={() => void onShare()} style={styles.shareBtn}>
            <Ionicons name="share-outline" size={20} color="#000" />
            <Text style={styles.shareText}>Invite friends</Text>
          </Pressable>

          {/* Progress */}
          <View style={styles.statsRow}>
            <Stat
              theme={theme}
              value={summary.months_earned}
              label={summary.months_earned === 1 ? "month earned" : "months earned"}
            />
            <Stat theme={theme} value={summary.referred_count} label="friends joined" />
          </View>

          <Text style={[styles.label, { marginTop: 8 }]}>Your referrals</Text>
          {summary.referrals.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                No invites yet. Share your code to start earning free months.
              </Text>
            </View>
          ) : (
            summary.referrals.map((r, i) => (
              <View key={i} style={styles.referralRow}>
                <View style={styles.referralAvatar}>
                  <Text style={styles.referralInitial}>
                    {(r.name || "?").trim().charAt(0).toUpperCase()}
                  </Text>
                </View>
                <Text style={styles.referralName} numberOfLines={1}>
                  {r.name}
                </Text>
                <View
                  style={[
                    styles.badge,
                    r.status === "rewarded" ? styles.badgeRewarded : styles.badgePending,
                  ]}
                >
                  <Text
                    style={[
                      styles.badgeText,
                      r.status === "rewarded"
                        ? styles.badgeTextRewarded
                        : styles.badgeTextPending,
                    ]}
                  >
                    {r.status === "rewarded" ? "+1 month" : "Pending"}
                  </Text>
                </View>
              </View>
            ))
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

function Stat({
  theme,
  value,
  label,
}: {
  theme: ReturnType<typeof getTheme>;
  value: number;
  label: string;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.statCard}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: theme.colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 12,
    },
    backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      letterSpacing: -0.2,
    },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 24 },
    errorText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
      textAlign: "center",
    },
    retryBtn: {
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    retryText: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    scroll: { padding: 16, paddingBottom: 48, gap: 12 },
    hero: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      padding: 20,
      alignItems: "center",
      gap: 8,
      ...theme.shadows.softCard,
    },
    heroBadge: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(255, 111, 34, 0.10)",
      marginBottom: 4,
    },
    heroTitle: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.6,
      textAlign: "center",
    },
    heroBody: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
      textAlign: "center",
      maxWidth: 300,
    },
    label: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textTransform: "uppercase",
      letterSpacing: 0.8,
      marginTop: 4,
    },
    codeRow: { flexDirection: "row", gap: 10, alignItems: "stretch" },
    codeBox: {
      flex: 1,
      borderRadius: 14,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      paddingVertical: 14,
      paddingHorizontal: 16,
      justifyContent: "center",
    },
    codeText: {
      color: theme.colors.textPrimary,
      fontSize: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      letterSpacing: 2.5,
    },
    copyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 16,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
    },
    copyText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    shareBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      paddingVertical: 16,
      marginTop: 4,
    },
    shareText: {
      color: "#000",
      fontSize: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    statsRow: { flexDirection: "row", gap: 12, marginTop: 8 },
    statCard: {
      flex: 1,
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      padding: 16,
      alignItems: "center",
      gap: 2,
    },
    statValue: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      letterSpacing: -0.5,
    },
    statLabel: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    emptyCard: {
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      padding: 18,
    },
    emptyText: {
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Regular",
      fontWeight: "400",
    },
    referralRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: theme.colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      paddingVertical: 12,
      paddingHorizontal: 14,
    },
    referralAvatar: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    referralInitial: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    referralName: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
    badgeRewarded: { backgroundColor: theme.colors.surfaceMuted },
    badgePending: { backgroundColor: "transparent", borderWidth: 1, borderColor: theme.colors.borderSoft },
    badgeText: { fontSize: 12, fontFamily: "Satoshi-Medium", fontWeight: "500" },
    badgeTextRewarded: { color: theme.colors.primary },
    badgeTextPending: { color: theme.colors.textMuted },
  });
