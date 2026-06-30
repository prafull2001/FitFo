import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import {
  parseCoachingSessionNotes,
  sessionKeyForCoachingWorkout,
  isProgramWeekLocked,
} from "../../lib/coachingProgramPlan";
import type { CoachingPlanDelivery, CoachingProgram, CoachingProgramWorkout } from "../../types";
import { CoachingPageHeader } from "../coaching/CoachingPageHeader";
import { COACHING_PAGE, createCoachingPageStyles } from "../coaching/coachingTabStyles";

interface HubPlanScreenProps {
  themeMode: ThemeMode;
  coachName: string;
  program: CoachingProgram | null;
  currentWeek: number | null;
  planDelivery: CoachingPlanDelivery | null;
  recentSessions?: { id: string; day?: number | null; completed_at: string | null; notes?: string | null }[];
  /** When true, hides the back chevron (used as a top-level coaching tab). */
  embedded?: boolean;
  onBack?: () => void;
  onRefresh: () => void;
  clientId?: string | null;
  onStartWorkout?: (args: {
    workout: CoachingProgramWorkout;
    weekNumber: number;
    program: CoachingProgram;
    clientId: string;
  }) => void;
  onScheduleWeek?: () => Promise<void>;
  onRequestPlanChanges?: (request: string) => Promise<void>;
  onDownloadNutrition?: () => void;
}

/**
 * The hub plan detail: this week's training sessions plus the delivered
 * nutrition plan. Reached from the "View plan" / "Today's session" CTAs.
 */
