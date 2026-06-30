import {
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { getBrandAccent } from "../components/WorkoutCard";
import { CreatorAvatar } from "../components/CreatorAvatar";
import { ProfileSection } from "../components/profile/ProfileSection";
import {
  coachSpecialtyLabel,
  coachWorkoutsMeta,
  createCreatorWorkoutPreview,
  type CreatorWorkoutCatalog,
  type CreatorWorkoutCatalogEntry,
} from "../lib/creatorWorkouts";
import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { useFollowedCreators } from "../hooks/useFollowedCreators";
import { creatorMatchesFollow } from "../lib/followedCreatorsStorage";
import {
  DEFAULT_AVAILABLE_EQUIPMENT,
  normalizeEquipmentList,
  workoutPlanMatchesEquipment,
} from "../lib/equipment";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SavedRoutinePreview } from "../types";
import {
  COACH_DISCOVER_SORT_OPTIONS,
  sortDiscoverCoaches,
  type CoachDiscoverSort,
} from "../lib/coachDiscoverUtils";
import { CoachDiscoverCard, CoachDiscoverCards } from "../components/coaching/CoachDiscoverCard";
import { FitfoLoadingAnimation } from "../components/FitfoLoadingAnimation";
import { CoachingPageHeader } from "../components/coaching/CoachingPageHeader";
import { COACHING_PAGE } from "../components/coaching/coachingTabStyles";

interface CreatorWorkoutsScreenProps {
  /** Omit when this is the root experience of the Coaching tab. */
  onBack?: () => void;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  onStartSession: (routine: SavedRoutinePreview) => void;
  /** Renders the screen as the primary Coaching-tab destination. */
  variant?: "discover" | "coaching";
  /** Keeps a path for clients who are already working with a coach. */
  onOpenConnection?: () => void;
  /** When true, hide the join-code CTA and show a shortcut into the member hub. */
  isCommunityMember?: boolean;
  /** Primary community label for the member shortcut card. */
  memberCommunityName?: string | null;
  onOpenCommunity?: () => void;
  themeMode?: ThemeMode;
  userId?: string | null;
  userAvatarUrl?: string | null;
  userDisplayName?: string | null;
  availableEquipment?: string[] | null;
}

type DiscoverFilter = "all" | "programs" | "coaches" | "following";

interface ShelfItem {
  key: string;
  creator: CreatorWorkoutCatalog;
  workout: CreatorWorkoutCatalogEntry;
  routine: SavedRoutinePreview;
}

const FILTER_TABS: { id: DiscoverFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "programs", label: "Programs" },
  { id: "coaches", label: "Coaches" },
  { id: "following", label: "Following" },
];

