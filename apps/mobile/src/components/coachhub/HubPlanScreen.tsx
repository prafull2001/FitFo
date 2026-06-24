import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { formatPlanEta } from "../../lib/coachHub";
import type { CoachingPlanDelivery, CoachingProgram, CoachingProgramWorkout } from "../../types";

interface HubPlanScreenProps {
  themeMode: ThemeMode;
  coachName: string;
  program: CoachingProgram | null;
  currentWeek: number | null;
  planDelivery: CoachingPlanDelivery | null;
  recentSessions?: { id: string; day?: number | null; completed_at: string | null }[];
  onBack: () => void;
  onRefresh: () => void;
  onCompleteWorkout?: (args: { week: number; day: number; name: string }) => Promise<void>;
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
  onBack,
  onRefresh,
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

  const completedDays = new Set(
    (recentSessions ?? []).filter((x) => Boolean(x.completed_at) && x.day != null).map((x) => x.day as number),
  );

  const [busy, setBusy] = useState<Record<number, boolean>>({});
  const [done, setDone] = useState<Record<number, boolean>>({});
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeNote, setChangeNote] = useState("");
  const [changeBusy, setChangeBusy] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);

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
  const eta = formatPlanEta(planDelivery?.deliver_at);

  return (
    <View style={s.container}>
      <View style={s.header}>
        <Pressable accessibilityRole="button" onPress={onBack} style={s.iconBtn} hitSlop={10}>
          <Ionicons name="chevron-back" size={24} color={c.textPrimary} />
        </Pressable>
        <Text style={s.headerTitle} numberOfLines={1}>
          Your Plan
        </Text>
        <Pressable accessibilityRole="button" onPress={onRefresh} style={s.iconBtn} hitSlop={10}>
          <Ionicons name="refresh" size={20} color={c.primary} />
        </Pressable>
      </View>

      <ScrollView
        style={s.scroll}
        contentContainerStyle={[s.content, { paddingBottom: tabBarScrollPad }]}
        showsVerticalScrollIndicator={false}
      >
        {thisWeek ? (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <Text style={s.eyebrow}>
                Week {weekNumber} of {totalWeeks}
              </Text>
              <Text style={s.sectionTitle}>{thisWeek.label || program?.name || "This week"}</Text>
            </View>
            <View style={s.dayList}>
              {thisWeek.workouts.map((workout, di) => {
                const dayNumber = workout.day ?? di + 1;
                const isDone = done[di] || completedDays.has(dayNumber);
                const isRest = (workout.exercises?.length ?? 0) === 0;
                return (
                  <View key={di} style={s.dayCard}>
                    <View style={s.dayHead}>
                      <Text style={s.dayName} numberOfLines={1}>
                        {workout.name}
                      </Text>
                      {isRest ? (
                        <Text style={s.restTag}>Rest</Text>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy[di] || isDone || !onCompleteWorkout}
                          onPress={() => markDone(di, workout)}
                          style={[s.doneBtn, isDone ? s.doneBtnDone : null]}
                        >
                          {busy[di] ? (
                            <ActivityIndicator color={c.surface} size="small" />
                          ) : (
                            <Text style={[s.doneBtnText, isDone ? s.doneBtnTextDone : null]}>
                              {isDone ? "Done ✓" : "Mark done"}
                            </Text>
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
                <Text style={s.pendingText}>
                  Update requested{eta ? ` · expected by ${eta}` : ""}
                </Text>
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

        {!thisWeek && !nutritionMarkdown ? (
          <View style={s.empty}>
            <Text style={s.emptyText}>
              {coachName} is still preparing your plan. Check back soon — it'll appear here.
            </Text>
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
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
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
    headerTitle: { flex: 1, textAlign: "center", fontFamily: F.display, fontSize: 18, color: c.textPrimary },
    scroll: { flex: 1 },
    content: { paddingHorizontal: 18, paddingTop: 16, gap: 18 },
    section: {
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 18,
      gap: 14,
    },
    sectionHead: { gap: 3 },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.primary,
    },
    sectionTitle: { fontFamily: F.display, fontSize: 20, color: c.textPrimary },
    dayList: { gap: 12 },
    dayCard: { borderRadius: 16, backgroundColor: c.surfaceMuted, padding: 14, gap: 8 },
    dayHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    dayName: { flex: 1, fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    restTag: { fontFamily: F.bold, fontSize: 12, color: c.textMuted, textTransform: "uppercase", letterSpacing: 0.5 },
    doneBtn: {
      borderRadius: 999,
      backgroundColor: c.primary,
      paddingHorizontal: 14,
      paddingVertical: 7,
      minWidth: 92,
      alignItems: "center",
      justifyContent: "center",
    },
    doneBtnDone: { backgroundColor: c.surfaceStrong },
    doneBtnText: { fontFamily: F.bold, fontSize: 13, color: mode === "dark" ? "#1a1208" : "#fff" },
    doneBtnTextDone: { color: c.success },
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
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 22,
      alignItems: "center",
    },
    emptyText: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: c.textSecondary, textAlign: "center" },
  });
}