export function HubPlanScreen({
  themeMode,
  coachName,
  program,
  currentWeek,
  planDelivery,
  recentSessions,
  embedded = false,
  onBack,
  onRefresh,
  clientId,
  onStartWorkout,
  onScheduleWeek,
  onCompleteWorkout,
  onRequestPlanChanges,
  onDownloadNutrition,
}: HubPlanScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const c = theme.colors;
  const tabBarScrollPad = useTabBarScrollPadding();

  const weeks = program?.weeks ?? [];
  const totalWeeks = weeks.length;
  const weekNumber = totalWeeks ? Math.min(Math.max(currentWeek ?? 1, 1), totalWeeks) : 0;
  const thisWeek = totalWeeks ? weeks[weekNumber - 1] : null;
  const weekLocked = isProgramWeekLocked(thisWeek);
  const lockedWeeks = weeks.filter((w) => isProgramWeekLocked(w));

  const completedKeys = new Set(
    (recentSessions ?? [])
      .filter((x) => Boolean(x.completed_at))
      .map((x) => {
        const meta = parseCoachingSessionNotes(x.notes);
        const week = meta.week ?? weekNumber;
        const day = meta.day ?? x.day;
        return day != null ? sessionKeyForCoachingWorkout(week, day) : null;
      })
      .filter(Boolean) as string[],
  );

  const [busy, setBusy] = useState<Record<number, boolean>>({});
  const [done, setDone] = useState<Record<number, boolean>>({});
  const [schedulingWeek, setSchedulingWeek] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeNote, setChangeNote] = useState("");
  const [changeBusy, setChangeBusy] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);

  const scheduleWeek = async () => {
    if (!onScheduleWeek || schedulingWeek) return;
    setSchedulingWeek(true);
    try {
      await onScheduleWeek();
    } finally {
      setSchedulingWeek(false);
    }
  };

  const markDone = async (dayIdx: number, workout: CoachingProgramWorkout) => {
    if (!onCompleteWorkout || busy[dayIdx] || done[dayIdx]) return;
    setBusy((b) => ({ ...b, [dayIdx]: true }));
    try {
      await onCompleteWorkout({
        week: weekNumber,
        day: workout.day ?? dayIdx + 1,
        name: workout.name,
      });
      setDone((d) => ({ ...d, [dayIdx]: true }));
    } finally {
      setBusy((b) => ({ ...b, [dayIdx]: false }));
    }
  };

  const submitChange = async () => {
    const note = changeNote.trim();
    if (!note || changeBusy || !onRequestPlanChanges) return;
    setChangeBusy(true);
    setChangeError(null);
    try {
      await onRequestPlanChanges(note);
      setChangeNote("");
      setChangeOpen(false);
    } catch (e) {
      setChangeError(e instanceof Error && e.message ? e.message : "We couldn't send your request.");
    } finally {
      setChangeBusy(false);
    }
  };

  const nutrition = planDelivery?.nutrition_plan;
  const nutritionMarkdown = planDelivery?.nutrition_markdown?.trim();
  const changePending = Boolean(planDelivery?.change_pending);

  return (
    <View style={s.container}>
      {embedded ? (
        <View style={s.embeddedHeader}>
          <CoachingPageHeader
            eyebrow="Your coaching"
            title="Training plan"
            themeMode={themeMode}
          />
        </View>
      ) : (
        <View style={s.header}>
          {onBack ? (
            <Pressable accessibilityRole="button" onPress={onBack} style={s.iconBtn} hitSlop={10}>
              <Ionicons name="chevron-back" size={24} color={c.textPrimary} />
            </Pressable>
          ) : (
            <View style={s.iconBtn} />
          )}
          <Text style={s.headerTitle} numberOfLines={1}>
            Your plan
          </Text>
          <Pressable accessibilityRole="button" onPress={onRefresh} style={s.iconBtn} hitSlop={10}>
            <Ionicons name="refresh" size={20} color={c.primary} />
          </Pressable>
        </View>
      )}

      <ScrollView
        style={s.scroll}
        contentContainerStyle={[
          s.content,
          embedded ? s.contentEmbedded : null,
          { paddingBottom: tabBarScrollPad },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {thisWeek && !weekLocked ? (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <Text style={s.eyebrow}>
                Week {weekNumber} of {totalWeeks}
              </Text>
              <View style={s.sectionTitleRow}>
                <Text style={[s.sectionTitle, { flex: 1 }]}>
                  {thisWeek.label || program?.name || "This week"}
                </Text>
                {onScheduleWeek ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={schedulingWeek}
                    onPress={() => void scheduleWeek()}
                    style={s.scheduleWeekBtn}
                  >
                    {schedulingWeek ? (
                      <ActivityIndicator color={c.primary} size="small" />
                    ) : (
                      <Text style={s.scheduleWeekText}>Schedule week</Text>
                    )}
                  </Pressable>
                ) : null}
              </View>
            </View>
            <View style={s.dayList}>
              {thisWeek.workouts.map((workout, di) => {
                const dayNumber = workout.day ?? di + 1;
                const sessionKey = sessionKeyForCoachingWorkout(weekNumber, dayNumber);
                const isDone = done[di] || completedKeys.has(sessionKey);
                const isRest = (workout.exercises?.length ?? 0) === 0;
                const canStart = Boolean(onStartWorkout && program && clientId && !isRest);
                return (
                  <View key={di} style={s.dayCard}>
                    <View style={s.dayHead}>
                      <Text style={s.dayName} numberOfLines={1}>
                        {workout.name}
                      </Text>
                      {isRest ? (
                        <Text style={s.restTag}>Rest</Text>
                      ) : isDone ? (
                        <Text style={s.doneTag}>Done ✓</Text>
                      ) : canStart ? (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            onStartWorkout!({
                              workout,
                              weekNumber,
                              program: program!,
                              clientId: clientId!,
                            })
                          }
                          style={s.startBtn}
                        >
                          <Text style={s.startBtnText}>Start</Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy[di] || !onCompleteWorkout}
                          onPress={() => markDone(di, workout)}
                          style={s.startBtn}
                        >
                          {busy[di] ? (
                            <ActivityIndicator color={c.surface} size="small" />
                          ) : (
                            <Text style={s.startBtnText}>Mark done</Text>
                          )}
                        </Pressable>
                      )}
                    </View>
                    {workout.exercises?.length ? (
                      <View style={s.exList}>
                        {workout.exercises.map((ex, ei) => (
                          <View key={ei} style={s.exRow}>
                            <Text style={s.exName}>{ex.name}</Text>
                            {ex.sets || ex.reps ? (
                              <Text style={s.exMeta}>
                                {ex.sets || "?"} × {ex.reps || "?"}
                                {ex.notes ? `  ·  ${ex.notes}` : ""}
                              </Text>
                            ) : ex.notes ? (
                              <Text style={s.exMeta}>{ex.notes}</Text>
                            ) : null}
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {nutritionMarkdown ? (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <Text style={s.eyebrow}>Nutrition</Text>
              <Text style={s.sectionTitle}>Your nutrition plan</Text>
            </View>

            {changePending ? (
              <View style={s.pendingNote}>
                <Ionicons name="time-outline" size={16} color={c.primary} />
                <Text style={s.pendingText}>Update requested</Text>
              </View>
            ) : null}

            {nutrition ? (
              <View style={s.macroGrid}>
                <Macro themeMode={themeMode} label="Calories" value={nutrition.calories ? `${nutrition.calories}` : "—"} />
                <Macro themeMode={themeMode} label="Protein" value={nutrition.protein_g ? `${nutrition.protein_g}g` : "—"} />
                <Macro themeMode={themeMode} label="Carbs" value={nutrition.carbs_g ? `${nutrition.carbs_g}g` : "—"} />
                <Macro themeMode={themeMode} label="Fat" value={nutrition.fat_g ? `${nutrition.fat_g}g` : "—"} />
              </View>
            ) : null}

            <Text numberOfLines={8} style={s.preview}>
              {nutritionMarkdown}
            </Text>

            <View style={s.actionRow}>
              {onDownloadNutrition ? (
                <Pressable accessibilityRole="button" onPress={onDownloadNutrition} style={s.primaryBtn}>
                  <Ionicons name="download-outline" size={17} color={c.surface} />
                  <Text style={s.primaryBtnText}>Download diet plan</Text>
                </Pressable>
              ) : null}
              {onRequestPlanChanges ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setChangeOpen((o) => !o)}
                  style={s.ghostBtn}
                >
                  <Text style={s.ghostBtnText}>{changeOpen ? "Cancel" : "Request changes"}</Text>
                </Pressable>
              ) : null}
            </View>

            {changeOpen ? (
              <View style={s.changeForm}>
                <Text style={s.changeLabel}>What would you like changed?</Text>
                <TextInput
                  multiline
                  value={changeNote}
                  onChangeText={setChangeNote}
                  placeholder="More training days, food preferences, an exercise to avoid…"
                  placeholderTextColor={c.textMuted}
                  style={s.changeInput}
                  textAlignVertical="top"
                />
                {changeError ? <Text style={s.changeError}>{changeError}</Text> : null}
                <Pressable
                  accessibilityRole="button"
                  disabled={!changeNote.trim() || changeBusy}
                  onPress={submitChange}
                  style={[s.primaryBtn, !changeNote.trim() || changeBusy ? s.btnDisabled : null]}
                >
                  {changeBusy ? (
                    <ActivityIndicator color={c.surface} size="small" />
                  ) : (
                    <Text style={s.primaryBtnText}>Send request</Text>
                  )}
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

        ) : null}

        {weekLocked ? (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <Text style={s.eyebrow}>Week {weekNumber}</Text>
              <Text style={s.sectionTitle}>Not generated yet</Text>
            </View>
            <Text style={s.lockedBody}>
              Complete your weekly check-in to unlock Week {weekNumber}. Your coach builds each week
              from how you trained, recovered, and felt — not all at once upfront.
            </Text>
            {lockedWeeks.length > 1 ? (
              <Text style={s.lockedMeta}>
                {lockedWeeks.length} upcoming weeks will unlock after check-ins.
              </Text>
            ) : null}
          </View>
        ) : null}

        {!thisWeek && !nutritionMarkdown ? (
          <View style={s.empty}>
            <Text style={s.emptyText}>{coachName} is preparing your plan.</Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Macro({ themeMode, label, value }: { themeMode: ThemeMode; label: string; value: string }) {
  const s = createStyles(themeMode);
  return (
    <View style={s.macroCell}>
      <Text style={s.macroValue}>{value}</Text>
      <Text style={s.macroLabel}>{label}</Text>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  const shared = createCoachingPageStyles(theme);
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    embeddedHeader: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: 4,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    iconBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
    headerTitle: { flex: 1, textAlign: "center", fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    scroll: { flex: 1 },
    content: { paddingHorizontal: COACHING_PAGE.padH, paddingTop: 16, gap: COACHING_PAGE.gap },
    contentEmbedded: { paddingTop: 0 },
    section: {
      ...shared.card,
      ...shared.cardMuted,
      gap: 14,
    },
    sectionHead: { gap: 3 },
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    eyebrow: shared.eyebrow,
    sectionTitle: { ...shared.cardTitle, fontSize: 20 },
    scheduleWeekBtn: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 7,
      minWidth: 108,
      alignItems: "center",
    },
    scheduleWeekText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    dayList: { gap: 12 },
    dayCard: { borderRadius: 16, backgroundColor: c.surfaceMuted, padding: 14, gap: 8 },
    dayHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    dayName: { flex: 1, fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    restTag: { fontFamily: F.bold, fontSize: 12, color: c.textMuted, textTransform: "uppercase", letterSpacing: 0.5 },
    doneTag: { fontFamily: F.bold, fontSize: 12, color: c.success },
    startBtn: {
      borderRadius: 999,
      backgroundColor: c.primary,
      paddingHorizontal: 16,
      paddingVertical: 8,
      minWidth: 72,
      alignItems: "center",
      justifyContent: "center",
    },
    startBtnText: { fontFamily: F.bold, fontSize: 13, color: mode === "dark" ? "#1a1208" : "#fff" },
    exList: { gap: 6 },
    exRow: { gap: 1 },
    exName: { fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    exMeta: { fontFamily: F.regular, fontSize: 13, color: c.textMuted },
    pendingNote: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 10,
      backgroundColor: mode === "dark" ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    pendingText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    macroGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    macroCell: {
      width: "23%",
      minWidth: 68,
      flexGrow: 1,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      paddingHorizontal: 9,
      paddingVertical: 10,
      gap: 2,
    },
    macroValue: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    macroLabel: { fontFamily: F.bold, fontSize: 10, textTransform: "uppercase", color: c.textMuted },
    preview: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 18,
      color: c.textSecondary,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      padding: 12,
    },
    actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
    primaryBtn: {
      minHeight: 42,
      borderRadius: 12,
      backgroundColor: c.primary,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: "row",
      gap: 7,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryBtnText: { fontFamily: F.bold, fontSize: 13, color: mode === "dark" ? "#1a1208" : "#fff" },
    ghostBtn: {
      minHeight: 40,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 9,
      alignItems: "center",
      justifyContent: "center",
    },
    ghostBtnText: { fontFamily: F.bold, fontSize: 13, color: c.primary },
    btnDisabled: { opacity: 0.45 },
    changeForm: { gap: 8, paddingTop: 2 },
    changeLabel: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
    changeInput: {
      minHeight: 96,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: F.medium,
    },
    changeError: { fontFamily: F.medium, fontSize: 12, color: c.error },
    empty: {
      ...shared.card,
      ...shared.cardMuted,
      alignItems: "center",
    },
    emptyText: { ...shared.cardBody, textAlign: "center" },
    lockedBody: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
      color: c.textSecondary,
    },
    lockedMeta: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
      marginTop: 4,
    },
  });
}
