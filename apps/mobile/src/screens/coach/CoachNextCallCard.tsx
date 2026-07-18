import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import DateTimePicker, {
  type DateTimePickerEvent,
} from "@react-native-community/datetimepicker";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import {
  CoachApiError,
  createCoachLiveSession,
  listCoachLiveSessions,
  reannounceCoachLiveSession,
  updateCoachLiveSession,
  type CoachLiveSessionRow,
} from "../../lib/coachApi";
import { getTheme, type ThemeMode } from "../../theme";

function pickNext(sessions: CoachLiveSessionRow[]): CoachLiveSessionRow | null {
  const now = Date.now();
  const upcoming = sessions
    .filter((s) => (s.status || "").toLowerCase() === "scheduled")
    .map((s) => {
      const at = s.scheduled_start_at ? new Date(s.scheduled_start_at).getTime() : NaN;
      return { s, at };
    })
    .filter((x) => Number.isFinite(x.at) && x.at >= now)
    .sort((a, b) => a.at - b.at);
  return upcoming[0]?.s ?? null;
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

function defaultStart(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  return d;
}

export function CoachNextCallCard({
  token,
  themeMode = "dark",
}: {
  token: string;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);

  const [next, setNext] = useState<CoachLiveSessionRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reannounced, setReannounced] = useState(false);
  const [reannounceNote, setReannounceNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("Community call");
  const [when, setWhen] = useState(defaultStart);
  const [audience, setAudience] = useState<"community" | "app">("community");
  // Collapsed by default — the iOS spinner was pushing Announce to off-screen.
  const [showPicker, setShowPicker] = useState(false);

  const load = useCallback(async () => {
    try {
      const payload = await listCoachLiveSessions(token);
      setNext(pickNext(payload.sessions ?? []));
      setError(null);
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t load next call.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const whenLabel = useMemo(() => formatWhen(next?.scheduled_start_at), [next?.scheduled_start_at]);
  const isScheduledView = Boolean(next && !editing);

  const onPick = (_: DateTimePickerEvent, date?: Date) => {
    if (Platform.OS === "android") setShowPicker(false);
    if (date) setWhen(date);
  };

  const announce = async () => {
    if (when.getTime() < Date.now() - 60_000) {
      setError("Pick a time in the future.");
      return;
    }
    const cleanTitle = title.trim() || "Community call";
    const isPublic = audience === "app";
    setSaving(true);
    setError(null);
    try {
      if (next?.id && editing) {
        setNext(
          await updateCoachLiveSession(token, next.id, {
            title: cleanTitle,
            scheduled_start_at: when.toISOString(),
            status: "scheduled",
            is_public: isPublic,
          }),
        );
      } else {
        setNext(
          await createCoachLiveSession(token, {
            title: cleanTitle,
            scheduled_start_at: when.toISOString(),
            is_public: isPublic,
          }),
        );
      }
      setEditing(false);
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t announce the call.");
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    if (!next?.id) return;
    Alert.alert("Cancel this call?", "It will no longer show for the selected audience.", [
      { text: "Keep", style: "cancel" },
      {
        text: "Cancel call",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setSaving(true);
            try {
              await updateCoachLiveSession(token, next.id, { status: "cancelled" });
              setNext(null);
              setEditing(false);
              setWhen(defaultStart());
              setAudience("community");
            } catch (err) {
              setError(err instanceof CoachApiError ? err.message : "Couldn’t cancel.");
            } finally {
              setSaving(false);
            }
          })();
        },
      },
    ]);
  };

  const reannounce = async () => {
    if (!next?.id || saving) return;
    setSaving(true);
    setError(null);
    setReannounced(false);
    setReannounceNote(null);
    try {
      const result = await reannounceCoachLiveSession(token, next.id);
      const n = result.recipients ?? result.tokens ?? 0;
      const scope = result.is_public ? "app users" : "clients";
      setReannounceNote(`Sent to ${n} ${scope}`);
      setReannounced(true);
      setTimeout(() => {
        setReannounced(false);
        setReannounceNote(null);
      }, 4000);
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t reannounce.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View style={[s.card, s.cardNeedsAction]}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <View style={[s.card, isScheduledView ? s.cardScheduled : s.cardNeedsAction]}>
      <View style={s.headRow}>
        <View style={[s.iconBadge, isScheduledView ? s.iconBadgeScheduled : null]}>
          <Ionicons
            color={isScheduledView ? theme.colors.success : theme.colors.primary}
            name={isScheduledView ? "calendar" : "megaphone"}
            size={20}
          />
        </View>
        <View style={s.headCopy}>
          <View style={s.badgeRow}>
            <Text style={[s.eyebrow, isScheduledView ? s.eyebrowScheduled : null]}>
              {isScheduledView ? "SCHEDULED" : "ACTION NEEDED"}
            </Text>
            {!isScheduledView ? (
              <View style={s.waitingPill}>
                <Text style={s.waitingPillText}>CLIENTS WAITING</Text>
              </View>
            ) : null}
          </View>
          <Text style={s.headTitle}>
            {isScheduledView ? "Next call" : "Announce your next call"}
          </Text>
          <Text style={s.sub}>
            {isScheduledView
              ? next?.is_public
                ? "Shown app-wide. Anyone on FitFo can see this time."
                : "Shown to your community on Coach Hub and Live sessions."
              : "Pick a time and who should see it."}
          </Text>
        </View>
      </View>

      {error ? <Text style={s.error}>{error}</Text> : null}

      {isScheduledView && next ? (
        <>
          <View style={s.scheduledBox}>
            <Text style={s.title}>{next.title?.trim() || "Community call"}</Text>
            <Text style={s.whenScheduled}>{whenLabel}</Text>
            <Text style={s.audienceMeta}>
              {next.is_public ? "Whole app" : "Community only"}
            </Text>
          </View>
          <View style={s.row}>
            <Pressable
              onPress={() => {
                setTitle(next.title?.trim() || "Community call");
                setWhen(
                  next.scheduled_start_at ? new Date(next.scheduled_start_at) : defaultStart(),
                );
                setAudience(next.is_public ? "app" : "community");
                setEditing(true);
                setShowPicker(false);
              }}
              style={s.secondaryBtn}
            >
              <Text style={s.secondaryText}>Change</Text>
            </Pressable>
            <Pressable
              disabled={saving}
              onPress={() => void reannounce()}
              style={s.reannounceBtn}
            >
              <Text style={s.reannounceText}>
                {reannounced ? reannounceNote || "Sent" : "Reannounce"}
              </Text>
            </Pressable>
            <Pressable disabled={saving} onPress={cancel} style={s.dangerBtn}>
              <Text style={s.dangerText}>Cancel call</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <Text style={s.label}>TITLE</Text>
          <TextInput
            systemFont
            value={title}
            onChangeText={setTitle}
            placeholder="Community call"
            placeholderTextColor={theme.colors.textMuted}
            style={s.input}
          />

          <Text style={s.label}>ANNOUNCE TO</Text>
          <View style={s.audienceRow}>
            {(
              [
                { id: "community" as const, label: "Community", hint: "Clients only" },
                { id: "app" as const, label: "Whole app", hint: "Everyone on FitFo" },
              ] as const
            ).map((opt) => {
              const active = audience === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setAudience(opt.id)}
                  style={[s.audienceBtn, active ? s.audienceBtnActive : null]}
                >
                  <Text style={[s.audienceLabel, active ? s.audienceLabelActive : null]}>
                    {opt.label}
                  </Text>
                  <Text style={s.audienceHint}>{opt.hint}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={s.label}>WHEN</Text>
          <Pressable
            onPress={() => setShowPicker((open) => !open)}
            style={s.input}
          >
            <Text style={s.whenPick}>{formatWhen(when.toISOString())}</Text>
          </Pressable>
          {showPicker ? (
            <>
              <DateTimePicker
                value={when}
                mode="datetime"
                display={Platform.OS === "ios" ? "spinner" : "default"}
                onChange={onPick}
                themeVariant={themeMode === "dark" ? "dark" : "light"}
              />
              {Platform.OS === "ios" ? (
                <Pressable onPress={() => setShowPicker(false)} style={s.secondaryBtn}>
                  <Text style={s.secondaryText}>Done</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}

          <Pressable
            disabled={saving}
            onPress={() => void announce()}
            style={[s.primaryBtn, saving ? s.disabled : null]}
          >
            {saving ? (
              <ActivityIndicator color={theme.colors.background} />
            ) : (
              <Text style={s.primaryText}>{next ? "Update call" : "Announce call"}</Text>
            )}
          </Pressable>
          {editing ? (
            <Pressable onPress={() => setEditing(false)} style={s.secondaryBtn}>
              <Text style={s.secondaryText}>Back</Text>
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    card: {
      borderRadius: 16,
      borderWidth: 1.5,
      gap: 12,
      marginTop: 16,
      padding: 18,
    },
    cardNeedsAction: {
      backgroundColor: "rgba(255, 90, 20, 0.10)",
      borderColor: "rgba(255, 90, 20, 0.45)",
    },
    cardScheduled: {
      backgroundColor: "rgba(52, 211, 153, 0.08)",
      borderColor: "rgba(52, 211, 153, 0.35)",
    },
    headRow: { alignItems: "flex-start", flexDirection: "row", gap: 12 },
    iconBadge: {
      alignItems: "center",
      backgroundColor: "rgba(255, 90, 20, 0.16)",
      borderRadius: 12,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    iconBadgeScheduled: {
      backgroundColor: "rgba(52, 211, 153, 0.16)",
    },
    headCopy: { flex: 1, gap: 4, minWidth: 0 },
    badgeRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 6 },
    eyebrow: {
      color: c.primary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
    },
    eyebrowScheduled: {
      color: c.success,
    },
    waitingPill: {
      backgroundColor: "rgba(255, 90, 20, 0.18)",
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    waitingPillText: {
      color: c.primaryBright ?? c.primary,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.5,
    },
    headTitle: {
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
      letterSpacing: -0.3,
      lineHeight: 22,
    },
    sub: { color: c.textSecondary, fontFamily: F.regular, fontSize: 13, lineHeight: 18 },
    scheduledBox: {
      backgroundColor: "rgba(0,0,0,0.28)",
      borderColor: "rgba(52, 211, 153, 0.22)",
      borderRadius: 12,
      borderWidth: 1,
      gap: 4,
      padding: 14,
    },
    title: { color: c.textPrimary, fontFamily: F.bold, fontSize: 17 },
    whenScheduled: { color: c.success, fontFamily: F.bold, fontSize: 15 },
    audienceMeta: {
      color: c.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
      marginTop: 2,
    },
    audienceRow: { flexDirection: "row", gap: 8 },
    audienceBtn: {
      backgroundColor: "rgba(0,0,0,0.28)",
      borderColor: c.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      gap: 2,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    audienceBtnActive: {
      backgroundColor: "rgba(255, 90, 20, 0.14)",
      borderColor: "rgba(255, 90, 20, 0.55)",
    },
    audienceLabel: {
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    audienceLabelActive: {
      color: c.primaryBright ?? c.primary,
    },
    audienceHint: {
      color: c.textMuted,
      fontFamily: F.regular,
      fontSize: 11,
      marginTop: 2,
    },
    label: {
      color: c.textSecondary,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.6,
      marginTop: 2,
    },
    input: {
      backgroundColor: "rgba(0,0,0,0.35)",
      borderColor: "rgba(255, 90, 20, 0.28)",
      borderRadius: 12,
      borderWidth: 1,
      color: c.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 48,
      justifyContent: "center",
      paddingHorizontal: 14,
    },
    whenPick: { color: c.textPrimary, fontFamily: F.medium, fontSize: 15 },
    row: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
    primaryBtn: {
      alignItems: "center",
      backgroundColor: c.primary,
      borderRadius: 12,
      justifyContent: "center",
      minHeight: 52,
      marginTop: 4,
    },
    primaryText: { color: c.background, fontFamily: F.black, fontSize: 15 },
    secondaryBtn: {
      alignItems: "center",
      borderColor: c.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 14,
    },
    secondaryText: { color: c.textPrimary, fontFamily: F.bold, fontSize: 13 },
    reannounceBtn: {
      alignItems: "center",
      backgroundColor: "rgba(255, 90, 20, 0.12)",
      borderColor: "rgba(255, 90, 20, 0.45)",
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 14,
    },
    reannounceText: {
      color: c.primaryBright ?? c.primary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    dangerBtn: {
      alignItems: "center",
      borderColor: c.error,
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 14,
    },
    dangerText: { color: c.error, fontFamily: F.bold, fontSize: 13 },
    error: { color: c.error, fontFamily: F.medium, fontSize: 13 },
    disabled: { opacity: 0.5 },
  });
}
