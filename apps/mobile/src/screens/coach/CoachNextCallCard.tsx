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
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("Community call");
  const [when, setWhen] = useState(defaultStart);
  const [showPicker, setShowPicker] = useState(Platform.OS === "ios");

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
    setSaving(true);
    setError(null);
    try {
      if (next?.id && editing) {
        setNext(
          await updateCoachLiveSession(token, next.id, {
            title: cleanTitle,
            scheduled_start_at: when.toISOString(),
            status: "scheduled",
          }),
        );
      } else {
        setNext(
          await createCoachLiveSession(token, {
            title: cleanTitle,
            scheduled_start_at: when.toISOString(),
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
    Alert.alert("Cancel this call?", "Clients will no longer see it.", [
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

  if (loading) {
    return (
      <View style={s.card}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <View style={s.card}>
      <View style={s.head}>
        <Ionicons color={theme.colors.primary} name="calendar-outline" size={18} />
        <Text style={s.headTitle}>Next call</Text>
      </View>
      <Text style={s.sub}>Announce a time so clients know when to show up.</Text>

      {error ? <Text style={s.error}>{error}</Text> : null}

      {next && !editing ? (
        <>
          <Text style={s.title}>{next.title?.trim() || "Community call"}</Text>
          <Text style={s.when}>{whenLabel}</Text>
          <Text style={s.hint}>Clients see this on Coach Hub and Live sessions.</Text>
          <View style={s.row}>
            <Pressable
              onPress={() => {
                setTitle(next.title?.trim() || "Community call");
                setWhen(
                  next.scheduled_start_at ? new Date(next.scheduled_start_at) : defaultStart(),
                );
                setEditing(true);
                setShowPicker(Platform.OS === "ios");
              }}
              style={s.secondaryBtn}
            >
              <Text style={s.secondaryText}>Change</Text>
            </Pressable>
            <Pressable disabled={saving} onPress={cancel} style={s.dangerBtn}>
              <Text style={s.dangerText}>Cancel call</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <Text style={s.label}>Title</Text>
          <TextInput
            systemFont
            value={title}
            onChangeText={setTitle}
            placeholder="Community call"
            placeholderTextColor={theme.colors.textMuted}
            style={s.input}
          />
          <Text style={s.label}>When</Text>
          {Platform.OS === "android" ? (
            <Pressable onPress={() => setShowPicker(true)} style={s.input}>
              <Text style={s.whenPick}>{formatWhen(when.toISOString())}</Text>
            </Pressable>
          ) : null}
          {showPicker ? (
            <DateTimePicker
              value={when}
              mode="datetime"
              display={Platform.OS === "ios" ? "spinner" : "default"}
              onChange={onPick}
              themeVariant={themeMode === "dark" ? "dark" : "light"}
            />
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
      backgroundColor: c.surface,
      borderColor: c.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      gap: 10,
      marginTop: 16,
      padding: 18,
    },
    head: { alignItems: "center", flexDirection: "row", gap: 8 },
    headTitle: { color: c.textPrimary, fontFamily: F.bold, fontSize: 15 },
    sub: { color: c.textSecondary, fontFamily: F.regular, fontSize: 13, lineHeight: 18 },
    title: { color: c.textPrimary, fontFamily: F.bold, fontSize: 17, marginTop: 4 },
    when: { color: c.primary, fontFamily: F.bold, fontSize: 14 },
    hint: { color: c.textMuted, fontFamily: F.regular, fontSize: 12 },
    label: {
      color: c.textSecondary,
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.3,
      marginTop: 4,
    },
    input: {
      backgroundColor: c.surfaceMuted,
      borderRadius: 4,
      color: c.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 46,
      justifyContent: "center",
      paddingHorizontal: 12,
    },
    whenPick: { color: c.textPrimary, fontFamily: F.medium, fontSize: 15 },
    row: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
    primaryBtn: {
      alignItems: "center",
      backgroundColor: c.primary,
      borderRadius: 4,
      justifyContent: "center",
      minHeight: 48,
      marginTop: 4,
    },
    primaryText: { color: c.background, fontFamily: F.black, fontSize: 15 },
    secondaryBtn: {
      alignItems: "center",
      borderColor: c.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 14,
    },
    secondaryText: { color: c.textPrimary, fontFamily: F.bold, fontSize: 13 },
    dangerBtn: {
      alignItems: "center",
      borderColor: c.error,
      borderRadius: 4,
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
