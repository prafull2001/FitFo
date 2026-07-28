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
  hideHeader = false,
}: {
  token: string;
  themeMode?: ThemeMode;
  hideHeader?: boolean;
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
      <View style={s.section}>
        {!hideHeader ? (
          <View style={s.sectionTitleRow}>
            <View style={s.sectionIcon}>
              <Ionicons color={theme.colors.primary} name="calendar" size={14} />
            </View>
            <Text style={s.sectionTitle}>Schedule</Text>
          </View>
        ) : null}
        <View style={s.empty}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      </View>
    );
  }

  return (
    <View style={s.section}>
      {!hideHeader ? (
        <View style={s.sectionTitleRow}>
          <View style={[s.sectionIcon, isScheduledView ? s.sectionIconScheduled : null]}>
            <Ionicons
              color={isScheduledView ? theme.colors.success : theme.colors.primary}
              name={isScheduledView ? "calendar" : "megaphone"}
              size={14}
            />
          </View>
          <Text style={s.sectionTitle}>{isScheduledView ? "Next" : "Schedule"}</Text>
        </View>
      ) : null}

      {error ? <Text style={s.error}>{error}</Text> : null}

      {isScheduledView && next ? (
        <View style={s.scheduledCard}>
          <Text numberOfLines={1} style={s.scheduledTitle}>
            {next.title?.trim() || "Community call"}
          </Text>
          <Text style={s.scheduledWhen}>{whenLabel}</Text>
          <View style={s.iconActions}>
            <Pressable
              accessibilityLabel="Edit"
              onPress={() => {
                setTitle(next.title?.trim() || "Community call");
                setWhen(
                  next.scheduled_start_at ? new Date(next.scheduled_start_at) : defaultStart(),
                );
                setAudience(next.is_public ? "app" : "community");
                setEditing(true);
                setShowPicker(false);
              }}
              style={s.iconBtn}
            >
              <Ionicons color={theme.colors.textPrimary} name="create-outline" size={18} />
            </Pressable>
            <Pressable
              accessibilityLabel="Reannounce"
              disabled={saving}
              onPress={() => void reannounce()}
              style={[s.iconBtn, s.iconBtnAccent]}
            >
              <Ionicons
                color={theme.colors.primary}
                name={reannounced ? "checkmark" : "megaphone-outline"}
                size={18}
              />
            </Pressable>
            <Pressable
              accessibilityLabel="Cancel"
              disabled={saving}
              onPress={cancel}
              style={[s.iconBtn, s.iconBtnDanger]}
            >
              <Ionicons color={theme.colors.error} name="close" size={18} />
            </Pressable>
          </View>
          {reannounceNote ? <Text style={s.note}>{reannounceNote}</Text> : null}
        </View>
      ) : (
        <View style={s.formCard}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Title"
            placeholderTextColor={theme.colors.textMuted}
            style={s.input}
          />

          <View style={s.audienceRow}>
            {(
              [
                { id: "community" as const, label: "Community", icon: "people" as const },
                { id: "app" as const, label: "App", icon: "globe-outline" as const },
              ] as const
            ).map((opt) => {
              const active = audience === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setAudience(opt.id)}
                  style={[s.audienceBtn, active ? s.audienceBtnActive : null]}
                >
                  <Ionicons
                    color={active ? theme.colors.primary : theme.colors.textMuted}
                    name={opt.icon}
                    size={16}
                  />
                  <Text style={[s.audienceLabel, active ? s.audienceLabelActive : null]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable onPress={() => setShowPicker((open) => !open)} style={s.input}>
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
              <>
                <Ionicons color={theme.colors.background} name="megaphone" size={16} />
                <Text style={s.primaryText}>{next ? "Update" : "Announce"}</Text>
              </>
            )}
          </Pressable>
          {editing ? (
            <Pressable onPress={() => setEditing(false)} style={s.secondaryBtn}>
              <Text style={s.secondaryText}>Back</Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    section: { gap: 12 },
    sectionTitleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    sectionIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 9,
      height: 26,
      justifyContent: "center",
      width: 26,
    },
    sectionIconScheduled: {
      backgroundColor: "rgba(52, 211, 153, 0.16)",
    },
    sectionTitle: {
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    empty: {
      alignItems: "center",
      backgroundColor: c.surfaceMuted,
      borderRadius: 18,
      paddingVertical: 24,
    },
    scheduledCard: {
      backgroundColor: c.surface,
      borderColor: "rgba(52, 211, 153, 0.28)",
      borderRadius: 18,
      borderWidth: 1,
      gap: 8,
      padding: 16,
    },
    scheduledTitle: {
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    scheduledWhen: {
      color: c.success,
      fontFamily: F.medium,
      fontSize: 13,
    },
    iconActions: {
      flexDirection: "row",
      gap: 8,
      marginTop: 4,
    },
    iconBtn: {
      alignItems: "center",
      borderColor: c.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    iconBtnAccent: {
      backgroundColor: "rgba(255,111,34,0.12)",
      borderColor: "rgba(255,111,34,0.3)",
    },
    iconBtnDanger: {
      borderColor: "rgba(255,59,48,0.35)",
    },
    note: {
      color: c.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    formCard: {
      backgroundColor: c.surface,
      borderColor: c.borderSoft,
      borderRadius: 18,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 12,
      padding: 14,
    },
    audienceRow: { flexDirection: "row", gap: 8 },
    audienceBtn: {
      alignItems: "center",
      backgroundColor: c.surfaceMuted,
      borderColor: c.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      flexDirection: "row",
      gap: 6,
      justifyContent: "center",
      paddingVertical: 12,
    },
    audienceBtnActive: {
      backgroundColor: "rgba(255,111,34,0.12)",
      borderColor: "rgba(255,111,34,0.4)",
    },
    audienceLabel: {
      color: c.textMuted,
      fontFamily: F.bold,
      fontSize: 13,
    },
    audienceLabelActive: {
      color: c.primary,
    },
    input: {
      backgroundColor: c.surfaceMuted,
      borderColor: c.borderSoft,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      color: c.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 14,
    },
    whenPick: { color: c.textPrimary, fontFamily: F.medium, fontSize: 15 },
    primaryBtn: {
      alignItems: "center",
      backgroundColor: c.primary,
      borderRadius: 14,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 48,
    },
    primaryText: { color: c.background, fontFamily: F.bold, fontSize: 15 },
    secondaryBtn: {
      alignItems: "center",
      borderColor: c.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 44,
    },
    secondaryText: { color: c.textPrimary, fontFamily: F.bold, fontSize: 13 },
    error: { color: c.error, fontFamily: F.medium, fontSize: 13 },
    disabled: { opacity: 0.5 },
  });
}
