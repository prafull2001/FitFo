import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import {
  buildClientIntakeSummary,
  collectIntakePhotos,
} from "../lib/coachIntakeDisplay";
import { buildClientVitals, type NutritionTargets } from "../lib/coachClientNutrition";
import {
  buildClientWorkoutActivity,
  coachingSessionTitle,
  workoutsThisWeekCount,
} from "../lib/coachClientWorkouts";
import { Text } from "../components/LocalizedText";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import {
  CoachApiError,
  cancelPrivateCall,
  endCoachPrivateCall,
  getClientDeepDive,
  getCoachPrivateCall,
  joinCoachPrivateCall,
  startPrivateCall,
  updateClientSettings,
  type ClientDeepDive,
  type CoachProgram,
  type CohortClient,
  type CoachSession,
} from "../lib/coachApi";
import {
  PrivateCallOverlay,
  useCoachPrivateCall,
} from "../components/calls/PrivateCallOverlay";

type Row = Record<string, unknown>;
type Tab = "intake" | "about" | "program" | "logs" | "checkins";

const TABS: { key: Tab; label: string }[] = [
  { key: "intake", label: "Intake" },
  { key: "about", label: "About" },
  { key: "program", label: "Program" },
  { key: "logs", label: "Logs" },
  { key: "checkins", label: "Check-ins" },
];

const CADENCE_OPTIONS = [3, 7, 14, 30];

