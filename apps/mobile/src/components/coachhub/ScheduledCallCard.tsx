import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  acceptClientScheduledCall,
  declineClientScheduledCall,
  fetchClientScheduledCalls,
  type ClientScheduledCall,
} from "../../lib/api";
import { syncScheduledCallsToCalendar } from "../../lib/liveSessionCalendarSync";
import { getTheme, type ThemeMode } from "../../theme";

interface ScheduledCallCardProps {
  accessToken: string;
  coachId?: string | null;
  coachName?: string | null;
  /** Refetch when the hub tab regains focus. */
  active?: boolean;
  themeMode?: ThemeMode;
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow = d.toDateString() === tomorrow.toDateString();
  const time = d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  if (sameDay) return `Today at ${time}`;
  if (isTomorrow) return `Tomorrow at ${time}`;
  return `${d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  })} at ${time}`;
}

/**
 * Upcoming 1:1 call the coach booked with this athlete.
 *
 * Pending calls (the coach asked them to confirm) get Accept / Decline.
 * Confirmed calls just show the time: the coach rings at call time and the
 * app-root ClientPrivateCallHost picks the ring up, so there is no Join here.
 */
export function ScheduledCallCard({
  accessToken,
  coachId = null,
  coachName = null,
  active = true,
  themeMode = "dark",
}: ScheduledCallCardProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);

  const [calls, setCalls] = useState<ClientScheduledCall[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    if (!accessToken.trim()) {
      setCalls([]);
      setLoaded(true);
      return;
    }
    try {
      const payload = await fetchClientScheduledCalls(accessToken, { coachId });
      setCalls(payload.calls ?? []);
      setError(null);
    } catch {
      // Non-fatal: the hub still works without the schedule strip.
    } finally {
      setLoaded(true);
    }
  }, [accessToken, coachId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  const respond = useCallback(
    async (call: ClientScheduledCall, accept: boolean) => {
      setBusyId(call.id);
      setError(null);
      try {
        const updated = accept
          ? await acceptClientScheduledCall(accessToken, call.id)
          : await declineClientScheduledCall(accessToken, call.id);
        setCalls((prev) =>
          accept
            ? prev.map((c) => (c.id === updated.id ? updated : c))
            : prev.filter((c) => c.id !== updated.id),
        );
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Couldn't send that. Try again.",
        );
      } finally {
        setBusyId(null);
      }
    },
    [accessToken],
  );

  // Mirror confirmed calls onto the device calendar when the athlete already
  // connected calendar sync. Best effort: never blocks or surfaces errors.
  useEffect(() => {
    const confirmed = calls.filter((c) => c.status === "confirmed");
    if (confirmed.length === 0) return;
    void syncScheduledCallsToCalendar(
      confirmed.map((c) => ({
        id: c.id,
        title: c.title,
        note: c.note,
        scheduledStartAt: c.scheduled_start_at,
        durationMinutes: c.duration_minutes,
        coachName: coachName ?? null,
      })),
    ).catch(() => {
      /* calendar sync is optional */
    });
  }, [calls, coachName]);

  const visible = useMemo(
    () =>
      calls
        .filter((c) => c.status === "pending" || c.status === "confirmed")
        .sort(
          (a, b) =>
            new Date(a.scheduled_start_at).getTime() -
            new Date(b.scheduled_start_at).getTime(),
        )
        .slice(0, 3),
    [calls],
  );

  if (!loaded || visible.length === 0) return null;

  const coachLabel = coachName?.trim() || "Your coach";

  return (
    <View style={styles.stack}>
      {visible.map((call) => {
        const pending = call.status === "pending";
        const busy = busyId === call.id;
        return (
          <View
            key={call.id}
            style={[styles.card, pending ? styles.cardPending : null]}
          >
            <View style={styles.headerRow}>
              <View
                style={[styles.iconWrap, pending ? styles.iconWrapPending : null]}
              >
                <Ionicons
                  color={pending ? theme.colors.primary : theme.colors.success}
                  name={pending ? "calendar-outline" : "videocam-outline"}
                  size={17}
                />
              </View>
              <View style={styles.copy}>
                <Text style={styles.eyebrow}>
                  {pending ? `${coachLabel} wants to meet` : "Call booked"}
                </Text>
                <Text numberOfLines={1} style={styles.when}>
                  {formatWhen(call.scheduled_start_at)}
                </Text>
              </View>
              <Text style={styles.duration}>{call.duration_minutes} min</Text>
            </View>

            {call.title && call.title !== "Coaching call" ? (
              <Text numberOfLines={2} style={styles.title} translate={false}>
                {call.title}
              </Text>
            ) : null}
            {call.note ? (
              <Text numberOfLines={3} style={styles.note} translate={false}>
                {call.note}
              </Text>
            ) : null}

            {pending ? (
              <View style={styles.actions}>
                <Pressable
                  accessibilityLabel="Accept this call time"
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void respond(call, true)}
                  style={({ pressed }) => [
                    styles.acceptBtn,
                    busy ? styles.disabled : null,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  {busy ? (
                    <ActivityIndicator color={theme.colors.background} size="small" />
                  ) : (
                    <>
                      <Ionicons
                        color={theme.colors.background}
                        name="checkmark"
                        size={16}
                      />
                      <Text style={styles.acceptText}>Accept</Text>
                    </>
                  )}
                </Pressable>
                <Pressable
                  accessibilityLabel="Decline this call time"
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void respond(call, false)}
                  style={({ pressed }) => [
                    styles.declineBtn,
                    busy ? styles.disabled : null,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <Text style={styles.declineText}>Can't make it</Text>
                </Pressable>
              </View>
            ) : (
              <Text style={styles.hint}>
                {coachLabel} will call you in the app at this time.
              </Text>
            )}

            {error && busyId === null ? (
              <Text style={styles.error}>{error}</Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    stack: { gap: 10 },
    card: {
      backgroundColor: c.surface,
      borderColor: c.borderSoft,
      borderRadius: 18,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 10,
      padding: 14,
    },
    cardPending: {
      borderColor: "rgba(255,111,34,0.4)",
      borderWidth: 1,
    },
    headerRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 11,
    },
    iconWrap: {
      alignItems: "center",
      backgroundColor: "rgba(52, 211, 153, 0.16)",
      borderRadius: 12,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    iconWrapPending: {
      backgroundColor: "rgba(255,111,34,0.14)",
    },
    copy: { flex: 1, gap: 2, minWidth: 0 },
    eyebrow: {
      color: c.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    when: {
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 15.5,
    },
    duration: {
      color: c.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    title: {
      color: c.textSecondary,
      fontFamily: F.medium,
      fontSize: 13.5,
    },
    note: {
      color: c.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    actions: {
      flexDirection: "row",
      gap: 8,
    },
    acceptBtn: {
      alignItems: "center",
      backgroundColor: c.primary,
      borderRadius: 13,
      flex: 1,
      flexDirection: "row",
      gap: 7,
      justifyContent: "center",
      minHeight: 46,
    },
    acceptText: {
      color: c.background,
      fontFamily: F.bold,
      fontSize: 14.5,
    },
    declineBtn: {
      alignItems: "center",
      borderColor: c.borderSoft,
      borderRadius: 13,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 46,
      paddingHorizontal: 16,
    },
    declineText: {
      color: c.textSecondary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    hint: {
      color: c.textMuted,
      fontFamily: F.medium,
      fontSize: 12.5,
    },
    error: {
      color: c.error,
      fontFamily: F.medium,
      fontSize: 12.5,
    },
    disabled: { opacity: 0.5 },
    pressed: { opacity: 0.88 },
  });
}