function matchesCreatorSearch(
  creator: CreatorWorkoutCatalog,
  query: string,
): boolean {
  if (!query) {
    return true;
  }
  const haystack = [
    creator.name,
    creator.communityName ?? "",
    creator.specialty,
    creator.handle,
    creator.tagline ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function matchesShelfSearch(item: ShelfItem, query: string): boolean {
  if (!query) {
    return true;
  }
  const haystack = [
    item.creator.name,
    item.workout.title,
    item.workout.description,
    item.creator.specialty,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function DiscoverSearchBar({
  accent,
  onChangeText,
  styles,
  theme,
  value,
}: {
  accent: string;
  onChangeText: (text: string) => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  value: string;
}) {
  return (
    <View style={styles.searchBar}>
      <Ionicons color={theme.colors.textMuted} name="search" size={18} />
      <View style={styles.searchInputWrap}>
        {!value ? (
          <Text pointerEvents="none" style={styles.searchPlaceholder}>
            Search coaches...
          </Text>
        ) : null}
        <TextInput
          accessibilityLabel="Search coaches"
          autoCorrect={false}
          onChangeText={onChangeText}
          placeholder=""
          placeholderTextColor="transparent"
          returnKeyType="search"
          selectionColor={accent}
          style={styles.searchInput}
          textAlignVertical="center"
          value={value}
        />
      </View>
      {value.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={8}
          onPress={() => onChangeText("")}
          style={({ pressed }) => [pressed ? styles.pressed : null]}
        >
          <Ionicons color={theme.colors.textMuted} name="close-circle" size={18} />
        </Pressable>
      ) : null}
    </View>
  );
}

function FilterTabs({
  accent,
  active,
  tabs,
  onChange,
  styles,
  theme,
}: {
  accent: string;
  active: DiscoverFilter;
  tabs: readonly { id: DiscoverFilter; label: string }[];
  onChange: (filter: DiscoverFilter) => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  return (
    <View style={styles.filterTabs}>
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(tab.id)}
            style={({ pressed }) => [
              styles.filterTab,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text
              style={[
                styles.filterTabText,
                selected ? { color: theme.colors.textPrimary } : null,
              ]}
            >
              {tab.label}
            </Text>
            {selected ? (
              <View style={[styles.filterTabIndicator, { backgroundColor: accent }]} />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function ProgramsEmptyCard({
  loading,
  styles,
  accent,
}: {
  loading: boolean;
  styles: ReturnType<typeof createStyles>;
  accent: string;
}) {
  return (
    <View style={styles.programsEmptyCard}>
      {loading ? <ActivityIndicator color={accent} size="small" /> : null}
      <Text style={styles.programsEmptyTitle}>Programs coming soon</Text>
      <Text style={styles.programsEmptyBody}>
        Follow coaches below. Programs land here as they go live.
      </Text>
    </View>
  );
}

function FeaturedProgramCard({
  accent,
  item,
  onOpenWorkout,
  styles,
}: {
  accent: string;
  item: ShelfItem;
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Featured: ${item.workout.title} by ${item.creator.name}`}
      onPress={() => onOpenWorkout(item.routine)}
      style={({ pressed }) => [
        styles.featured,
        pressed ? styles.pressedCard : null,
      ]}
    >
      <CreatorAvatar
        creator={item.creator}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
      />
      <LinearGradient
        colors={["rgba(0,0,0,0.05)", "rgba(0,0,0,0.2)", "rgba(0,0,0,0.85)"]}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.featuredBadge}>
        <View style={[styles.featuredDot, { backgroundColor: accent }]} />
        <Text style={styles.featuredBadgeText}>FEATURED</Text>
      </View>
      <View style={styles.featuredBottom}>
        <Text style={styles.featuredMeta}>
          {item.creator.name}
          {"  ·  "}
          {item.creator.specialty}
        </Text>
        <View style={styles.featuredTitleRow}>
          <Text numberOfLines={2} style={styles.featuredTitle}>
            {item.workout.title}
          </Text>
          <View style={[styles.featuredPlay, { backgroundColor: accent }]}>
            <Ionicons color="#FFFFFF" name="play" size={20} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

function ProgramHorizontalShelf({
  items,
  onOpenWorkout,
  styles,
}: {
  items: ShelfItem[];
  onOpenWorkout: (routine: SavedRoutinePreview) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.shelfRow}
    >
      {items.map((item) => (
        <Pressable
          key={item.key}
          accessibilityRole="button"
          accessibilityLabel={`${item.workout.title} by ${item.creator.name}`}
          onPress={() => onOpenWorkout(item.routine)}
          style={({ pressed }) => [
            styles.shelfCard,
            pressed ? styles.pressedCard : null,
          ]}
        >
          <View style={styles.shelfCover}>
            <CreatorAvatar
              creator={item.creator}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
            />
            <LinearGradient
              colors={["rgba(0,0,0,0)", "rgba(0,0,0,0.55)"]}
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.shelfCoverBadge}>
              <Text style={styles.shelfCoverBadgeText}>
                {item.routine.metaLeft}
              </Text>
            </View>
          </View>
          <Text numberOfLines={1} style={styles.shelfCardTitle}>
            {item.workout.title}
          </Text>
          <Text numberOfLines={1} style={styles.shelfCardMeta}>
            {item.creator.name}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function CoachListRows({
  creators,
  emptyBody,
  emptyTitle,
  loading,
  onOpenCreator,
  showSubtitle = true,
  styles,
  theme,
  themeMode = "dark",
}: {
  creators: CreatorWorkoutCatalog[];
  emptyBody: string;
  emptyTitle: string;
  loading: boolean;
  onOpenCreator: (creator: CreatorWorkoutCatalog) => void;
  showSubtitle?: boolean;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  themeMode?: ThemeMode;
}) {
  const accent = getBrandAccent(theme);

  if (loading && creators.length === 0) {
    return (
      <View style={styles.coachLoading}>
        <FitfoLoadingAnimation
          caption="Loading Coaches"
          label="Loading coaches"
          showBackground={false}
          size={96}
          themeMode={themeMode}
        />
      </View>
    );
  }

  if (creators.length === 0) {
    return (
      <View style={styles.coachEmpty}>
        <View style={styles.coachEmptyIcon}>
          <Ionicons color={accent} name="people-outline" size={22} />
        </View>
        <Text style={styles.coachEmptyTitle}>{emptyTitle}</Text>
        <Text style={styles.coachEmptyBody}>{emptyBody}</Text>
      </View>
    );
  }

  return (
    <View style={styles.coachList}>
      {creators.map((creator, index) => {
        const coachAccent = creator.accent ?? accent;

        return (
          <Pressable
            key={creator.id}
            accessibilityRole="button"
            accessibilityLabel={`Open ${creator.name}'s page`}
            onPress={() => onOpenCreator(creator)}
            style={({ pressed }) => [
              styles.coachRow,
              index > 0 ? styles.coachRowDivider : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <View style={[styles.coachAvatarRing, { borderColor: `${coachAccent}55` }]}>
              <CreatorAvatar
                creator={creator}
                style={styles.coachAvatar}
                allowBundledFallback={false}
              />
            </View>
            <View style={styles.coachTextBlock}>
              <Text numberOfLines={1} style={styles.coachName}>
                {creator.name}
              </Text>
              {showSubtitle ? (
                <Text numberOfLines={1} style={styles.coachMeta}>
                  {creator.tagline?.trim()
                    ? creator.tagline
                    : `${coachSpecialtyLabel(creator.specialty)}  ·  ${coachWorkoutsMeta(creator.workouts.length)}`}
                </Text>
              ) : null}
            </View>
            <Ionicons
              color={theme.colors.textMuted}
              name="chevron-forward"
              size={18}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

function CoachSortChips({
  accent,
  active,
  onChange,
  styles,
}: {
  accent: string;
  active: CoachDiscoverSort;
  onChange: (sort: CoachDiscoverSort) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.sortChipRow}
    >
      {COACH_DISCOVER_SORT_OPTIONS.map((option) => {
        const selected = option.id === active;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.id)}
            style={({ pressed }) => [
              styles.sortChip,
              selected ? { backgroundColor: accent, borderColor: accent } : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text
              style={[
                styles.sortChipText,
                selected ? styles.sortChipTextSelected : null,
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function CreatorWorkoutsScreen({
  onBack,
  onOpenCreator,
  onOpenWorkout,
  themeMode = "dark",
  userId = null,
  availableEquipment = null,
  variant = "discover",
  onOpenConnection,
  isCommunityMember = false,
  memberCommunityName = null,
  onOpenCommunity,
}: CreatorWorkoutsScreenProps) {
  const theme = getTheme(themeMode);
  const accent = getBrandAccent(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const { height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const styles = createStyles(theme, accent);
  const isCoachingTab = variant === "coaching";
  const [activeFilter, setActiveFilter] = useState<DiscoverFilter>(
    isCoachingTab ? "coaches" : "all",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [coachSort, setCoachSort] = useState<CoachDiscoverSort>("recommended");
  const normalizedSearch = searchQuery.trim().toLowerCase();

  useEffect(() => {
    setActiveFilter(isCoachingTab ? "coaches" : "all");
    setSearchQuery("");
    setCoachSort("recommended");
  }, [isCoachingTab]);

  const equipmentFilter = useMemo(
    () =>
      normalizeEquipmentList(availableEquipment).length > 0
        ? normalizeEquipmentList(availableEquipment)
        : [...DEFAULT_AVAILABLE_EQUIPMENT],
    [availableEquipment],
  );

  const { catalog, loading, refetch } = useCoachingCoaches();
  const { followedRefs } = useFollowedCreators(userId);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  const followedCreators = useMemo(
    () =>
      catalog
        .filter((creator) => creatorMatchesFollow(creator, followedRefs))
        .filter((creator) =>
          isCoachingTab ? true : matchesCreatorSearch(creator, normalizedSearch),
        ),
    [catalog, followedRefs, isCoachingTab, normalizedSearch],
  );

  const discoverCreators = useMemo(
    () =>
      catalog
        .filter((creator) => !creatorMatchesFollow(creator, followedRefs))
        .filter((creator) => matchesCreatorSearch(creator, normalizedSearch)),
    [catalog, followedRefs, normalizedSearch],
  );

  const sortedDiscoverCreators = useMemo(
    () => sortDiscoverCoaches(discoverCreators, coachSort),
    [coachSort, discoverCreators],
  );

  const shelf = useMemo<ShelfItem[]>(() => {
    const items: ShelfItem[] = [];
    for (const creator of catalog) {
      for (const workout of creator.workouts) {
        if (!workoutPlanMatchesEquipment(workout.plan, equipmentFilter)) {
          continue;
        }
        const item: ShelfItem = {
          key: `${creator.id}:${workout.id}`,
          creator,
          workout,
          routine: createCreatorWorkoutPreview(creator, workout),
        };
        if (!matchesShelfSearch(item, normalizedSearch)) {
          continue;
        }
        items.push(item);
      }
    }
    return items;
  }, [catalog, equipmentFilter, normalizedSearch]);

  const featured = shelf[0] ?? null;
  const trending = featured ? shelf.slice(1) : shelf;
  const hasPrograms = shelf.length > 0;
  const showPrograms =
    !isCoachingTab &&
    (activeFilter === "all" || activeFilter === "programs" || activeFilter === "following");
  const showFollowing =
    isCoachingTab || activeFilter === "all" || activeFilter === "following";
  const showDiscover =
    isCoachingTab || activeFilter === "all" || activeFilter === "coaches";

  const followedCountLabel =
    followedCreators.length > 0
      ? `${followedCreators.length} following`
      : null;
  const discoverCountLabel =
    sortedDiscoverCreators.length > 0
      ? `${sortedDiscoverCreators.length} ${sortedDiscoverCreators.length === 1 ? "community" : "communities"}`
      : null;
  const coachingSectionVariant = isCoachingTab
    ? "inset"
    : activeFilter === "coaches"
      ? "plain"
      : "card";

  const coachingFooterSpacer = useMemo(() => {
    if (!isCoachingTab) return 0;
    const headerApprox = 330;
    const rowApprox = 96;
    const rowCount = Math.max(sortedDiscoverCreators.length, 1);
    const contentApprox = headerApprox + rowCount * rowApprox;
    return Math.max(0, screenHeight - insets.top - contentApprox);
  }, [insets.top, isCoachingTab, screenHeight, sortedDiscoverCreators.length]);

  const discoverSearchBar = (
    <DiscoverSearchBar
      accent={accent}
      onChangeText={setSearchQuery}
      styles={styles}
      theme={theme}
      value={searchQuery}
    />
  );

  const browseContent = (
    <>
      {discoverSearchBar}

      <FilterTabs
        accent={accent}
        active={activeFilter}
        tabs={FILTER_TABS}
        onChange={setActiveFilter}
        styles={styles}
        theme={theme}
      />

      {showPrograms && !hasPrograms ? (
        <ProgramsEmptyCard accent={accent} loading={loading} styles={styles} />
      ) : null}

      {showPrograms && featured ? (
        <FeaturedProgramCard
          accent={accent}
          item={featured}
          onOpenWorkout={onOpenWorkout}
          styles={styles}
        />
      ) : null}

      {showPrograms && trending.length > 0 ? (
        <ProfileSection themeMode={themeMode} title="Trending programs">
          <ProgramHorizontalShelf
            items={trending}
            onOpenWorkout={onOpenWorkout}
            styles={styles}
          />
        </ProfileSection>
      ) : null}

      {showFollowing ? (
        <ProfileSection
          subtitle={followedCountLabel}
          themeMode={themeMode}
          title="Your coaches"
          variant={coachingSectionVariant}
        >
          <CoachListRows
            creators={followedCreators}
            emptyBody="Follow a coach to see them here."
            emptyTitle="No coaches yet"
            loading={loading}
            onOpenCreator={onOpenCreator}
            styles={styles}
            theme={theme}
            themeMode={themeMode}
          />
        </ProfileSection>
      ) : null}

      {showFollowing && followedCreators.length > 0 && showDiscover ? (
        <View style={styles.sectionDivider} />
      ) : null}

      {showDiscover ? (
        <ProfileSection
          subtitle={discoverCountLabel}
          themeMode={themeMode}
          title="Discover coaches"
          variant={coachingSectionVariant}
        >
          <CoachSortChips
            accent={accent}
            active={coachSort}
            onChange={setCoachSort}
            styles={styles}
          />
          <CoachDiscoverCards
            creators={sortedDiscoverCreators}
            emptyBody="New coaches are on the way."
            emptyTitle="Nothing here yet"
            loading={loading}
            onOpenCreator={onOpenCreator}
            themeMode={themeMode}
          />
        </ProfileSection>
      ) : null}
    </>
  );

  const coachingListHeader = (
    <>
      <View style={styles.coachingListHeaderPad}>
        <CoachingPageHeader
          eyebrow="Your community"
          style={styles.coachingPageHeader}
          title="Coaches"
          themeMode={themeMode}
        />

        {isCommunityMember && onOpenCommunity ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open your coaching community"
            onPress={onOpenCommunity}
            style={({ pressed }) => [pressed ? styles.pressed : null]}
          >
            <LinearGradient
              colors={
                theme.mode === "dark"
                  ? ["#FF853D", "#FF6F22", "#E05612"]
                  : ["#6B76F6", "#4758F0", "#3A48D6"]
              }
              end={{ x: 1, y: 1 }}
              start={{ x: 0, y: 0 }}
              style={styles.connectionCard}
            >
              <View style={styles.connectionIcon}>
                <Ionicons color="#FFFFFF" name="people" size={20} />
              </View>
              <View style={styles.connectionCopy}>
                <Text style={styles.connectionTitle}>
                  {memberCommunityName?.trim() || "Your community"}
                </Text>
                <Text style={styles.connectionBody}>Open your community hub</Text>
              </View>
              <Ionicons color="rgba(255,255,255,0.82)" name="chevron-forward" size={18} />
            </LinearGradient>
          </Pressable>
        ) : onOpenConnection ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Enter a coaching access code"
            onPress={onOpenConnection}
            style={({ pressed }) => [pressed ? styles.pressed : null]}
          >
            <LinearGradient
              colors={
                theme.mode === "dark"
                  ? ["#FF853D", "#FF6F22", "#E05612"]
                  : ["#6B76F6", "#4758F0", "#3A48D6"]
              }
              end={{ x: 1, y: 1 }}
              start={{ x: 0, y: 0 }}
              style={styles.connectionCard}
            >
              <View style={styles.connectionIcon}>
                <Ionicons color="#FFFFFF" name="key-outline" size={20} />
              </View>
              <View style={styles.connectionCopy}>
                <Text style={styles.connectionTitle}>Join a Coaching Community</Text>
                <Text style={styles.connectionBody}>Enter your access code to get linked.</Text>
              </View>
              <Ionicons color="rgba(255,255,255,0.82)" name="chevron-forward" size={18} />
            </LinearGradient>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.coachingBrowseShell}>
        <View style={styles.coachingBrowseLowerPad}>
          {discoverSearchBar}
          <CoachSortChips
            accent={accent}
            active={coachSort}
            onChange={setCoachSort}
            styles={styles}
          />
          <View style={styles.coachingDiscoverHeaderRow}>
            <Text style={styles.coachingDiscoverTitle}>Discover coaches</Text>
            {discoverCountLabel ? (
              <Text style={styles.coachingDiscoverCount}>{discoverCountLabel}</Text>
            ) : null}
          </View>
        </View>
      </View>
    </>
  );

  if (isCoachingTab) {
    return (
      <FlatList
        style={styles.container}
        data={sortedDiscoverCreators}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.coachingFlatListContent,
          { minHeight: screenHeight - insets.top },
        ]}
        ListHeaderComponent={coachingListHeader}
        ListEmptyComponent={
          loading ? (
            <View style={styles.coachingBrowseEmpty}>
              <FitfoLoadingAnimation
                caption="Loading Coaches"
                label="Loading coaches"
                showBackground={false}
                size={112}
                themeMode={themeMode}
              />
            </View>
          ) : (
            <View style={styles.coachingBrowseEmpty}>
              <View style={styles.emptyDiscoverIcon}>
                <Ionicons color={accent} name="people-outline" size={22} />
              </View>
              <Text style={styles.emptyDiscoverTitle}>Nothing here yet</Text>
              <Text style={styles.emptyDiscoverBody}>New coaches are on the way.</Text>
            </View>
          )
        }
        ListFooterComponent={
          <View
            style={[
              styles.coachingBrowseFooter,
              {
                minHeight: coachingFooterSpacer + 20,
                paddingBottom: tabBarScrollPad,
              },
            ]}
          />
        }
        ItemSeparatorComponent={() => <View style={styles.coachingBrowseSeparator} />}
        renderItem={({ item }) => (
          <View style={styles.coachingBrowseRow}>
            <CoachDiscoverCard
              creator={item}
              fullBleed
              onPress={() => onOpenCreator(item)}
              themeMode={themeMode}
            />
          </View>
        )}
      />
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: tabBarScrollPad },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerRow}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            style={({ pressed }) => [styles.backButton, pressed ? styles.pressed : null]}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons color={theme.colors.textPrimary} name="arrow-back" size={22} />
          </Pressable>
        ) : null}
        <Text style={styles.title}>Discover</Text>
      </View>

      {browseContent}
    </ScrollView>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, accent: string) {
  const browseBg =
    theme.mode === "dark" ? "rgba(255, 255, 255, 0.05)" : theme.colors.surface;

  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      gap: COACHING_PAGE.gap,
    },
    coachingContent: {
      paddingTop: 24,
      gap: 18,
    },
    coachingFlatListContent: {
      flexGrow: 1,
      paddingTop: 24,
    },
    coachingListHeaderPad: {
      gap: 18,
      paddingHorizontal: COACHING_PAGE.padH,
    },
    coachingBrowseRow: {
      backgroundColor: browseBg,
      borderColor: theme.colors.borderSoft,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      paddingHorizontal: COACHING_PAGE.padH,
    },
    coachingBrowseSeparator: {
      backgroundColor: browseBg,
      borderColor: theme.colors.borderSoft,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      height: 10,
    },
    coachingBrowseEmpty: {
      alignItems: "center",
      backgroundColor: browseBg,
      borderColor: theme.colors.borderSoft,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      gap: 8,
      paddingHorizontal: COACHING_PAGE.padH,
      paddingVertical: 28,
    },
    coachingBrowseFooter: {
      flexGrow: 1,
      backgroundColor: browseBg,
      borderBottomLeftRadius: 28,
      borderBottomRightRadius: 28,
      borderColor: theme.colors.borderSoft,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderBottomWidth: 1,
    },
    emptyDiscoverIcon: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.10)",
      marginBottom: 4,
    },
    emptyDiscoverTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    emptyDiscoverBody: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    sortChipRow: {
      gap: 8,
      paddingVertical: 2,
    },
    sortChip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.05)" : theme.colors.surface,
    },
    sortChipText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    sortChipTextSelected: {
      color: "#FFFFFF",
    },
    coachingPageHeader: {
      marginTop: 4,
      marginBottom: 4,
    },
    coachingScrollContent: {
      flexGrow: 1,
    },
    coachingBrowseShell: {
      marginTop: 14,
      alignSelf: "stretch",
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      overflow: "hidden",
      backgroundColor: browseBg,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: theme.colors.borderSoft,
    },
    coachingBrowseLowerPad: {
      paddingHorizontal: 16,
      paddingTop: 18,
      paddingBottom: 8,
      gap: 14,
    },
    coachingDiscoverHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    coachingDiscoverTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    coachingDiscoverCount: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    sectionDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.borderSoft,
      marginVertical: 4,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 2,
      marginBottom: 2,
    },
    backButton: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      marginLeft: -4,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      lineHeight: 32,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.8,
    },
    coachingSubtitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      maxWidth: 290,
    },
    searchBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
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
      fontSize: 15,
      fontWeight: "500",
      left: 0,
      lineHeight: 20,
      position: "absolute",
      right: 0,
    },
    searchInput: {
      flex: 1,
      padding: 0,
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      minHeight: 22,
    },
    filterTabs: {
      flexDirection: "row",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    filterTab: {
      flex: 1,
      alignItems: "center",
      paddingBottom: 12,
      paddingTop: 4,
      gap: 8,
    },
    filterTabText: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    filterTabIndicator: {
      width: "65%",
      height: 3,
      borderRadius: 999,
    },
    programsEmptyCard: {
      gap: 6,
      paddingVertical: 4,
      paddingHorizontal: 2,
    },
    programsEmptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    programsEmptyBody: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    featured: {
      height: 200,
      borderRadius: 18,
      overflow: "hidden",
      backgroundColor: theme.colors.surfaceMuted,
      ...theme.shadows.card,
    },
    featuredBadge: {
      position: "absolute",
      top: 14,
      left: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingVertical: 6,
      paddingHorizontal: 11,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.4)",
    },
    featuredDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    featuredBadgeText: {
      color: "#FFFFFF",
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 10,
      letterSpacing: 1.6,
    },
    featuredBottom: {
      position: "absolute",
      left: 18,
      right: 18,
      bottom: 18,
    },
    featuredMeta: {
      color: "rgba(255,255,255,0.82)",
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      marginBottom: 1,
    },
    featuredTitleRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-between",
      gap: 12,
    },
    featuredTitle: {
      flex: 1,
      color: "#FFFFFF",
      fontSize: 26,
      lineHeight: 28,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: -0.8,
    },
    featuredPlay: {
      width: 50,
      height: 50,
      borderRadius: 25,
      alignItems: "center",
      justifyContent: "center",
      ...theme.shadows.card,
    },
    shelfRow: {
      gap: 14,
      paddingBottom: 2,
    },
    shelfCard: {
      width: 148,
    },
    shelfCover: {
      width: 148,
      height: 148,
      borderRadius: 16,
      overflow: "hidden",
      marginBottom: 10,
      backgroundColor: theme.colors.surfaceMuted,
    },
    shelfCoverBadge: {
      position: "absolute",
      left: 10,
      bottom: 10,
      paddingVertical: 4,
      paddingHorizontal: 9,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.45)",
    },
    shelfCoverBadgeText: {
      color: "#FFFFFF",
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.4,
    },
    shelfCardTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.2,
      marginBottom: 3,
    },
    shelfCardMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    coachList: {
      gap: 0,
    },
    coachRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingVertical: 12,
    },
    coachRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
    },
    coachAvatarRing: {
      padding: 2,
      borderRadius: 999,
      borderWidth: 2,
    },
    coachAvatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: theme.colors.surfaceMuted,
    },
    coachTextBlock: {
      flex: 1,
      minWidth: 0,
    },
    coachName: {
      color: theme.colors.textPrimary,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.3,
    },
    coachMeta: {
      marginTop: 2,
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    coachEmpty: {
      alignItems: "center",
      paddingVertical: 24,
      paddingHorizontal: 16,
      gap: 8,
    },
    coachLoading: {
      alignItems: "center",
      paddingVertical: 20,
    },
    coachEmptyIcon: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(71, 88, 240, 0.10)",
      marginBottom: 4,
    },
    coachEmptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    coachEmptyBody: {
      maxWidth: 250,
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlign: "center",
    },
    connectionCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      paddingHorizontal: 16,
      paddingVertical: 15,
      overflow: "hidden",
    },
    connectionIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.18)",
    },
    connectionCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    connectionTitle: {
      color: "#FFFFFF",
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    connectionBody: {
      color: "rgba(255, 255, 255, 0.78)",
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    pressed: {
      opacity: 0.82,
    },
    pressedCard: {
      opacity: 0.9,
    },
  });
}
