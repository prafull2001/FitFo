import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode } from "react";
import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";

import {
  BRAND_ORANGE,
  FeedbackCard,
  getBrandAccent,
} from "../components/WorkoutCard";
import { ScheduledCallCard } from "../components/coachhub/ScheduledCallCard";
import {
  getCreatorDisplayLabel,
  getRoutineBadgeLabelForDisplay,
  getRoutineMetaLabelForDisplay,
  getRoutineMetaRightForDisplay,
  countExercisesInPlan,
  isDefaultCustomDraftTitle,
  isManualWorkoutInProgress,
} from "../lib/fitfo";
import { getWorkoutImage } from "../lib/workoutImages";
import { useScreenTopInset, useScreenBottomInset } from "../lib/appInsets";
import {
  MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  getMuscleGroupsForPlan,
} from "../lib/muscleGroups";
import {
  getScheduleLabelForSaved,
} from "../lib/stats";
import {
  WorkoutHistoryList,
  type WorkoutHistoryMeasureRect,
} from "../components/WorkoutHistoryList";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CompletedWorkoutRecord,
  MuscleGroup,
  SavedRoutinePreview,
} from "../types";

export type SavedLibraryMeasureRect = WorkoutHistoryMeasureRect;

interface SavedLibraryScreenProps {
  completedWorkouts: CompletedWorkoutRecord[];
  deletingCompletedWorkoutId?: string | null;
  historyError: string | null;
  historyIsLoading: boolean;
  importedWorkouts: SavedRoutinePreview[];
  onAddWorkout: () => void;
  onBack: () => void;
  onDeleteCompletedSession?: (
    workout: CompletedWorkoutRecord,
  ) => Promise<void>;
  onOpenCompletedWorkout: (workout: CompletedWorkoutRecord) => void;
  onOpenSavedWorkout: (routine: SavedRoutinePreview) => void;
  onRemoveWorkout: (savedWorkoutId: string) => void;
  onRetryHistory: () => void;
  /**
   * Signed-in athlete's token. When present the library also shows the 1:1
   * calls their coach has booked, so training and coaching sit on one screen.
   */
  accessToken?: string | null;
  coachId?: string | null;
  coachName?: string | null;
  onRetrySaved: () => void;
  onSavePastSession?: (workout: CompletedWorkoutRecord) => Promise<void>;
  onScheduleAgain?: (workout: CompletedWorkoutRecord) => void;
  onScheduleWorkout: (routine: SavedRoutinePreview) => void;
  onStartFromCompleted?: (workout: CompletedWorkoutRecord) => void;
  onStartSession: (routine?: SavedRoutinePreview) => void;
  /** When set, the matching saved row is measured for hub tour coachmarks. */
  onStarterDemoCardMeasured?: (rect: SavedLibraryMeasureRect | null) => void;
  savedError: string | null;
  savedIsLoading: boolean;
  savedPastSessionIds?: ReadonlySet<string>;
  savingCompletedWorkoutId?: string | null;
  schedulingWorkoutId?: string | null;
  scheduledWorkouts: SavedRoutinePreview[];
  /** Normalized against saved row titles for demo highlight measurement. */
  starterDemoTitle?: string | null;
  themeMode?: ThemeMode;
}

type MuscleGroupFilter = "all" | MuscleGroup;

function MeasuredTarget({
  children,
  onMeasured,
}: {
  children: ReactNode;
  onMeasured?: (rect: SavedLibraryMeasureRect | null) => void;
}) {
  const ref = useRef<View | null>(null);
  const report = () => {
    if (!onMeasured) {
      return;
    }
    ref.current?.measureInWindow?.((x, y, width, height) => {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height)
      ) {
        onMeasured(null);
        return;
      }
      onMeasured({ x, y, width, height });
    });
  };
  return (
    <View
      collapsable={false}
      ref={(node) => {
        ref.current = node;
      }}
      onLayout={report}
    >
      {children}
    </View>
  );
}

function formatMuscleGroupLabel(group: MuscleGroupFilter): string {
  if (group === "all") {
    return "All";
  }
  return MUSCLE_GROUP_LABELS[group];
}

function getSourcePlatform(
  sourceUrl: string | null | undefined,
): "tiktok" | "instagram" | "other" | null {
  if (!sourceUrl) {
    return null;
  }
  try {
    const host = new URL(sourceUrl).host.toLowerCase();
    if (host.includes("tiktok.com")) {
      return "tiktok";
    }
    if (host.includes("instagram.com")) {
      return "instagram";
    }
    return "other";
  } catch {
    return null;
  }
}