// ── Small safe getters over the loosely-typed deep-dive rows ─────────────
function gv(row: Row | null | undefined, key: string): unknown {
  return row ? row[key] : undefined;
}
function gstr(row: Row | null | undefined, key: string): string | null {
  const v = gv(row, key);
  return typeof v === "string" && v.trim() ? v : null;
}
function gnum(row: Row | null | undefined, key: string): number | null {
  const v = gv(row, key);
  return typeof v === "number" ? v : null;
}
function checkinHasPhotos(row: Row | null | undefined): boolean {
  const urls = gv(row, "photo_urls");
  return Array.isArray(urls) && urls.some((url) => typeof url === "string" && url.trim());
}
function prettify(value: string | null): string {
  if (!value) return "—";
  return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
function relativeTime(iso: string | null): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const diff = Date.now() - then;
  const days = Math.floor(diff / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

interface CoachClientScreenProps {
  session: CoachSession;
  client: CohortClient;
  onBack: () => void;
  /** Open 1:1 DM with this client. */
  onOpenChat?: (client: CohortClient) => void;
  /** Open this client's current assignment in the coach program editor. */
  onEditProgram?: (program: CoachProgram) => void;
  themeMode?: ThemeMode;
  initialTab?: Tab;
}

/**
 * Single-client deep dive — the roster drill-down. Mirrors the web dashboard's
 * client detail (About / Program / Logs / Check-ins) from `/coaching/me-cohort
 * ?client_id=`, including the coach-editable check-in cadence.
 */
export function CoachClientScreen({
  session,
  client,
  onBack,
  onOpenChat,
  onEditProgram,
  themeMode = "dark",
  initialTab = "intake",
}: CoachClientScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();

  const [data, setData] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);
  const isLinked = Boolean(client.profile_id);

  const privateCall = useCoachPrivateCall({
    token: session.token,
    clientId: client.id,
    peerLabel: client.preferred_name || client.name || "Client",
    startPrivateCall,
    getCall: getCoachPrivateCall,
    cancelCall: cancelPrivateCall,
    endCall: endCoachPrivateCall,
    joinCall: joinCoachPrivateCall,
  });

  useEffect(() => {
    setTab(initialTab);
  }, [client.id, initialTab]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await getClientDeepDive(session.token, client.id));
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Failed to load client.");
    } finally {
      setLoading(false);
    }
  }, [session.token, client.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const name = client.preferred_name || client.name || "Unnamed client";
  const initial = name.trim().charAt(0).toUpperCase() || "?";

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      <View style={styles.topBar}>
        <Pressable onPress={onBack} hitSlop={8} style={styles.backButton}>
          <Ionicons color={theme.colors.textMuted} name="chevron-back" size={20} />
          <Text style={styles.backText}>Roster</Text>
        </Pressable>
      </View>

      <View style={styles.header}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <View style={styles.headerCopy}>
          <Text style={styles.name}>{name}</Text>
          <Text style={styles.headerSub}>
            {prettify(client.tier)} · {prettify(client.status)}
            {client.last_activity_at ? ` · active ${relativeTime(client.last_activity_at)}` : ""}
          </Text>
        </View>
      </View>

      <View style={styles.actionRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isLinked ? "Call client" : "Client must link their FitFo account to call"}
          disabled={!isLinked || privateCall.busy}
          onPress={() => void privateCall.start("video")}
          style={({ pressed }) => [
            styles.actionBtnPrimary,
            (!isLinked || privateCall.busy) ? styles.actionBtnDisabled : null,
            pressed && isLinked ? styles.actionBtnPressed : null,
          ]}
        >
          <Ionicons
            color={isLinked ? theme.colors.background : theme.colors.textMuted}
            name="videocam"
            size={18}
          />
          <Text
            style={[
              styles.actionBtnPrimaryText,
              !isLinked ? styles.actionBtnDisabledText : null,
            ]}
          >
            {privateCall.busy ? "Calling…" : "Call"}
          </Text>
        </Pressable>
        {onOpenChat ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Message client"
            onPress={() => onOpenChat(client)}
            style={({ pressed }) => [
              styles.actionBtnSecondary,
              pressed ? styles.actionBtnPressed : null,
            ]}
          >
            <Ionicons color={theme.colors.textPrimary} name="chatbubble-outline" size={17} />
            <Text style={styles.actionBtnSecondaryText}>Message</Text>
          </Pressable>
        ) : null}
      </View>
      {!isLinked ? (
        <Text style={styles.actionHint}>
          Send an access code so they can link FitFo, then you can call them here.
        </Text>
      ) : null}

      <PrivateCallOverlay
        busy={privateCall.busy}
        call={privateCall.call}
        error={privateCall.error}
        join={privateCall.join}
        peerLabel={name}
        role="coach"
        themeMode={themeMode}
        onCancel={() => void privateCall.cancel()}
        onDismissTerminal={privateCall.clear}
        onEnd={() => void privateCall.end()}
      />

      <View style={styles.tabs}>
        {TABS.map((t) => (
          <Pressable key={t.key} onPress={() => setTab(t.key)} style={styles.tab}>
            <Text style={[styles.tabText, tab === t.key ? styles.tabTextActive : null]}>
              {t.label}
            </Text>
            <View style={[styles.tabUnderline, tab === t.key ? styles.tabUnderlineActive : null]} />
          </Pressable>
        ))}
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : error ? (
          <View style={styles.centered}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void load()} style={styles.retry}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : data ? (
          <>
            {tab === "intake" ? (
              <IntakeTab
                data={data}
                theme={theme}
                weightTodayLbs={client.weight_today?.weight_lbs ?? null}
              />
            ) : tab === "about" ? (
              <AboutTab data={data} theme={theme} />
            ) : tab === "program" ? (
              <ProgramTab data={data} onEditProgram={onEditProgram} theme={theme} />
            ) : tab === "logs" ? (
              <>
                <RecentWorkoutsPanel data={data} onViewAll={() => setTab("logs")} theme={theme} />
                <LogsTab data={data} theme={theme} />
              </>
            ) : (
              <CheckinsTab
                data={data}
                theme={theme}
                token={session.token}
                clientId={client.id}
                onUpdated={() => void load()}
              />
            )}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

// ── Intake ───────────────────────────────────────────────────────────────
function IntakeTab({
  data,
  theme,
  weightTodayLbs,
}: {
  data: ClientDeepDive;
  theme: Theme;
  weightTodayLbs?: number | null;
}) {
  const styles = createStyles(theme);
  const weightTrend = data.weight.map((row) => ({
    weight_lbs: gnum(row, "weight_lbs"),
  }));
  const summary = buildClientIntakeSummary(data.intake, data.mobile, weightTrend);
  const photos = collectIntakePhotos(data.weekly_check_ins, data.progress_photos);
  const vitals = useMemo(
    () => buildClientVitals(data, weightTodayLbs ?? null),
    [data, weightTodayLbs],
  );

  if (!summary.hasIntake && photos.length === 0) {
    return (
      <View style={styles.tabBody}>
        <VitalsPanel vitals={vitals} theme={theme} />
        <Card theme={theme}>
          <Text style={styles.emptyIntakeTitle}>No intake yet</Text>
          <Text style={styles.emptyIntakeBody}>
            When they fill out the brief, their goal, schedule, gym access, injuries, and starting
            weight show up here.
          </Text>
        </Card>
      </View>
    );
  }

  const trainingFields = [
    { label: "Experience", value: summary.trainingExperience },
    { label: "Days per week", value: summary.daysPerWeek },
    { label: "Gym access", value: summary.gymAccess },
    { label: "Bodyweight", value: summary.currentBodyweight },
    { label: "Session length", value: summary.sessionLength },
    { label: "Available days", value: summary.trainingDays },
  ].filter((field) => field.value);

  return (
    <View style={styles.tabBody}>
      <VitalsPanel vitals={vitals} theme={theme} />

      <View style={styles.intakeHeading}>
        <Text translate={false} style={styles.intakeEyebrow}>
          CLIENT INTAKE
        </Text>
        {summary.submittedAt ? (
          <Text style={styles.intakeSubmitted}>
            Submitted {relativeTime(summary.submittedAt)}
          </Text>
        ) : null}
      </View>

      {summary.goal || summary.mainStruggle ? (
        <View style={styles.intakeFocusCard}>
          <View style={styles.intakeFocusHeader}>
            <View style={styles.intakeFocusIcon}>
              <Ionicons color={theme.colors.primary} name="flag-outline" size={16} />
            </View>
            <Text translate={false} style={styles.intakeFocusLabel}>
              COACHING FOCUS
            </Text>
          </View>
          {summary.goal ? <Text style={styles.intakeGoal}>{summary.goal}</Text> : null}
          {summary.mainStruggle ? (
            <View
              style={[
                styles.intakeStruggle,
                summary.goal ? styles.intakeStruggleWithGoal : null,
              ]}
            >
              <Text style={styles.intakeStruggleLabel}>Main struggle</Text>
              <Text style={styles.intakeStruggleValue}>{summary.mainStruggle}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {trainingFields.length > 0 ? (
        <Card title="Training setup" theme={theme}>
          <View style={styles.intakeSetupGrid}>
            {trainingFields.map((field) => (
              <View key={field.label} style={styles.intakeSetupTile}>
                <Text translate={false} style={styles.intakeSetupLabel}>
                  {field.label.toUpperCase()}
                </Text>
                <Text style={styles.intakeSetupValue}>{field.value}</Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {summary.injuriesLimitations ? (
        <View style={styles.intakeAlertCard}>
          <View style={styles.intakeAlertHeader}>
            <Ionicons color={theme.colors.error} name="alert-circle-outline" size={18} />
            <Text style={styles.intakeAlertTitle}>Injuries / limitations</Text>
          </View>
          <Text style={styles.intakeAlertValue}>{summary.injuriesLimitations}</Text>
        </View>
      ) : null}

      {summary.weakPoints.length > 0 ? (
        <Card title="Weak points" theme={theme}>
          <View style={styles.pillRow}>
            {summary.weakPoints.map((point) => (
              <View key={point} style={styles.pill}>
                <Text style={styles.pillText}>{point}</Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {photos.length > 0 ? (
        <Card title="Progress photos" theme={theme}>
          <View style={styles.photoGrid}>
            {photos.map((photo) => (
              <Pressable
                key={photo.url}
                onPress={() => void Linking.openURL(photo.url)}
                style={styles.photoTile}
              >
                <Image source={{ uri: photo.url }} style={styles.photoImage} />
                <Text numberOfLines={1} style={styles.photoLabel}>
                  {photo.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </Card>
      ) : null}
    </View>
  );
}

// ── Recent workouts ───────────────────────────────────────────────────────
function RecentWorkoutsPanel({
  data,
  onViewAll,
  theme,
}: {
  data: ClientDeepDive;
  onViewAll: () => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const activities = useMemo(
    () =>
      buildClientWorkoutActivity({
        workouts: data.workouts as Row[],
        workout_logs: data.workout_logs as Row[],
        mobile: data.mobile as { completed_workouts?: Row[] } | null,
        limit: 5,
      }),
    [data],
  );
  const thisWeek = workoutsThisWeekCount(
    buildClientWorkoutActivity({
      workouts: data.workouts as Row[],
      workout_logs: data.workout_logs as Row[],
      mobile: data.mobile as { completed_workouts?: Row[] } | null,
    }),
  );

  return (
    <Card title="Recent workouts" theme={theme}>
      {activities.length === 0 ? (
        <Text style={styles.cardSub}>No workouts logged yet.</Text>
      ) : (
        <>
          <Text style={styles.cardSub}>{thisWeek} this week</Text>
          {activities.map((item) => (
            <View key={item.id} style={styles.workoutRow}>
              <View style={styles.workoutCopy}>
                <Text style={styles.workoutTitle}>{item.title}</Text>
                <Text style={styles.workoutMeta}>
                  {relativeTime(item.completedAt)}
                  {item.durationMin ? ` · ${item.durationMin} min` : ""}
                  {item.setCount ? ` · ${item.setCount} sets` : ""}
                </Text>
              </View>
              <Text style={styles.workoutBadge}>{item.source === "coaching" ? "Program" : "App"}</Text>
            </View>
          ))}
          <Pressable onPress={onViewAll} style={styles.viewAllLink}>
            <Text style={styles.viewAllText}>View all logs</Text>
          </Pressable>
        </>
      )}
    </Card>
  );
}

// ── About ────────────────────────────────────────────────────────────────
function AboutTab({ data, theme }: { data: ClientDeepDive; theme: Theme }) {
  const styles = createStyles(theme);
  const activity = useMemo(
    () =>
      buildClientWorkoutActivity({
        workouts: data.workouts as Row[],
        workout_logs: data.workout_logs as Row[],
        mobile: data.mobile as { completed_workouts?: Row[] } | null,
      }),
    [data],
  );
  const adherencePct = gnum(data.adherence[0], "workout_adherence_pct");
  const intake = data.intake;
  const goal = gstr(intake, "goal") || client_goal(data);
  const motivation = gstr(intake, "motivation");
  const injuries = gstr(intake, "injuries");

  return (
    <View style={styles.tabBody}>
      <Card title="Training activity" theme={theme}>
        <View style={styles.statGrid}>
          <MiniStat label="Total" value={String(activity.length)} theme={theme} />
          <MiniStat label="This week" value={String(workoutsThisWeekCount(activity))} theme={theme} />
          <MiniStat label="PRs" value={String(data.prs.length)} theme={theme} />
          <MiniStat
            label="Adherence"
            value={adherencePct != null ? `${Math.round(adherencePct)}%` : "—"}
            theme={theme}
          />
        </View>
      </Card>

      {goal || motivation || injuries ? (
        <Card title="Onboarding" theme={theme}>
          {goal ? <Detail label="Goal" value={goal} theme={theme} /> : null}
          {motivation ? <Detail label="What success looks like" value={motivation} theme={theme} /> : null}
          {injuries ? <Detail label="Injuries / limitations" value={injuries} theme={theme} /> : null}
        </Card>
      ) : (
        <EmptyNote theme={theme}>No onboarding brief submitted yet.</EmptyNote>
      )}
    </View>
  );
}

function client_goal(data: ClientDeepDive): string | null {
  return gstr(data.client, "goal_statement");
}

// ── Program ───────────────────────────────────────────────────────────────
function ProgramTab({
  data,
  onEditProgram,
  theme,
}: {
  data: ClientDeepDive;
  onEditProgram?: (program: CoachProgram) => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const program = data.program;
  const weeks = (gv(program, "weeks") as Row[] | undefined) ?? [];
  const [activeWeek, setActiveWeek] = useState(0);

  if (!program) {
    return <EmptyNote theme={theme}>No program assigned yet.</EmptyNote>;
  }

  const week = weeks[activeWeek] as Row | undefined;
  const days =
    (gv(week, "workouts") as Row[] | undefined) ??
    (gv(week, "days") as Row[] | undefined) ??
    [];

  return (
    <View style={styles.tabBody}>
      <Card title={gstr(program, "name") || "Current program"} theme={theme}>
        <Text style={styles.cardSub}>
          {weeks.length} week{weeks.length === 1 ? "" : "s"} · {prettify(gstr(program, "status"))}
        </Text>
        {onEditProgram ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit client program"
            onPress={() => onEditProgram(program as unknown as CoachProgram)}
            style={({ pressed }) => [styles.editProgramButton, pressed ? { opacity: 0.75 } : null]}
          >
            <Ionicons color={theme.colors.background} name="create-outline" size={17} />
            <Text style={styles.editProgramButtonText}>Edit plan</Text>
          </Pressable>
        ) : null}
      </Card>

      {weeks.length > 0 ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.weekRow}>
            {weeks.map((_, i) => (
              <Pressable
                key={i}
                onPress={() => setActiveWeek(i)}
                style={[styles.weekChip, activeWeek === i ? styles.weekChipActive : null]}
              >
                <Text style={[styles.weekChipText, activeWeek === i ? styles.weekChipTextActive : null]}>
                  W{i + 1}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          {days.map((day, di) => {
            const exercises = (gv(day, "exercises") as Row[] | undefined) ?? [];
            return (
              <Card key={di} title={gstr(day, "name") || `Day ${di + 1}`} theme={theme}>
                {exercises.length === 0 ? (
                  <Text style={styles.cardSub}>Rest / unstructured</Text>
                ) : (
                  exercises.map((ex, ei) => (
                    <View key={ei} style={styles.exRow}>
                      <Text style={styles.exName}>{gstr(ex, "name") || "Exercise"}</Text>
                      <Text style={styles.exMeta}>
                        {gstr(ex, "sets") || gnum(ex, "sets") || "—"} × {gstr(ex, "reps") || gnum(ex, "reps") || "—"}
                      </Text>
                    </View>
                  ))
                )}
              </Card>
            );
          })}
        </>
      ) : (
        <EmptyNote theme={theme}>Program has no weeks yet.</EmptyNote>
      )}
    </View>
  );
}

// ── Logs ──────────────────────────────────────────────────────────────────
function LogsTab({ data, theme }: { data: ClientDeepDive; theme: Theme }) {
  const styles = createStyles(theme);
  const logsBySession = useMemo(() => {
    const map = new Map<string, number>();
    for (const log of data.workout_logs ?? []) {
      const sid = gstr(log as Row, "session_id");
      if (!sid) continue;
      map.set(sid, (map.get(sid) ?? 0) + 1);
    }
    return map;
  }, [data.workout_logs]);

  const sessions = useMemo(() => {
    return [...data.workouts]
      .filter((row) => gv(row as Row, "completed_at"))
      .sort((a, b) => {
        const da = new Date(gstr(a as Row, "completed_at") || 0).getTime();
        const db = new Date(gstr(b as Row, "completed_at") || 0).getTime();
        return db - da;
      })
      .slice(0, 30);
  }, [data.workouts]);

  const appWorkouts = useMemo(
    () =>
      buildClientWorkoutActivity({
        workouts: [],
        mobile: data.mobile as { completed_workouts?: Row[] } | null,
        limit: 10,
      }),
    [data.mobile],
  );

  if (sessions.length === 0 && appWorkouts.length === 0) {
    return <EmptyNote theme={theme}>No logged sessions yet.</EmptyNote>;
  }

  return (
    <View style={styles.tabBody}>
      {sessions.map((s, i) => {
        const row = s as Row;
        const when = gstr(row, "completed_at");
        const sid = gstr(row, "id");
        const setCount = sid ? logsBySession.get(sid) : undefined;
        return (
          <Card key={sid || i} theme={theme}>
            <View style={styles.logTop}>
              <Text style={styles.logTitle}>{coachingSessionTitle(row)}</Text>
              <Text style={styles.logDate}>{relativeTime(when)}</Text>
            </View>
            <Text style={styles.logNotes}>
              Program
              {gnum(row, "duration_min") != null ? ` · ${gnum(row, "duration_min")} min` : ""}
              {setCount ? ` · ${setCount} sets` : ""}
            </Text>
          </Card>
        );
      })}
      {appWorkouts.map((item) => (
        <Card key={item.id} theme={theme}>
          <View style={styles.logTop}>
            <Text style={styles.logTitle}>{item.title}</Text>
            <Text style={styles.logDate}>{relativeTime(item.completedAt)}</Text>
          </View>
          <Text style={styles.logNotes}>
            App workout{item.setCount ? ` · ${item.setCount} sets` : ""}
          </Text>
        </Card>
      ))}
    </View>
  );
}

// ── Check-ins ─────────────────────────────────────────────────────────────
function CheckinsTab({
  data,
  theme,
  token,
  clientId,
  onUpdated,
}: {
  data: ClientDeepDive;
  theme: Theme;
  token: string;
  clientId: string;
  onUpdated: () => void;
}) {
  const styles = createStyles(theme);
  const current = gnum(data.client, "check_in_interval_days");
  const [saving, setSaving] = useState<number | null>(null);

  const setCadence = async (days: number) => {
    if (days === current) return;
    setSaving(days);
    try {
      await updateClientSettings(token, clientId, { check_in_interval_days: days });
      onUpdated();
    } catch {
      // keep the prior cadence on failure; the list reload would surface drift
    } finally {
      setSaving(null);
    }
  };

  const weight = data.weight[0];
  const weightLbs = gnum(weight, "weight_lbs");
  const rolling = gnum(weight, "rolling_7day_lbs");

  return (
    <View style={styles.tabBody}>
      <Card title="Check-in frequency" theme={theme}>
        <View style={styles.cadenceRow}>
          {CADENCE_OPTIONS.map((opt) => {
            const active = current === opt;
            return (
              <Pressable
                key={opt}
                disabled={saving != null}
                onPress={() => void setCadence(opt)}
                style={[styles.cadenceChip, active ? styles.cadenceChipActive : null]}
              >
                {saving === opt ? (
                  <ActivityIndicator color={theme.colors.background} size="small" />
                ) : (
                  <Text style={[styles.cadenceText, active ? styles.cadenceTextActive : null]}>
                    {opt}d
                  </Text>
                )}
              </Pressable>
            );
          })}
        </View>
      </Card>

      {weightLbs != null ? (
        <Card title="Latest weight" theme={theme}>
          <View style={styles.statGrid}>
            <MiniStat label="Weight" value={`${weightLbs} lb`} theme={theme} />
            {rolling != null ? (
              <MiniStat label="7-day avg" value={`${Math.round(rolling)} lb`} theme={theme} />
            ) : null}
          </View>
        </Card>
      ) : null}

      <Card title={`Check-ins (${data.weekly_check_ins.length})`} theme={theme}>
        {data.weekly_check_ins.length === 0 ? (
          <Text style={styles.cardSub}>No check-ins submitted yet.</Text>
        ) : (
          data.weekly_check_ins.slice(0, 12).map((w, i) => (
            <View key={i} style={styles.checkinRow}>
              <Ionicons color={theme.colors.textMuted} name="calendar-outline" size={16} />
              <Text style={styles.checkinDate}>
                {relativeTime(gstr(w, "created_at") || gstr(w, "date"))}
              </Text>
              {gv(w, "photo_url") || gv(w, "front_photo_url") || checkinHasPhotos(w) ? (
                <Ionicons color={theme.colors.primary} name="camera" size={16} />
              ) : null}
            </View>
          ))
        )}
      </Card>
    </View>
  );
}

// ── Vitals + nutrition targets ─────────────────────────────────────────────
function VitalsPanel({
  vitals,
  theme,
}: {
  vitals: ReturnType<typeof buildClientVitals>;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.vitalsWrap}>
      <View style={styles.vitalRow}>
        <VitalTile label="Age" value={vitals.age} theme={theme} />
        <VitalTile label="Height" value={vitals.height} theme={theme} />
        <VitalTile label="Weight" value={vitals.weight} theme={theme} />
      </View>
      <NutritionCard targets={vitals.targets} theme={theme} />
    </View>
  );
}

function VitalTile({
  label,
  value,
  theme,
}: {
  label: string;
  value: string | null;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const has = Boolean(value);
  return (
    <View style={[styles.vitalTile, has ? styles.vitalTileFilled : null]}>
      <Text translate={false} style={styles.vitalLabel}>
        {label.toUpperCase()}
      </Text>
      <Text style={[styles.vitalValue, has ? null : styles.vitalValueEmpty]}>{value || "—"}</Text>
    </View>
  );
}

const MACRO_LABEL = { protein: "Protein", carbs: "Carbs", fat: "Fat" } as const;

function MacroRow({
  kind,
  grams,
  kcal,
  maintenance,
  theme,
}: {
  kind: keyof typeof MACRO_LABEL;
  grams: number;
  kcal: number;
  maintenance: number;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const barColor =
    kind === "protein" ? theme.colors.primary : kind === "carbs" ? "#38bdf8" : "#fbbf24";
  const pct = maintenance > 0 ? Math.min(100, Math.round((kcal / maintenance) * 100)) : 0;
  return (
    <View style={styles.macroRow}>
      <View style={styles.macroTop}>
        <Text style={styles.macroLabel}>{MACRO_LABEL[kind]}</Text>
        <Text style={styles.macroGrams}>{grams}g</Text>
      </View>
      <View style={styles.macroTrack}>
        <View style={[styles.macroFill, { backgroundColor: barColor, width: `${pct}%` }]} />
      </View>
    </View>
  );
}

function NutritionCard({ targets, theme }: { targets: NutritionTargets | null; theme: Theme }) {
  const styles = createStyles(theme);
  if (!targets) {
    return (
      <View style={styles.nutritionEmpty}>
        <Text translate={false} style={styles.nutritionEmptyTitle}>
          MAINTENANCE & MACROS
        </Text>
        <Text style={styles.nutritionEmptyBody}>Add age & height to calculate targets.</Text>
      </View>
    );
  }

  const days = targets.daysPerWeek;
  const basis = [
    "Mifflin-St Jeor",
    days ? `${days} day${days === 1 ? "" : "s"}/wk` : null,
    targets.sexKnown ? null : "sex est.",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={styles.nutritionCard}>
      <View style={styles.nutritionHead}>
        <Text translate={false} style={styles.nutritionEyebrow}>
          MAINTENANCE
        </Text>
        <Text style={styles.nutritionValue}>
          {targets.maintenance.toLocaleString()}
          <Text style={styles.nutritionUnit}> kcal / day</Text>
        </Text>
        <Text style={styles.nutritionBasis}>{basis}</Text>
      </View>
      <View style={styles.macroBlock}>
        <MacroRow
          kind="protein"
          grams={targets.protein}
          kcal={targets.proteinKcal}
          maintenance={targets.maintenance}
          theme={theme}
        />
        <MacroRow
          kind="carbs"
          grams={targets.carbs}
          kcal={targets.carbsKcal}
          maintenance={targets.maintenance}
          theme={theme}
        />
        <MacroRow
          kind="fat"
          grams={targets.fat}
          kcal={targets.fatKcal}
          maintenance={targets.maintenance}
          theme={theme}
        />
      </View>
    </View>
  );
}

// ── Shared bits ───────────────────────────────────────────────────────────
type Theme = ReturnType<typeof getTheme>;

function Card({ title, children, theme }: { title?: string; children: React.ReactNode; theme: Theme }) {
  const styles = createStyles(theme);
  return (
    <View style={styles.card}>
      {title ? <Text style={styles.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

function MiniStat({ label, value, theme }: { label: string; value: string; theme: Theme }) {
  const styles = createStyles(theme);
  return (
    <View style={styles.miniStat}>
      <Text style={styles.miniValue}>{value}</Text>
      <Text style={styles.miniLabel}>{label}</Text>
    </View>
  );
}

function Detail({ label, value, theme }: { label: string; value: string; theme: Theme }) {
  const styles = createStyles(theme);
  return (
    <View style={styles.detail}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function EmptyNote({ children, theme }: { children: React.ReactNode; theme: Theme }) {
  const styles = createStyles(theme);
  return (
    <View style={styles.tabBody}>
      <Text style={styles.emptyText}>{children}</Text>
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    topBar: { paddingHorizontal: 16, paddingTop: 8 },
    backButton: { alignItems: "center", alignSelf: "flex-start", flexDirection: "row", gap: 2, paddingVertical: 6 },
    backText: { color: colors.textMuted, fontFamily: F.medium, fontSize: 15 },
    header: { alignItems: "center", flexDirection: "row", gap: 14, paddingHorizontal: 22, paddingTop: 8 },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 28,
      height: 56,
      justifyContent: "center",
      width: 56,
    },
    avatarText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 22 },
    headerCopy: { flex: 1, gap: 3 },
    name: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 24, letterSpacing: -0.5 },
    headerSub: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 13 },
    actionRow: {
      flexDirection: "row",
      gap: 10,
      marginTop: 16,
      paddingHorizontal: 22,
    },
    actionBtnPrimary: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 12,
      flex: 1,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      paddingVertical: 12,
    },
    actionBtnSecondary: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      paddingVertical: 12,
    },
    actionBtnPressed: { opacity: 0.88 },
    actionBtnDisabled: { backgroundColor: colors.surfaceMuted, opacity: 0.7 },
    actionBtnPrimaryText: { color: colors.background, fontFamily: F.bold, fontSize: 15 },
    actionBtnSecondaryText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 15 },
    actionBtnDisabledText: { color: colors.textMuted },
    actionHint: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 8,
      paddingHorizontal: 22,
    },
    tabs: {
      borderBottomColor: colors.borderSoft,
      borderBottomWidth: 1,
      flexDirection: "row",
      marginTop: 18,
      paddingHorizontal: 16,
    },
    tab: { alignItems: "center", flex: 1, paddingVertical: 12 },
    tabText: { color: colors.textMuted, fontFamily: F.bold, fontSize: 14 },
    tabTextActive: { color: colors.textPrimary },
    tabUnderline: { backgroundColor: "transparent", borderRadius: 2, height: 2, marginTop: 10, width: "60%" },
    tabUnderlineActive: { backgroundColor: colors.primary },
    scroll: { flexGrow: 1, paddingTop: 16 },
    tabBody: { gap: 12, paddingHorizontal: 16 },
    vitalsWrap: { gap: 10 },
    vitalRow: { flexDirection: "row", gap: 8 },
    vitalTile: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      gap: 2,
      paddingVertical: 12,
    },
    vitalTileFilled: {
      backgroundColor: `${colors.primary}10`,
      borderColor: `${colors.primary}40`,
    },
    vitalLabel: { color: colors.textMuted, fontFamily: MONO, fontSize: 10, letterSpacing: 0.6 },
    vitalValue: { color: colors.textPrimary, fontFamily: F.black, fontSize: 20 },
    vitalValueEmpty: { color: colors.textMuted },
    nutritionCard: {
      backgroundColor: `${colors.primary}10`,
      borderColor: `${colors.primary}40`,
      borderRadius: 12,
      borderWidth: 1,
      overflow: "hidden",
    },
    nutritionHead: { alignItems: "center", gap: 2, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12 },
    nutritionEyebrow: { color: colors.primary, fontFamily: F.bold, fontSize: 10, letterSpacing: 0.8 },
    nutritionValue: { color: colors.textPrimary, fontFamily: F.black, fontSize: 30, letterSpacing: -0.5 },
    nutritionUnit: { color: colors.textMuted, fontFamily: F.bold, fontSize: 12 },
    nutritionBasis: { color: colors.textMuted, fontFamily: F.medium, fontSize: 11 },
    macroBlock: {
      backgroundColor: colors.surface,
      borderTopColor: `${colors.primary}22`,
      borderTopWidth: 1,
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    macroRow: { gap: 6 },
    macroTop: { alignItems: "baseline", flexDirection: "row", justifyContent: "space-between" },
    macroLabel: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 12 },
    macroGrams: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 13 },
    macroTrack: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 999,
      height: 6,
      overflow: "hidden",
    },
    macroFill: { borderRadius: 999, height: "100%" },
    nutritionEmpty: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderStyle: "dashed",
      borderWidth: 1,
      gap: 4,
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    nutritionEmptyTitle: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 11, letterSpacing: 0.6 },
    nutritionEmptyBody: { color: colors.textMuted, fontFamily: F.medium, fontSize: 12, textAlign: "center" },
    centered: { alignItems: "center", gap: 14, paddingTop: 56 },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      gap: 10,
      padding: 16,
    },
    cardTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    cardSub: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 13 },
    editProgramButton: {
      alignItems: "center",
      alignSelf: "flex-start",
      backgroundColor: colors.primary,
      borderRadius: 8,
      flexDirection: "row",
      gap: 7,
      marginTop: 4,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    editProgramButtonText: { color: colors.background, fontFamily: F.bold, fontSize: 13 },
    statGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    miniStat: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 4,
      flexBasis: "47%",
      flexGrow: 1,
      gap: 2,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    miniValue: { color: colors.textPrimary, fontFamily: F.black, fontSize: 18 },
    miniLabel: { color: colors.textMuted, fontFamily: MONO, fontSize: 10, letterSpacing: 0.5 },
    detail: { gap: 3 },
    detailLabel: { color: colors.textMuted, fontFamily: MONO, fontSize: 10, letterSpacing: 0.6 },
    detailValue: { color: colors.textPrimary, fontFamily: F.medium, fontSize: 14, lineHeight: 20 },
    weekRow: { gap: 8, paddingVertical: 2 },
    weekChip: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    weekChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    weekChipText: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 13 },
    weekChipTextActive: { color: colors.background },
    exRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 4,
    },
    exName: { color: colors.textPrimary, flex: 1, fontFamily: F.medium, fontSize: 14 },
    exMeta: { color: colors.textSecondary, fontFamily: MONO, fontSize: 12 },
    logTop: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
    logTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    logDate: { color: colors.textMuted, fontFamily: F.medium, fontSize: 12 },
    logNotes: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 13, lineHeight: 18 },
    workoutRow: {
      alignItems: "center",
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 10,
      paddingVertical: 10,
    },
    workoutCopy: { flex: 1, gap: 2 },
    workoutTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    workoutMeta: { color: colors.textMuted, fontFamily: F.medium, fontSize: 12 },
    workoutBadge: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    viewAllLink: { marginTop: 4, paddingVertical: 6 },
    viewAllText: { color: colors.primary, fontFamily: F.bold, fontSize: 14 },
    cadenceRow: { flexDirection: "row", gap: 8 },
    cadenceChip: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 4,
      flex: 1,
      justifyContent: "center",
      minHeight: 40,
    },
    cadenceChipActive: { backgroundColor: colors.primary },
    cadenceText: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 14 },
    cadenceTextActive: { color: colors.background },
    checkinRow: { alignItems: "center", flexDirection: "row", gap: 10, paddingVertical: 6 },
    checkinDate: { color: colors.textPrimary, flex: 1, fontFamily: F.medium, fontSize: 14 },
    emptyText: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 15, textAlign: "center" },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 15, textAlign: "center" },
    retry: {
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      paddingHorizontal: 18,
      paddingVertical: 10,
    },
    retryText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    intakeHeading: { gap: 3, paddingHorizontal: 2 },
    intakeEyebrow: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.8,
    },
    intakeSubmitted: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    intakeFocusCard: {
      backgroundColor: `${colors.primary}12`,
      borderColor: `${colors.primary}45`,
      borderRadius: 14,
      borderWidth: 1,
      gap: 14,
      padding: 18,
    },
    intakeFocusHeader: { alignItems: "center", flexDirection: "row", gap: 8 },
    intakeFocusIcon: {
      alignItems: "center",
      backgroundColor: `${colors.primary}18`,
      borderRadius: 8,
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    intakeFocusLabel: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.8,
    },
    intakeGoal: {
      color: colors.textPrimary,
      fontFamily: F.black,
      fontSize: 23,
      letterSpacing: -0.4,
      lineHeight: 28,
    },
    intakeStruggle: { gap: 4 },
    intakeStruggleWithGoal: {
      borderTopColor: `${colors.primary}28`,
      borderTopWidth: StyleSheet.hairlineWidth,
      paddingTop: 12,
    },
    intakeStruggleLabel: {
      color: colors.textMuted,
      fontFamily: MONO,
      fontSize: 10,
      letterSpacing: 0.5,
      textTransform: "uppercase",
    },
    intakeStruggleValue: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    intakeSetupGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    intakeSetupTile: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 10,
      flexBasis: "47%",
      flexGrow: 1,
      gap: 4,
      justifyContent: "center",
      minHeight: 68,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    intakeSetupLabel: {
      color: colors.textMuted,
      fontFamily: MONO,
      fontSize: 9,
      letterSpacing: 0.5,
    },
    intakeSetupValue: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      lineHeight: 18,
    },
    intakeAlertCard: {
      backgroundColor: `${colors.error}10`,
      borderColor: `${colors.error}38`,
      borderRadius: 12,
      borderWidth: 1,
      gap: 9,
      padding: 16,
    },
    intakeAlertHeader: { alignItems: "center", flexDirection: "row", gap: 8 },
    intakeAlertTitle: { color: colors.error, fontFamily: F.bold, fontSize: 14 },
    intakeAlertValue: {
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    emptyIntakeTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    emptyIntakeBody: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 6,
    },
    pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    pill: {
      backgroundColor: `${colors.primary}18`,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    pillText: { color: colors.primary, fontFamily: F.bold, fontSize: 11 },
    photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    photoTile: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      overflow: "hidden",
      width: "47%",
    },
    photoImage: { aspectRatio: 3 / 4, width: "100%" },
    photoLabel: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 10,
      paddingHorizontal: 6,
      paddingVertical: 4,
    },
  });
}
