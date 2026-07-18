import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { getDailyCheckinToday, submitCoachingCheckin } from "../../lib/api";
import { HubScreenHeader } from "./HubScreenHeader";

interface DailyCheckInScreenProps {
  accessToken: string;
  themeMode: ThemeMode;
  onBack: () => void;
  onSubmitted?: () => void;
}

type ChipOption = { id: string; label: string };

const MEAL_OPTS: ChipOption[] = [
  { id: "yes", label: "Yes" },
  { id: "mostly", label: "Mostly" },
  { id: "no", label: "No" },
];

const BORED_OPTS: ChipOption[] = [
  { id: "no", label: "No" },
  { id: "a_bit", label: "A bit" },
  { id: "yes", label: "Yes" },
];

function RatingScale({
  value,
  onPick,
  themeMode,
  lowLabel,
  highLabel,
}: {
  value: number | null;
  onPick: (n: number) => void;
  themeMode: ThemeMode;
  lowLabel: string;
  highLabel: string;
}) {
  const s = createStyles(themeMode);
  return (
    <View style={s.scaleBlock}>
      <View style={s.ratingScale}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            onPress={() => onPick(n)}
            style={[s.ratingBtn, value === n ? s.ratingBtnActive : null]}
          >
            <Text style={[s.ratingText, value === n ? s.ratingTextActive : null]}>{n}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.ratingCaps}>
        <Text style={s.ratingCap}>{lowLabel}</Text>
        <Text style={s.ratingCap}>{highLabel}</Text>
      </View>
    </View>
  );
}