function getSourceIconName(
  platform: ReturnType<typeof getSourcePlatform>,
): keyof typeof Ionicons.glyphMap {
  if (platform === "tiktok") {
    return "logo-tiktok";
  }
  if (platform === "instagram") {
    return "logo-instagram";
  }
  return "link-outline";
}

function getSourceShortLabel(
  platform: ReturnType<typeof getSourcePlatform>,
): string {
  if (platform === "tiktok") {
    return "TikTok";
  }
  if (platform === "instagram") {
    return "Instagram";
  }
  return "Source";
}

interface StatTileProps {
  caption: string;
  iconColor: string;
  iconName: keyof typeof Ionicons.glyphMap;
  label: string;
  theme: ReturnType<typeof getTheme>;
  value: string;
  variant?: "light" | "dark";
}

function StatTile({
  caption,
  iconColor,
  iconName,
  label,
  theme,
  value,
  variant = "light",
}: StatTileProps) {
  const styles = createStyles(theme);
  const isDark = variant === "dark";
  return (
    <View style={[styles.statTile, isDark ? styles.statTileDark : null]}>
      <View
        style={[
          styles.statTileIcon,
          {
            backgroundColor: isDark
              ? "rgba(255, 111, 34, 0.18)"
              : "rgba(71, 88, 240, 0.12)",
          },
        ]}
      >
        <Ionicons color={iconColor} name={iconName} size={14} />
      </View>
      <Text
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        numberOfLines={1}
        style={[styles.statTileValue, isDark ? styles.statTileValueDark : null]}
      >
        {value}
      </Text>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        style={[styles.statTileLabel, isDark ? styles.statTileLabelDark : null]}
      >
        {label}
      </Text>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        style={[
          styles.statTileCaption,
          isDark ? styles.statTileCaptionDark : null,
        ]}
      >
        {caption}
      </Text>
    </View>
  );
}

