import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  createProgram,
  generateProgram,
  getCohort,
  getProgramLibrary,
  type CohortClient,
  type CoachSession,
  type ProgramSummary,
} from "../../lib/coachApi";

type Theme = ReturnType<typeof getTheme>;
type Mode = "library" | "generate";

const EXPERIENCE = ["beginner", "intermediate", "advanced"];
const DAYS = [3, 4, 5, 6];
const WEEKS = [4, 6, 8, 12];

interface CoachProgramsScreenProps {
  session: CoachSession;
  themeMode?: ThemeMode;
}

/**
 * Programs — the coach's template library plus AI program generation
 * (`/programs/generate`) with save-as-template or assign-to-client
 * (`/programs`), mirroring the web ProgramsPanel.
 */
export function CoachProgramsScreen({ session, themeMode = "dark" }: CoachProgramsScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();

  const [mode, setMode] = useState<Mode>("generate");
  const [library, setLibrary] = useState<ProgramSummary[]>([]);
  const [clients, setClients] = useState<CohortClient[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);

  // Generate brief
  const [goal, setGoal] = useState("");
  const [experience, setExperience] = useState("intermediate");
  const [days, setDays] = useState(4);
  const [weeks, setWeeks] = useState(6);
  const [split, setSplit] = useState("");

  const [generating, setGenerating] = useState(false);
  const [draft, setDraft] = useState<ProgramSummary | null>(null);
  const [assignTo, setAssignTo] = useState<CohortClient | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const loadLibrary = useCallback(async () => {
    setLoadingLibrary(true);
    try {
      const [lib, cohort] = await Promise.all([
        getProgramLibrary(session.token),
        getCohort(session.token),
      ]);
      setLibrary(lib);
      setClients(cohort.clients ?? []);
    } catch {
      // non-fatal — the generate tab still works without the library
    } finally {
      setLoadingLibrary(false);
    }
  }, [session.token]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  const generate = async () => {
    if (!goal.trim()) return;
    setGenerating(true);
    setError(null);
    setDraft(null);
    setSavedNote(null);
    try {
      const result = await generateProgram(session.token, {
        goal: goal.trim(),
        experience_level: experience,
        days_per_week: days,
        weeks,
        split: split.trim() || undefined,
      });
      setDraft(result);
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t generate a program.");
    } finally {
      setGenerating(false);
    }
  };

  const persist = async (target: "template" | "client") => {
    if (!draft) return;
    if (target === "client" && !assignTo) {
      setError("Pick a client to assign to.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createProgram(session.token, {
        name: draft.name || goal.trim() || "Program",
        weeks: draft.weeks ?? [],
        is_template: target === "template",
        client_id: target === "client" ? assignTo?.id : undefined,
        status: "active",
      });
      setSavedNote(
        target === "template"
          ? "Saved to your library."
          : `Assigned to ${assignTo?.preferred_name || assignTo?.name || "client"}.`,
      );
      setDraft(null);
      setGoal("");
      setAssignTo(null);
      void loadLibrary();
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn’t save the program.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={[styles.header, { paddingTop: 8 }]}>
        <Text style={styles.title}>Programs</Text>
      </View>

      <View style={styles.segment}>
        {(["generate", "library"] as Mode[]).map((m) => (
          <Pressable
            key={m}
            onPress={() => setMode(m)}
            style={[styles.segmentItem, mode === m ? styles.segmentItemActive : null]}
          >
            <Text style={[styles.segmentText, mode === m ? styles.segmentTextActive : null]}>
              {m === "generate" ? "Generate" : `Library (${library.length})`}
            </Text>
          </Pressable>
        ))}
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: tabBarScrollPad }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {mode === "generate" ? (
          <>
            <View style={styles.card}>
              <Text style={styles.fieldLabel}>Goal</Text>
              <TextInput
                keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                onChangeText={setGoal}
                placeholder="e.g. Hypertrophy for an intermediate lifter"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.input}
                value={goal}
              />

              <Text style={styles.fieldLabel}>Experience</Text>
              <ChipRow options={EXPERIENCE} value={experience} onChange={setExperience} theme={theme} labelize />

              <Text style={styles.fieldLabel}>Days / week</Text>
              <ChipRow options={DAYS} value={days} onChange={setDays} theme={theme} suffix="d" />

              <Text style={styles.fieldLabel}>Length</Text>
              <ChipRow options={WEEKS} value={weeks} onChange={setWeeks} theme={theme} suffix="wk" />

              <Text style={styles.fieldLabel}>Split (optional)</Text>
              <TextInput
                keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                onChangeText={setSplit}
                placeholder="e.g. Push / Pull / Legs"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.input}
                value={split}
              />

              <Pressable
                disabled={generating || !goal.trim()}
                onPress={generate}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  generating || !goal.trim() ? styles.btnDisabled : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                {generating ? (
                  <ActivityIndicator color={theme.colors.background} size="small" />
                ) : (
                  <Text style={styles.primaryBtnText}>Generate program</Text>
                )}
              </Pressable>
            </View>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
            {savedNote ? <Text style={styles.savedText}>{savedNote}</Text> : null}

            {draft ? (
              <View style={styles.card}>
                <Text style={styles.draftTitle}>{draft.name || "Generated program"}</Text>
                <Text style={styles.draftSub}>
                  {(draft.weeks?.length ?? 0)} weeks · {days} days/week
                </Text>

                <Text style={[styles.fieldLabel, { marginTop: 6 }]}>Assign to client (optional)</Text>
                <View style={styles.clientWrap}>
                  {clients.length === 0 ? (
                    <Text style={styles.draftSub}>No clients on your roster yet.</Text>
                  ) : (
                    clients.map((c) => {
                      const active = assignTo?.id === c.id;
                      return (
                        <Pressable
                          key={c.id}
                          onPress={() => setAssignTo(active ? null : c)}
                          style={[styles.clientChip, active ? styles.clientChipActive : null]}
                        >
                          <Text style={[styles.clientChipText, active ? styles.clientChipTextActive : null]}>
                            {c.preferred_name || c.name || "Client"}
                          </Text>
                        </Pressable>
                      );
                    })
                  )}
                </View>

                <View style={styles.actionRow}>
                  <Pressable
                    disabled={saving}
                    onPress={() => void persist("template")}
                    style={({ pressed }) => [styles.secondaryBtn, pressed ? styles.pressed : null]}
                  >
                    <Text style={styles.secondaryBtnText}>Save template</Text>
                  </Pressable>
                  <Pressable
                    disabled={saving || !assignTo}
                    onPress={() => void persist("client")}
                    style={({ pressed }) => [
                      styles.primaryBtnSmall,
                      !assignTo ? styles.btnDisabled : null,
                      pressed ? styles.pressed : null,
                    ]}
                  >
                    {saving ? (
                      <ActivityIndicator color={theme.colors.background} size="small" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Assign</Text>
                    )}
                  </Pressable>
                </View>
              </View>
            ) : null}
          </>
        ) : loadingLibrary ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : library.length === 0 ? (
          <View style={styles.centered}>
            <Text style={styles.draftSub}>No saved templates yet.</Text>
          </View>
        ) : (
          library.map((p) => (
            <View key={p.id} style={styles.libRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.libName}>{p.name || "Untitled program"}</Text>
                <Text style={styles.draftSub}>{p.weeks?.length ?? 0} weeks</Text>
              </View>
            </View>
          ))
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ChipRow<T extends string | number>({
  options,
  value,
  onChange,
  theme,
  suffix,
  labelize,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  theme: Theme;
  suffix?: string;
  labelize?: boolean;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.chipRow}>
      {options.map((opt) => {
        const active = value === opt;
        const label = labelize && typeof opt === "string" ? opt[0].toUpperCase() + opt.slice(1) : `${opt}${suffix ?? ""}`;
        return (
          <Pressable
            key={String(opt)}
            onPress={() => onChange(opt)}
            style={[styles.chip, active ? styles.chipActive : null]}
          >
            <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: { gap: 4, paddingHorizontal: 22, paddingTop: 12 },
    title: { color: colors.textPrimary, fontFamily: F.display, fontSize: 30, letterSpacing: -0.6 },
    segment: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 6,
      flexDirection: "row",
      gap: 4,
      marginHorizontal: 16,
      marginTop: 16,
      padding: 4,
    },
    segmentItem: { alignItems: "center", borderRadius: 4, flex: 1, paddingVertical: 8 },
    segmentItemActive: { backgroundColor: colors.surface },
    segmentText: { color: colors.textMuted, fontFamily: F.bold, fontSize: 14 },
    segmentTextActive: { color: colors.textPrimary },
    scroll: { gap: 12, paddingHorizontal: 16, paddingTop: 16 },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      gap: 8,
      padding: 16,
    },
    fieldLabel: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 12, letterSpacing: 0.3, marginTop: 4 },
    input: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 4,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 46,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 4,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    chipActive: { backgroundColor: colors.primary },
    chipText: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 13 },
    chipTextActive: { color: colors.background },
    primaryBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 4,
      justifyContent: "center",
      marginTop: 12,
      minHeight: 50,
    },
    primaryBtnSmall: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 4,
      flex: 1,
      justifyContent: "center",
      minHeight: 46,
    },
    primaryBtnText: { color: colors.background, fontFamily: F.black, fontSize: 15 },
    secondaryBtn: {
      alignItems: "center",
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      flex: 1,
      justifyContent: "center",
      minHeight: 46,
    },
    secondaryBtnText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    btnDisabled: { opacity: 0.45 },
    pressed: { opacity: 0.88 },
    draftTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 16 },
    draftSub: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 13 },
    clientWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    clientChip: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 4,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    clientChipActive: { backgroundColor: colors.primary },
    clientChipText: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 13 },
    clientChipTextActive: { color: colors.background },
    actionRow: { flexDirection: "row", gap: 8, marginTop: 10 },
    libRow: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      flexDirection: "row",
      padding: 14,
    },
    libName: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 15 },
    centered: { alignItems: "center", paddingTop: 56 },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 14 },
    savedText: { color: colors.success, fontFamily: F.bold, fontSize: 14 },
  });
}