function ChipRow({
  options,
  value,
  onPick,
  themeMode,
}: {
  options: ChipOption[];
  value: string | null;
  onPick: (id: string) => void;
  themeMode: ThemeMode;
}) {
  const s = createStyles(themeMode);
  return (
    <View style={s.chipRow}>
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <Pressable
            key={opt.id}
            onPress={() => onPick(opt.id)}
            style={[s.chip, active ? s.chipActive : null]}
          >
            <Text style={[s.chipText, active ? s.chipTextActive : null]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function DailyCheckInScreen({
  accessToken,
  themeMode,
  onBack,
  onSubmitted,
}: DailyCheckInScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const [soreness, setSoreness] = useState<number | null>(null);
  const [mealPlan, setMealPlan] = useState<string | null>(null);
  const [hunger, setHunger] = useState<number | null>(null);
  const [workoutHardness, setWorkoutHardness] = useState<number | null>(null);
  const [bored, setBored] = useState<string | null>(null);

  const hydrate = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const row = await getDailyCheckinToday(accessToken);
      if (row) {
        setSoreness(row.soreness ?? null);
        setMealPlan(row.nutrition_on_plan ?? null);
        setHunger(row.hunger ?? null);
        setWorkoutHardness(row.workout_hardness ?? null);
        setBored(row.bored ?? null);
      }
    } catch {
      /* first open — empty form is fine */
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const hasAny =
    soreness != null ||
    mealPlan != null ||
    hunger != null ||
    workoutHardness != null ||
    bored != null;

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const body: Parameters<typeof submitCoachingCheckin>[1] = {};
      if (soreness != null) body.soreness = soreness;
      if (mealPlan) body.nutrition_on_plan = mealPlan;
      if (hunger != null) body.hunger = hunger;
      if (workoutHardness != null) body.workout_hardness = workoutHardness;
      if (bored) body.bored = bored;
      await submitCoachingCheckin(accessToken, body);
      setDone(true);
      onSubmitted?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save check-in.");
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    return (
      <View style={[s.root, { backgroundColor: theme.colors.bg }]}>
        <HubScreenHeader themeMode={themeMode} title="Daily check-in" onBack={onBack} />
        <View style={s.centered}>
          <Text style={s.doneTitle}>Got it</Text>
          <Text style={s.doneBody}>Thanks — your coach can see today’s pulse.</Text>
          <Pressable onPress={onBack} style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>Done</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={[s.root, { backgroundColor: theme.colors.bg }]}>
      <HubScreenHeader themeMode={themeMode} title="Daily check-in" onBack={onBack} />
      {loading ? (
        <View style={s.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            s.scroll,
            { paddingBottom: Math.max(insets.bottom, 16) + 88 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={s.lede}>Optional — answer what you want, skip the rest.</Text>

          <View style={s.card}>
            <Text style={s.q}>Soreness</Text>
            <RatingScale
              value={soreness}
              onPick={setSoreness}
              themeMode={themeMode}
              lowLabel="None"
              highLabel="Very sore"
            />
          </View>

          <View style={s.card}>
            <Text style={s.q}>On your meal plan?</Text>
            <ChipRow
              options={MEAL_OPTS}
              value={mealPlan}
              onPick={setMealPlan}
              themeMode={themeMode}
            />
          </View>

          <View style={s.card}>
            <Text style={s.q}>Hungry?</Text>
            <RatingScale
              value={hunger}
              onPick={setHunger}
              themeMode={themeMode}
              lowLabel="Not at all"
              highLabel="Starving"
            />
          </View>

          <View style={s.card}>
            <Text style={s.q}>How hard was your workout?</Text>
            <RatingScale
              value={workoutHardness}
              onPick={setWorkoutHardness}
              themeMode={themeMode}
              lowLabel="Easy"
              highLabel="Brutal"
            />
          </View>

          <View style={s.card}>
            <Text style={s.q}>Getting bored?</Text>
            <ChipRow
              options={BORED_OPTS}
              value={bored}
              onPick={setBored}
              themeMode={themeMode}
            />
          </View>

          {error ? <Text style={s.error}>{error}</Text> : null}
        </ScrollView>
      )}

      {!loading ? (
        <View
          style={[
            s.footer,
            {
              paddingBottom: Math.max(insets.bottom, 12),
              borderTopColor: theme.colors.borderSoft,
              backgroundColor: theme.colors.bg,
            },
          ]}
        >
          <Pressable
            onPress={onBack}
            style={s.secondaryBtn}
            accessibilityRole="button"
            accessibilityLabel="Skip daily check-in"
          >
            <Text style={s.secondaryBtnText}>Skip</Text>
          </Pressable>
          <Pressable
            onPress={() => void submit()}
            disabled={saving || !hasAny}
            style={[s.primaryBtn, !hasAny || saving ? s.primaryBtnDisabled : null]}
          >
            <Text style={s.primaryBtnText}>{saving ? "Saving…" : "Save"}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function createStyles(themeMode: ThemeMode) {
  const c = getTheme(themeMode).colors;
  return StyleSheet.create({
    root: { flex: 1 },
    scroll: { paddingHorizontal: 20, paddingTop: 8, gap: 12 },
    lede: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
      marginBottom: 4,
    },
    card: {
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      padding: 16,
      gap: 12,
    },
    q: {
      fontFamily: F.semiBold,
      fontSize: 16,
      color: c.textPrimary,
    },
    scaleBlock: { gap: 8 },
    ratingScale: { flexDirection: "row", gap: 8 },
    ratingBtn: {
      flex: 1,
      height: 44,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    ratingBtnActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    ratingText: {
      fontFamily: F.semiBold,
      fontSize: 16,
      color: c.textSecondary,
    },
    ratingTextActive: { color: "#fff" },
    ratingCaps: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    ratingCap: {
      fontFamily: F.regular,
      fontSize: 11,
      color: c.textMuted,
    },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
    },
    chipActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    chipText: {
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.textSecondary,
    },
    chipTextActive: { color: "#fff" },
    footer: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 20,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    primaryBtn: {
      flex: 1,
      height: 48,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
    },
    primaryBtnDisabled: { opacity: 0.45 },
    primaryBtnText: {
      fontFamily: F.semiBold,
      fontSize: 16,
      color: "#fff",
    },
    secondaryBtn: {
      height: 48,
      paddingHorizontal: 18,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    secondaryBtnText: {
      fontFamily: F.semiBold,
      fontSize: 16,
      color: c.textSecondary,
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
      gap: 12,
    },
    doneTitle: {
      fontFamily: F.display,
      fontSize: 28,
      color: c.textPrimary,
    },
    doneBody: {
      fontFamily: F.regular,
      fontSize: 15,
      color: c.textSecondary,
      textAlign: "center",
      marginBottom: 8,
    },
    error: {
      fontFamily: F.regular,
      fontSize: 13,
      color: c.error,
    },
  });
}