function ActiveDraftWorkoutCard({
  onOpen,
  onRemove,
  routine,
  theme,
}: {
  onOpen: () => void;
  onRemove?: () => void;
  routine: SavedRoutinePreview;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const isDark = theme.mode === "dark";
  const exerciseCount = countExercisesInPlan(routine.workoutPlan);
  const displayTitle = isDefaultCustomDraftTitle(routine.title)
    ? "Untitled workout"
    : routine.title;
  const metaLabel =
    exerciseCount === 0
      ? "Pick up where you left off"
      : `${exerciseCount} exercise${exerciseCount === 1 ? "" : "s"} added`;

  return (
    <Pressable
      accessibilityLabel={`Resume editing ${displayTitle}`}
      accessibilityRole="button"
      onPress={onOpen}
      style={({ pressed }) => [
        styles.draftCard,
        {
          backgroundColor: isDark
            ? "rgba(255, 111, 34, 0.10)"
            : "rgba(255, 111, 34, 0.08)",
          borderColor: isDark
            ? "rgba(255, 111, 34, 0.34)"
            : "rgba(255, 111, 34, 0.28)",
        },
        pressed ? styles.cardPressed : null,
      ]}
    >
      <View
        style={[
          styles.draftAccentBar,
          { backgroundColor: accent },
        ]}
      />

      <View style={styles.draftBody}>
        <View style={styles.draftTopRow}>
          <View style={styles.draftStatusRow}>
            <View style={[styles.draftPulseDot, { backgroundColor: accent }]} />
            <Text style={[styles.draftStatusText, { color: accent }]}>Editing</Text>
          </View>
          {onRemove ? (
            <Pressable
              accessibilityLabel="Discard draft"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onRemove}
              style={({ pressed }) => [
                styles.draftDiscardBtn,
                pressed ? styles.actionPressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textMuted} name="trash-outline" size={16} />
            </Pressable>
          ) : null}
        </View>

        <Text numberOfLines={2} style={styles.draftTitle}>
          {displayTitle}
        </Text>
        <Text style={styles.draftMeta}>{metaLabel}</Text>

        <View style={[styles.draftCta, { backgroundColor: accent }]}>
          <Ionicons color={isDark ? "#1A0A02" : "#FFFFFF"} name="create-outline" size={16} />
          <Text style={[styles.draftCtaText, { color: isDark ? "#1A0A02" : "#FFFFFF" }]}>
            Resume editing
          </Text>
          <Ionicons color={isDark ? "#1A0A02" : "#FFFFFF"} name="arrow-forward" size={14} />
        </View>
      </View>
    </Pressable>
  );
}

function LibraryWorkoutCard({
  isDraft,
  onEdit,
  onMore,
  onOpen,
  onRemove,
  onStart,
  onStartButtonMeasured,
  routine,
  scheduleLabel,
  theme,
}: {
  isDraft?: boolean;
  onEdit: () => void;
  onMore?: () => void;
  onOpen: () => void;
  onRemove?: () => void;
  onStart: () => void;
  onStartButtonMeasured?: (rect: SavedLibraryMeasureRect | null) => void;
  routine: SavedRoutinePreview;
  scheduleLabel: string | null;
  theme: ReturnType<typeof getTheme>;
}) {
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const creatorHandle = getCreatorDisplayLabel(routine.sourceUrl, routine.title);
  const sourceUrl = routine.sourceUrl || null;
  const platform = getSourcePlatform(sourceUrl);
  const sourceShortLabel = getSourceShortLabel(platform);
  const badgeLabel = getRoutineBadgeLabelForDisplay(routine.badgeLabel, {
    isDraft,
  });
  const displayMetaLeft = getRoutineMetaLabelForDisplay(routine.metaLeft);
  const displayMetaRight = getRoutineMetaRightForDisplay(routine.metaRight);
  const lastEditedLabel = isDraft ? "Last edited" : null;
  const exercises = routine.workoutPlan?.blocks?.flatMap(
    (b) => b.exercises.map((e) => e.name),
  );
  const localThumb = getWorkoutImage(routine.title, exercises);

  return (
    <View style={styles.card}>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={
          isDraft ? `Continue editing: ${routine.title}` : `Open workout: ${routine.title}`
        }
        style={({ pressed }) => [
          styles.cardTopPressable,
          pressed ? styles.cardPressed : null,
        ]}
      >
        <View style={styles.cardTopRow}>
          {routine.thumbnailUrl ? (
            <View style={styles.cardThumb}>
              <Image
                source={{ uri: routine.thumbnailUrl }}
                style={styles.cardThumbImage}
                resizeMode="cover"
              />
            </View>
          ) : localThumb ? (
            <View style={styles.cardThumb}>
              <Image
                source={localThumb}
                style={styles.cardThumbImage}
                resizeMode="cover"
              />
            </View>
          ) : null}

          <View style={styles.cardContent}>
            {badgeLabel ? (
              <View style={styles.cardHeader}>
                <View style={styles.cardBadge}>
                  <Text style={[styles.cardBadgeText, { color: accent }]}>
                    {badgeLabel}
                  </Text>
                </View>
              </View>
            ) : null}

            <Text numberOfLines={2} style={styles.cardTitle}>
              {routine.title}
            </Text>

            {creatorHandle || sourceUrl ? (
              <View style={styles.cardChipsRow}>
                {creatorHandle ? (
                  <View style={styles.creatorChip}>
                    <Text style={styles.creatorChipText}>{creatorHandle}</Text>
                  </View>
                ) : null}
                {sourceUrl ? (
                  <Pressable
                    onPress={() => void Linking.openURL(sourceUrl)}
                    style={({ pressed }) => [
                      styles.sourceChip,
                      pressed ? styles.sourceChipPressed : null,
                    ]}
                  >
                    <Ionicons
                      color={theme.colors.textPrimary}
                      name={getSourceIconName(platform)}
                      size={12}
                    />
                    <Text style={styles.sourceChipText}>{sourceShortLabel}</Text>
                    <Ionicons
                      color={theme.colors.textMuted}
                      name="open-outline"
                      size={11}
                    />
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {displayMetaLeft || displayMetaRight ? (
              <View style={styles.cardMetaRow}>
                {displayMetaLeft ? (
                  <Text style={styles.cardMetaText}>{displayMetaLeft}</Text>
                ) : null}
                {displayMetaLeft && displayMetaRight ? (
                  <View style={styles.metaDot} />
                ) : null}
                {displayMetaRight ? (
                  <Text style={styles.cardMetaText}>{displayMetaRight}</Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </Pressable>

      <View
        style={[
          styles.cardBottomRow,
          scheduleLabel ? styles.cardBottomRowScheduled : null,
        ]}
      >
        {scheduleLabel ? (
          // Already scheduled — keep the two-line stack so the date is legible.
          // Unscheduled cards intentionally render no left-side chip so the
          // action row sits flush left, matching the v1 saved-workouts spec.
          <View style={styles.cardScheduleBlock}>
            <Ionicons
              color={accent}
              name="calendar-outline"
              size={14}
              style={styles.cardScheduleIcon}
            />
            <View style={styles.cardScheduleTextBlock}>
              <Text style={styles.cardScheduleLabel} numberOfLines={1}>
                Scheduled
              </Text>
              <Text style={styles.cardScheduleSubLabel} numberOfLines={1}>
                {scheduleLabel}
              </Text>
            </View>
          </View>
        ) : null}

        <View
          style={[
            styles.cardActionRow,
            isDraft ? styles.cardActionRowDraft : null,
            scheduleLabel ? styles.cardActionRowScheduled : null,
          ]}
        >
          {isDraft ? (
            <Pressable
              onPress={onOpen}
              style={({ pressed }) => [
                styles.continueEditingButton,
                { borderColor: accent },
                pressed ? styles.actionPressed : null,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Continue editing workout"
            >
              <Text style={[styles.continueEditingText, { color: accent }]}>
                Continue Editing
              </Text>
            </Pressable>
          ) : (
            <MeasuredTarget onMeasured={onStartButtonMeasured}>
              <Pressable
                onPress={onStart}
                style={({ pressed }) => [
                  styles.startButton,
                  { backgroundColor: accent },
                  pressed ? styles.actionPressed : null,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Start session"
              >
                <Text style={styles.startButtonText}>Start Session</Text>
                <Ionicons color="#FFFFFF" name="play" size={12} />
              </Pressable>
            </MeasuredTarget>
          )}
          <View style={styles.cardIconActions}>
            {onMore ? (
              <Pressable
                onPress={onMore}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.smallIconButton,
                  pressed ? styles.actionPressed : null,
                ]}
                accessibilityRole="button"
                accessibilityLabel={scheduleLabel ? "Reschedule" : "Schedule"}
              >
                <Ionicons
                  color={theme.colors.textPrimary}
                  name="calendar-outline"
                  size={16}
                />
              </Pressable>
            ) : null}
            {!isDraft ? (
              <Pressable
                onPress={onEdit}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.smallIconButton,
                  pressed ? styles.actionPressed : null,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Edit"
              >
                <Ionicons
                  color={theme.colors.textPrimary}
                  name="pencil-outline"
                  size={16}
                />
              </Pressable>
            ) : null}
            {onRemove ? (
              <Pressable
                onPress={onRemove}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.smallIconButton,
                  pressed ? styles.actionPressed : null,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Remove"
              >
                <Ionicons
                  color={theme.colors.textPrimary}
                  name="close"
                  size={16}
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}

export function SavedLibraryScreen({
  accessToken = null,
  coachId = null,
  coachName = null,
  completedWorkouts,
  deletingCompletedWorkoutId = null,
  historyError,
  historyIsLoading,
  importedWorkouts,
  onAddWorkout,
  onBack,
  onDeleteCompletedSession,
  onOpenCompletedWorkout,
  onOpenSavedWorkout,
  onRemoveWorkout,
  onRetryHistory,
  onRetrySaved,
  onSavePastSession,
  onScheduleAgain,
  onScheduleWorkout,
  onStartFromCompleted,
  onStartSession,
  onStarterDemoCardMeasured,
  savedError,
  savedIsLoading,
  savedPastSessionIds,
  savingCompletedWorkoutId = null,
  schedulingWorkoutId = null,
  scheduledWorkouts,
  starterDemoTitle,
  themeMode = "light",
}: SavedLibraryScreenProps) {
  const screenTopInset = useScreenTopInset(12);
  const screenBottomInset = useScreenBottomInset(24);
  const scrollBottomPad = screenBottomInset;
  const topSectionPaddingTop = screenTopInset;
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const starterKey = starterDemoTitle?.trim().toLowerCase() ?? "";

  const [selectedMuscleFilter, setSelectedMuscleFilter] =
    useState<MuscleGroupFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);

  const muscleGroupsByRoutineId = useMemo(() => {
    const map = new Map<string, MuscleGroup[]>();
    for (const routine of importedWorkouts) {
      map.set(routine.id, getMuscleGroupsForPlan(routine.workoutPlan));
    }
    return map;
  }, [importedWorkouts]);

  const sortedWorkouts = useMemo(() => {
    return [...importedWorkouts].sort((left, right) => {
      const leftInProgress = isManualWorkoutInProgress(left);
      const rightInProgress = isManualWorkoutInProgress(right);
      if (leftInProgress && !rightInProgress) {
        return -1;
      }
      if (!leftInProgress && rightInProgress) {
        return 1;
      }
      return 0;
    });
  }, [importedWorkouts]);

  const availableMuscleGroups = useMemo(() => {
    const set = new Set<MuscleGroup>();
    for (const groups of muscleGroupsByRoutineId.values()) {
      for (const group of groups) {
        set.add(group);
      }
    }
    return MUSCLE_GROUPS.filter((group) => set.has(group));
  }, [muscleGroupsByRoutineId]);

  useEffect(() => {
    if (
      selectedMuscleFilter !== "all" &&
      !availableMuscleGroups.includes(selectedMuscleFilter)
    ) {
      setSelectedMuscleFilter("all");
    }
  }, [availableMuscleGroups, selectedMuscleFilter]);

  const filteredWorkouts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return sortedWorkouts.filter((routine) => {
      if (selectedMuscleFilter !== "all") {
        const groups = muscleGroupsByRoutineId.get(routine.id) || [];
        if (!groups.includes(selectedMuscleFilter)) {
          return false;
        }
      }
      if (query) {
        const haystack = [
          routine.title,
          routine.description,
          getCreatorDisplayLabel(routine.sourceUrl, routine.title) || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }
      return true;
    });
  }, [
    sortedWorkouts,
    muscleGroupsByRoutineId,
    searchQuery,
    selectedMuscleFilter,
  ]);

  const draftWorkouts = useMemo(
    () => filteredWorkouts.filter((routine) => isManualWorkoutInProgress(routine)),
    [filteredWorkouts],
  );
  const savedWorkoutsOnly = useMemo(
    () => filteredWorkouts.filter((routine) => !isManualWorkoutInProgress(routine)),
    [filteredWorkouts],
  );
  const nonDraftSavedCount = useMemo(
    () => importedWorkouts.filter((routine) => !isManualWorkoutInProgress(routine)).length,
    [importedWorkouts],
  );

  const filterChips = useMemo(
    () => ["all", ...availableMuscleGroups] as MuscleGroupFilter[],
    [availableMuscleGroups],
  );

  const showFilterControl = availableMuscleGroups.length > 0;
  const isLibraryFullyEmpty =
    !savedIsLoading &&
    !historyIsLoading &&
    !savedError &&
    !historyError &&
    importedWorkouts.length === 0 &&
    completedWorkouts.length === 0;
  const isLibraryLoading =
    (savedIsLoading && importedWorkouts.length === 0) ||
    (historyIsLoading && completedWorkouts.length === 0);

  return (
    <View style={styles.container}>
      <View style={[styles.topSection, { paddingTop: topSectionPaddingTop }]}>
        <View style={styles.headerNav}>
          <Pressable
            onPress={onBack}
            style={({ pressed }) => [
              styles.backButton,
              pressed ? styles.actionPressed : null,
            ]}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons
              color={theme.colors.textPrimary}
              name="chevron-back"
              size={22}
            />
          </Pressable>
          <Pressable
            onPress={onAddWorkout}
            style={({ pressed }) => [
              styles.iconRoundButton,
              pressed ? styles.actionPressed : null,
            ]}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Add workout"
          >
            <Ionicons color={accent} name="add" size={22} />
          </Pressable>
        </View>

        <View style={styles.titleBlock}>
          <Text style={styles.title}>Library</Text>
        </View>

        {!isLibraryFullyEmpty ? (
        <View style={styles.searchFilterBlock}>
          <View style={styles.searchBar}>
            <Ionicons
              color={theme.colors.textMuted}
              name="search"
              size={18}
              style={styles.searchIcon}
            />
            <View style={styles.searchInputWrap}>
              {!searchQuery ? (
                <Text pointerEvents="none" style={styles.searchPlaceholder}>
                  Search library...
                </Text>
              ) : null}
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder=""
                placeholderTextColor="transparent"
                style={styles.searchInput}
                returnKeyType="search"
                autoCorrect={false}
                textAlignVertical="center"
              />
            </View>
            {showFilterControl ? (
            <Pressable
              onPress={() => setShowFilters((current) => !current)}
              hitSlop={6}
              style={({ pressed }) => [
                styles.searchFilterButton,
                pressed ? styles.actionPressed : null,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Toggle filters"
            >
              <MaterialCommunityIcons
                color={
                  showFilters || selectedMuscleFilter !== "all"
                    ? accent
                    : theme.colors.textMuted
                }
                name="tune-variant"
                size={18}
              />
            </Pressable>
            ) : null}
          </View>

          {showFilters && showFilterControl && filterChips.length > 1 ? (
            <View style={styles.filterBento}>
              <View style={styles.filterStripContent}>
                {filterChips.map((filterValue) => {
                  const isSelected = selectedMuscleFilter === filterValue;
                  const label = formatMuscleGroupLabel(filterValue);
                  return (
                    <Pressable
                      key={filterValue}
                      onPress={() => setSelectedMuscleFilter(filterValue)}
                      style={[
                        styles.filterChip,
                        isSelected
                          ? { backgroundColor: accent, borderColor: accent }
                          : null,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.filterChipText,
                          isSelected ? styles.filterChipTextSelected : null,
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </View>
        ) : null}
      </View>

      <View style={styles.workoutListRoundCap}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          style={styles.workoutListScroll}
          contentContainerStyle={[
            styles.workoutListContent,
            { paddingBottom: scrollBottomPad },
          ]}
        >
        {/*
          Coaching calls sit above the training library: they are the only
          items here with a fixed time, and a pending one is waiting on the
          athlete. This stays outside the loading/empty/list branches because a
          new client has no workouts yet, and they are exactly who gets booked
          an intake call. The card renders nothing when there are no open
          calls, so it never leaves an empty heading behind.
        */}
        {accessToken ? (
          <ScheduledCallCard
            accessToken={accessToken}
            coachId={coachId}
            coachName={coachName}
            themeMode={themeMode}
          />
        ) : null}

        {isLibraryLoading ? (
          <FeedbackCard
            body="Loading your library."
            isLoading
            theme={theme}
            title="Loading"
          />
        ) : isLibraryFullyEmpty ? (
          <View style={styles.libraryEmpty}>
            <View style={styles.libraryEmptyIcon}>
              <Ionicons color={accent} name="folder-open-outline" size={28} />
            </View>
            <Text style={styles.libraryEmptyTitle}>Nothing here yet</Text>
            <Pressable
              onPress={onAddWorkout}
              style={({ pressed }) => [
                styles.emptyCta,
                { backgroundColor: accent },
                pressed ? styles.actionPressed : null,
              ]}
            >
              <Ionicons color="#FFFFFF" name="add" size={16} />
              <Text style={styles.emptyCtaText}>Add a workout</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {(savedError || historyError) && (
              <FeedbackCard
                actionLabel="Try Again"
                body={savedError || historyError || "Try again."}
                icon="alert-circle-outline"
                onAction={() => {
                  if (savedError) onRetrySaved();
                  if (historyError) onRetryHistory();
                }}
                theme={theme}
                title="Couldn't load library"
              />
            )}

            {!savedIsLoading && !savedError ? (
              <>
                {draftWorkouts.length > 0 ? (
                  <View style={styles.sectionContainerPlain}>
                    <Text style={styles.sectionLabel}>Active draft</Text>
                    <View style={styles.sectionList}>
                      {draftWorkouts.map((routine) => (
                        <View key={routine.id} style={{ width: "100%" }}>
                          <ActiveDraftWorkoutCard
                            onOpen={() => onOpenSavedWorkout(routine)}
                            onRemove={
                              routine.savedWorkoutId
                                ? () =>
                                    onRemoveWorkout(
                                      routine.savedWorkoutId || routine.id,
                                    )
                                : undefined
                            }
                            routine={routine}
                            theme={theme}
                          />
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}

                {nonDraftSavedCount > 0 ||
                (importedWorkouts.length === 0 && draftWorkouts.length === 0) ? (
                  <View style={styles.sectionContainerPlain}>
                    <Text style={styles.sectionLabel}>Saved workouts</Text>
                    {importedWorkouts.length === 0 && draftWorkouts.length === 0 ? (
                      <Text style={styles.sectionEmptyHint}>
                        No saved workouts yet.
                      </Text>
                    ) : savedWorkoutsOnly.length === 0 ? (
                      <Text style={styles.sectionEmptyHint}>
                        No saved workouts match your search.
                      </Text>
                    ) : (
                      <View style={styles.sectionList}>
                        {savedWorkoutsOnly.map((routine) => {
                    const key =
                      routine.savedWorkoutId || routine.workoutId || routine.id;
                    const scheduleLabel = key
                      ? getScheduleLabelForSaved(routine, scheduledWorkouts)
                      : null;
                    const isStarterRow =
                      starterKey.length > 0 &&
                      routine.title.trim().toLowerCase() === starterKey;
                    return (
                      <View key={routine.id} style={{ width: "100%" }}>
                        <LibraryWorkoutCard
                          onEdit={() => onOpenSavedWorkout(routine)}
                          onMore={() => onScheduleWorkout(routine)}
                          onOpen={() => onOpenSavedWorkout(routine)}
                          onRemove={
                            routine.savedWorkoutId
                              ? () =>
                                  onRemoveWorkout(
                                    routine.savedWorkoutId || routine.id,
                                  )
                              : undefined
                          }
                          onStart={() => onStartSession(routine)}
                          onStartButtonMeasured={
                            isStarterRow ? onStarterDemoCardMeasured : undefined
                          }
                          routine={routine}
                          scheduleLabel={scheduleLabel}
                          theme={theme}
                        />
                      </View>
                    );
                  })}
                      </View>
                    )}
                  </View>
                ) : null}
              </>
            ) : null}

            {!historyIsLoading && !historyError ? (
              <View style={styles.sectionContainerPlain}>
                <Text style={styles.sectionLabel}>Past sessions</Text>
                {completedWorkouts.length === 0 ? (
                  <Text style={styles.sectionEmptyHint}>
                    No sessions logged yet.
                  </Text>
                ) : (
                  <WorkoutHistoryList
                    deletingCompletedWorkoutId={deletingCompletedWorkoutId}
                    onDeleteCompletedSession={onDeleteCompletedSession}
                    onOpenWorkout={onOpenCompletedWorkout}
                    onSavePastSession={onSavePastSession}
                    onScheduleAgain={onScheduleAgain}
                    onStartFromCompleted={onStartFromCompleted}
                    savedPastSessionIds={savedPastSessionIds}
                    savedWorkouts={importedWorkouts}
                    savingCompletedWorkoutId={savingCompletedWorkoutId}
                    schedulingWorkoutId={schedulingWorkoutId}
                    searchQuery={searchQuery}
                    themeMode={themeMode}
                    workouts={completedWorkouts}
                  />
                )}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    topSection: {
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 4,
      gap: 16,
    },
    workoutListRoundCap: {
      flex: 1,
      overflow: "hidden",
    },
    workoutListScroll: {
      flex: 1,
    },
    workoutListContent: {
      flexGrow: 1,
      gap: 28,
      paddingHorizontal: 20,
      paddingTop: 24,
    },
    headerNav: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    backButton: {
      width: 40,
      height: 40,
      alignItems: "flex-start",
      justifyContent: "center",
    },
    iconRoundButton: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.08)",
    },
    actionPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },

    titleBlock: {
      paddingHorizontal: 2,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 28,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },

    statsRow: {
      flexDirection: "row",
      gap: 8,
    },
    statTile: {
      flex: 1,
      minHeight: 110,
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      paddingVertical: 11,
      paddingHorizontal: 10,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    statTileDark: {
      backgroundColor: theme.mode === "dark" ? "#161616" : "#101010",
      borderWidth: 0,
    },
    statTileIcon: {
      width: 24,
      height: 24,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 6,
    },
    statTileValue: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      lineHeight: 27,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.65,
      marginBottom: 3,
    },
    statTileValueDark: {
      color: "#FFFFFF",
    },
    statTileLabel: {
      color: theme.colors.textPrimary,
      fontSize: 11,
      lineHeight: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statTileLabelDark: {
      color: "#FFFFFF",
    },
    statTileCaption: {
      color: theme.colors.textMuted,
      fontSize: 10,
      lineHeight: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: 2,
    },
    statTileCaptionDark: {
      color: "rgba(255, 255, 255, 0.55)",
    },

    searchFilterBlock: {
      gap: 10,
    },
    searchBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 12,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : theme.colors.surfaceMuted,
      minHeight: 42,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    searchIcon: {
      marginRight: 2,
    },
    searchInputWrap: {
      flex: 1,
      justifyContent: "center",
      minHeight: 22,
      position: "relative",
    },
    searchPlaceholder: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "500",
      left: 0,
      lineHeight: 20,
      position: "absolute",
      right: 0,
    },
    searchInput: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "500",
      lineHeight: 20,
      minHeight: 22,
      paddingVertical: 0,
    },
    searchFilterButton: {
      width: 28,
      height: 28,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
    },

    filterBento: {
      borderRadius: 999,
      backgroundColor: theme.colors.surface,
      padding: 4,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    filterStripContent: {
      alignItems: "center",
      flexDirection: "row",
      width: "100%",
    },
    filterChip: {
      alignItems: "center",
      backgroundColor: "transparent",
      borderRadius: 999,
      borderWidth: 0,
      flex: 1,
      justifyContent: "center",
      minHeight: 40,
      minWidth: 0,
      paddingHorizontal: 8,
      paddingVertical: 10,
    },
    filterChipText: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 14,
      fontWeight: "700",
      textAlign: "center",
    },
    filterChipTextSelected: {
      color: "#FFFFFF",
      fontWeight: "800",
    },

    card: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 12,
      gap: 10,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor: theme.colors.borderSoft,
      overflow: "hidden",
      ...theme.shadows.softCard,
    },
    draftCard: {
      borderRadius: 18,
      borderWidth: 1,
      flexDirection: "row",
      overflow: "hidden",
    },
    draftAccentBar: {
      width: 4,
      alignSelf: "stretch",
    },
    draftBody: {
      flex: 1,
      gap: 10,
      minWidth: 0,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    draftTopRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    draftStatusRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 7,
    },
    draftPulseDot: {
      borderRadius: 999,
      height: 7,
      width: 7,
    },
    draftStatusText: {
      fontFamily: "Satoshi-Bold",
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    draftDiscardBtn: {
      alignItems: "center",
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    draftTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 20,
      fontWeight: "800",
      letterSpacing: -0.5,
      lineHeight: 24,
    },
    draftMeta: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 13,
      fontWeight: "500",
      lineHeight: 18,
    },
    draftCta: {
      alignItems: "center",
      alignSelf: "stretch",
      borderRadius: 10,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      marginTop: 2,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    draftCtaText: {
      flex: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 14,
      fontWeight: "800",
    },
    cardTopPressable: {
      alignSelf: "stretch",
    },
    cardPressed: {
      opacity: 0.92,
    },
    cardTopRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    cardThumb: {
      width: 72,
      height: 72,
      borderRadius: 14,
      overflow: "hidden",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    cardThumbImage: {
      width: "100%",
      height: "100%",
    },
    cardContent: {
      flex: 1,
      gap: 4,
      minWidth: 0,
    },
    cardHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    cardBadge: {
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.12)",
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    cardBadgeDraft: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    cardBadgeText: {
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    cardMoreButton: {
      width: 26,
      height: 26,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
    },
    cardMoreButtonPressed: {
      opacity: 0.7,
    },
    cardTitle: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      lineHeight: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    cardChipsRow: {
      flexDirection: "row",
      gap: 6,
      flexWrap: "wrap",
    },
    creatorChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    creatorChipText: {
      color: theme.colors.textPrimary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    sourceChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    sourceChipPressed: {
      opacity: 0.85,
    },
    sourceChipText: {
      color: theme.colors.textPrimary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    cardMetaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    cardMetaText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    metaDot: {
      width: 3,
      height: 3,
      borderRadius: 999,
      backgroundColor: theme.colors.textMuted,
    },

    cardBottomRow: {
      alignSelf: "stretch",
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
      justifyContent: "flex-start",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      paddingTop: 10,
      width: "100%",
    },
    cardBottomRowScheduled: {
      alignItems: "stretch",
      flexDirection: "column",
      gap: 12,
    },
    cardScheduleBlock: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "stretch",
      gap: 8,
      minWidth: 0,
    },
    cardScheduleIcon: {
      marginTop: 1,
    },
    cardScheduleTextBlock: {
      flex: 1,
      minWidth: 0,
    },
    cardScheduleLabel: {
      color: theme.colors.textPrimary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    cardScheduleSubLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      marginTop: 1,
    },
    cardActionRow: {
      alignItems: "center",
      alignSelf: "stretch",
      flexDirection: "row",
      gap: 12,
      minWidth: 0,
    },
    cardActionRowDraft: {
      alignSelf: "stretch",
      justifyContent: "space-between",
    },
    cardActionRowScheduled: {
      alignSelf: "stretch",
      gap: 12,
    },
    cardIconActions: {
      alignItems: "center",
      flexDirection: "row",
      flexShrink: 0,
      gap: 8,
    },
    startButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 9,
      flexShrink: 1,
      minWidth: 0,
    },
    startButtonText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    continueEditingButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderWidth: 1,
      flexShrink: 1,
      minWidth: 0,
    },
    continueEditingText: {
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    smallIconButton: {
      width: 34,
      height: 34,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },

    emptyStateCard: {
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      padding: 24,
      alignItems: "center",
      gap: 10,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    emptyStateIcon: {
      width: 44,
      height: 44,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    emptyStateTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
    emptyStateBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    emptyCta: {
      marginTop: 8,
      borderRadius: 999,
      paddingVertical: 10,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    emptyCtaText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    sectionContainerPlain: {
      gap: 12,
      padding: 0,
    },
    sectionList: {
      gap: 10,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    sectionEmptyHint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    libraryEmpty: {
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingTop: 48,
      paddingBottom: 24,
    },
    libraryEmptyIcon: {
      width: 56,
      height: 56,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.08)",
      marginBottom: 4,
    },
    libraryEmptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textAlign: "center",
    },
  });

// Re-export for parity with the hub screen.
export { BRAND_ORANGE };
