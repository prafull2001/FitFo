import { useCallback, useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  StyleSheet,
  View,
  type ListRenderItem,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "./LocalizedText";
import { F } from "../lib/fonts";
import type { OnboardingGoal } from "../types";

export type GoalOption = {
  id: string;
  label: string;
  hint: string;
  keywords: string[];
  icon: keyof typeof Ionicons.glyphMap;
  value: OnboardingGoal;
};

/** Rich catalog for search — each option maps to a stored onboarding goal. */
export const GOAL_OPTIONS: GoalOption[] = [
  {
    id: "build_strength",
    label: "Build strength",
    hint: "Heavier lifts over time",
    keywords: ["strength", "strong", "power", "pr", "1rm"],
    icon: "barbell-outline",
    value: "get_stronger",
  },
  {
    id: "powerlifting",
    label: "Powerlifting",
    hint: "Squat, bench, deadlift focus",
    keywords: ["powerlifting", "squat", "bench", "deadlift", "meet"],
    icon: "fitness-outline",
    value: "get_stronger",
  },
  {
    id: "gain_muscle",
    label: "Gain muscle",
    hint: "Size and hypertrophy",
    keywords: ["muscle", "hypertrophy", "size", "mass", "bulk"],
    icon: "body-outline",
    value: "build_muscle",
  },
  {
    id: "bodybuilding",
    label: "Bodybuilding",
    hint: "Physique and muscle detail",
    keywords: ["bodybuilding", "physique", "aesthetic", "posing"],
    icon: "man-outline",
    value: "build_muscle",
  },
  {
    id: "lose_fat",
    label: "Lose body fat",
    hint: "Get leaner while training",
    keywords: ["fat", "cut", "lean", "shred", "diet"],
    icon: "flame-outline",
    value: "lose_fat",
  },
  {
    id: "recomp",
    label: "Body recomposition",
    hint: "Build muscle and lose fat",
    keywords: ["recomp", "recomposition", "both", "tone"],
    icon: "swap-horizontal-outline",
    value: "lose_fat",
  },
  {
    id: "tone",
    label: "Tone up",
    hint: "Look tighter and more defined",
    keywords: ["tone", "toned", "define", "shape"],
    icon: "sparkles-outline",
    value: "lose_fat",
  },
  {
    id: "cardio",
    label: "Improve cardio",
    hint: "Engine and conditioning",
    keywords: ["cardio", "conditioning", "endurance", "heart"],
    icon: "walk-outline",
    value: "improve_cardio",
  },
  {
    id: "running",
    label: "Running / race training",
    hint: "5K to marathon prep",
    keywords: ["run", "running", "marathon", "5k", "10k", "race"],
    icon: "trail-sign-outline",
    value: "improve_cardio",
  },
  {
    id: "endurance",
    label: "Endurance sports",
    hint: "Long efforts, stamina",
    keywords: ["endurance", "triathlon", "cycling", "swim"],
    icon: "bicycle-outline",
    value: "improve_cardio",
  },
  {
    id: "hybrid",
    label: "Hybrid athlete",
    hint: "Strength plus conditioning",
    keywords: ["hybrid", "hyrox", "crossfit", "mixed"],
    icon: "trophy-outline",
    value: "athletic_performance",
  },
  {
    id: "sports",
    label: "Sports performance",
    hint: "Move better for your sport",
    keywords: ["sport", "athletic", "agility", "speed", "athlete"],
    icon: "football-outline",
    value: "athletic_performance",
  },
  {
    id: "functional",
    label: "Functional fitness",
    hint: "Real-world strength and control",
    keywords: ["functional", "everyday", "practical"],
    icon: "construct-outline",
    value: "athletic_performance",
  },
  {
    id: "calisthenics",
    label: "Calisthenics",
    hint: "Bodyweight skill and strength",
    keywords: ["calisthenics", "bodyweight", "pullups", "handstand"],
    icon: "accessibility-outline",
    value: "get_stronger",
  },
  {
    id: "mobility",
    label: "Mobility & flexibility",
    hint: "Move freer, feel better",
    keywords: ["mobility", "flexibility", "stretch", "yoga"],
    icon: "leaf-outline",
    value: "stay_active",
  },
  {
    id: "consistency",
    label: "Stay consistent",
    hint: "Build a habit that sticks",
    keywords: ["consistent", "habit", "routine", "discipline"],
    icon: "checkmark-circle-outline",
    value: "stay_active",
  },
  {
    id: "general_health",
    label: "General health",
    hint: "Feel better day to day",
    keywords: ["health", "wellness", "longevity", "feel"],
    icon: "heart-outline",
    value: "stay_active",
  },
  {
    id: "stress",
    label: "Stress relief",
    hint: "Train to clear your head",
    keywords: ["stress", "mental", "mood", "anxiety"],
    icon: "sunny-outline",
    value: "stay_active",
  },
  {
    id: "strength_size",
    label: "Strength and size",
    hint: "Get stronger and bigger",
    keywords: ["strength", "size", "both", "powerbuilding"],
    icon: "trending-up-outline",
    value: "build_muscle",
  },
  {
    id: "home",
    label: "Train at home",
    hint: "Progress with limited gear",
    keywords: ["home", "garage", "minimal", "dumbbell"],
    icon: "home-outline",
    value: "stay_active",
  },
  {
    id: "beginner_start",
    label: "Just getting started",
    hint: "Learn the basics the right way",
    keywords: ["beginner", "start", "new", "first"],
    icon: "rocket-outline",
    value: "stay_active",
  },
  {
    id: "cut",
    label: "Contest / photo prep",
    hint: "Peak look for a date",
    keywords: ["cut", "prep", "show", "photo", "vacation"],
    icon: "camera-outline",
    value: "lose_fat",
  },
];

interface OnboardingGoalsPickerProps {
  accent: string;
  border: string;
  isDark?: boolean;
  onAccent: string;
  onToggleOption: (optionId: string) => void;
  selectedOptionIds: string[];
  surface: string;
  textMuted: string;
  textPrimary: string;
  textSecondary: string;
  style?: StyleProp<ViewStyle>;
}

/** Seed option ids from stored canonical goals (first matching option each). */
export function goalOptionIdsFromGoals(goals: OnboardingGoal[]): string[] {
  const ids: string[] = [];
  const seen = new Set<OnboardingGoal>();
  for (const goal of goals) {
    if (seen.has(goal)) {
      continue;
    }
    const option = GOAL_OPTIONS.find((item) => item.value === goal);
    if (option) {
      ids.push(option.id);
      seen.add(goal);
    }
  }
  return ids;
}

export function goalsFromOptionIds(optionIds: string[]): OnboardingGoal[] {
  const goals: OnboardingGoal[] = [];
  const seen = new Set<OnboardingGoal>();
  for (const id of optionIds) {
    const option = GOAL_OPTIONS.find((item) => item.id === id);
    if (!option || seen.has(option.value)) {
      continue;
    }
    goals.push(option.value);
    seen.add(option.value);
  }
  return goals;
}

function matchesQuery(option: GoalOption, query: string): boolean {
  if (!query) {
    return true;
  }
  const haystack = [option.label, option.hint, ...option.keywords]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => haystack.includes(token));
}

export function OnboardingGoalsPicker({
  accent,
  border,
  isDark = true,
  onAccent,
  onToggleOption,
  selectedOptionIds,
  surface,
  textMuted,
  textPrimary,
  textSecondary,
  style,
}: OnboardingGoalsPickerProps) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () => GOAL_OPTIONS.filter((option) => matchesQuery(option, query.trim())),
    [query],
  );

  const renderItem = useCallback<ListRenderItem<GoalOption>>(
    ({ item: option, index }) => {
      const active = selectedOptionIds.includes(option.id);
      return (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: active }}
          onPress={() => onToggleOption(option.id)}
          style={({ pressed }) => [
            styles.row,
            index > 0 && {
              borderTopColor: isDark ? "rgba(255,255,255,0.08)" : border,
              borderTopWidth: StyleSheet.hairlineWidth,
            },
            active && {
              backgroundColor: isDark
                ? "rgba(255,111,34,0.10)"
                : "rgba(71,88,240,0.08)",
            },
            pressed && styles.pressed,
          ]}
        >
          <View
            style={[
              styles.iconWrap,
              {
                backgroundColor: active
                  ? accent
                  : isDark
                    ? "rgba(255,255,255,0.06)"
                    : "rgba(22,40,103,0.06)",
              },
            ]}
          >
            <Ionicons
              color={active ? onAccent : accent}
              name={option.icon}
              size={18}
            />
          </View>
          <View style={styles.copy}>
            <Text
              style={[
                styles.label,
                { color: textPrimary },
                active && { color: accent },
              ]}
            >
              {option.label}
            </Text>
            <Text style={[styles.hint, { color: textMuted }]}>
              {option.hint}
            </Text>
          </View>
          <View
            style={[
              styles.check,
              {
                borderColor: active ? accent : textMuted,
                backgroundColor: active ? accent : "transparent",
              },
            ]}
          >
            {active ? (
              <Ionicons color={onAccent} name="checkmark" size={14} />
            ) : null}
          </View>
        </Pressable>
      );
    },
    [
      accent,
      border,
      isDark,
      onAccent,
      onToggleOption,
      selectedOptionIds,
      textMuted,
      textPrimary,
    ],
  );

  return (
    <View style={[styles.root, style]}>
      <View
        style={[
          styles.searchShell,
          {
            backgroundColor: isDark ? "#1A1A1A" : surface,
            borderColor: isDark ? "rgba(255,255,255,0.10)" : border,
          },
        ]}
      >
        <Ionicons color={textMuted} name="search-outline" size={18} />
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          onChangeText={setQuery}
          placeholder="Search goals: strength, running, hybrid..."
          placeholderTextColor={textMuted}
          style={[styles.searchInput, { color: textPrimary }]}
          translatePlaceholder={false}
          value={query}
        />
      </View>

      <View
        style={[
          styles.list,
          {
            backgroundColor: isDark ? "#111111" : surface,
            borderColor: isDark ? "rgba(255,255,255,0.09)" : border,
          },
        ]}
      >
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={[styles.emptyTitle, { color: textPrimary }]}>
                No matches
              </Text>
              <Text style={[styles.emptyBody, { color: textSecondary }]}>
                Try another word, or clear search to see everything.
              </Text>
            </View>
          }
          ListFooterComponent={
            selectedOptionIds.length > 0 ? (
              <Text style={[styles.selectedCount, { color: textMuted }]}>
                {selectedOptionIds.length} selected
              </Text>
            ) : null
          }
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          style={styles.listScroll}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    gap: 12,
    minHeight: 0,
    width: "100%",
  },
  searchShell: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    zIndex: 2,
  },
  searchInput: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 15,
    letterSpacing: 0,
    paddingVertical: 12,
  },
  list: {
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
    width: "100%",
  },
  listScroll: {
    flex: 1,
  },
  row: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  iconWrap: {
    alignItems: "center",
    borderRadius: 10,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  copy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  label: {
    fontFamily: F.bold,
    fontSize: 15,
    lineHeight: 20,
  },
  hint: {
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 16,
  },
  check: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1.5,
    height: 22,
    justifyContent: "center",
    width: 22,
  },
  empty: {
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 28,
  },
  emptyTitle: {
    fontFamily: F.bold,
    fontSize: 15,
  },
  emptyBody: {
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  selectedCount: {
    fontFamily: F.medium,
    fontSize: 12,
    paddingBottom: 12,
    paddingHorizontal: 14,
    paddingTop: 10,
    textAlign: "right",
  },
  pressed: {
    opacity: 0.88,
  },
});
