import { useMemo, useRef, useState } from "react";
import {
  FlatList,
  LayoutAnimation,
  Platform,
  StyleSheet,
  UIManager,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { F } from "../../lib/fonts";
import type { AppleHealthWorkoutSyncResult } from "../../lib/appleHealthService";
import type { FitFoWorkoutScore } from "../../lib/fitfoWorkoutScore";
import type { PostWorkoutRecoveryPlan } from "../../lib/workoutRecoveryTips";
import type { WorkoutEnergySummary } from "../../lib/workoutEnergyEstimate";
import { getTheme, type ThemeMode } from "../../theme";
import { FitFoScoreCard } from "./FitFoScoreCard";
import { WorkoutEnergyCard } from "./WorkoutEnergyCard";
import { WorkoutRecoveryCarouselCard } from "./WorkoutRecoveryCarouselCard";
import { WORKOUT_STAT_CARD_HEIGHT } from "./workoutStatCardLayout";

if (
  Platform.OS === "android" &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type CarouselSlide =
  | { id: "score"; kind: "score" }
  | { id: "energy"; kind: "energy" }
  | { id: "recovery"; kind: "recovery" };

interface WorkoutStatsCarouselProps {
  fitfoScore: FitFoWorkoutScore;
  selfGrade?: string | null;
  isPro: boolean;
  onOpenBreakdown?: () => void;
  onPromptUpgrade: () => void;
  energySummary?: WorkoutEnergySummary | null;
  recoveryPlan?: PostWorkoutRecoveryPlan | null;
  onSeePersonalizedTips?: () => void;
  onOpenRecovery?: () => void;
  showPersonalizedTipsLock?: boolean;
  appleHealthSync?: AppleHealthWorkoutSyncResult | null;
  themeMode?: ThemeMode;
}

export function WorkoutStatsCarousel({
  fitfoScore,
  selfGrade,
  isPro,
  onOpenBreakdown,
  onPromptUpgrade,
  energySummary = null,
  recoveryPlan = null,
  onSeePersonalizedTips,
  onOpenRecovery,
  showPersonalizedTipsLock = false,
  appleHealthSync = null,
  themeMode = "dark",
}: WorkoutStatsCarouselProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const listRef = useRef<FlatList<CarouselSlide>>(null);
  const [slideWidth, setSlideWidth] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);

  const slides = useMemo<CarouselSlide[]>(() => {
    const items: CarouselSlide[] = [{ id: "score", kind: "score" }];
    if (energySummary) {
      items.push({ id: "energy", kind: "energy" });
    }
    if (recoveryPlan) {
      items.push({ id: "recovery", kind: "recovery" });
    }
    return items;
  }, [energySummary, recoveryPlan]);

  const handleMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (slideWidth <= 0) {
      return;
    }
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / slideWidth);
    const clamped = Math.max(0, Math.min(nextIndex, slides.length - 1));
    if (clamped !== activeIndex) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setActiveIndex(clamped);
    }
  };

  if (slides.length === 1) {
    return (
      <FitFoScoreCard
        fitfoScore={fitfoScore}
        fullWidth
        isPro={isPro}
        onOpenBreakdown={onOpenBreakdown}
        onPromptUpgrade={onPromptUpgrade}
        selfGrade={selfGrade}
        themeMode={themeMode}
      />
    );
  }

  return (
    <View
      style={styles.wrap}
      onLayout={(event) => {
        const width = Math.round(event.nativeEvent.layout.width);
        if (width > 0 && width !== slideWidth) {
          setSlideWidth(width);
        }
      }}
    >
      {slideWidth > 0 ? (
        <FlatList
          ref={listRef}
          bounces
          data={slides}
          decelerationRate="fast"
          getItemLayout={(_, index) => ({
            index,
            length: slideWidth,
            offset: slideWidth * index,
          })}
          horizontal
          keyExtractor={(item) => item.id}
          nestedScrollEnabled
          onMomentumScrollEnd={handleMomentumEnd}
          pagingEnabled
          renderItem={({ item }) => (
            <View style={[styles.slide, { width: slideWidth }]}>
              {item.kind === "score" ? (
                <FitFoScoreCard
                  fitfoScore={fitfoScore}
                  fullWidth
                  inCarousel
                  isPro={isPro}
                  onOpenBreakdown={onOpenBreakdown}
                  onPromptUpgrade={onPromptUpgrade}
                  selfGrade={selfGrade}
                  themeMode={themeMode}
                />
              ) : item.kind === "energy" ? (
                <WorkoutEnergyCard
                  appleHealthSync={appleHealthSync}
                  energy={energySummary!}
                  fullWidth
                  inCarousel
                  themeMode={themeMode}
                />
              ) : (
                <WorkoutRecoveryCarouselCard
                  fullWidth
                  inCarousel
                  onOpenRecoveryHub={onOpenRecovery}
                  onSeePersonalizedTips={onSeePersonalizedTips}
                  plan={recoveryPlan!}
                  showPersonalizedTipsLock={showPersonalizedTipsLock}
                  themeMode={themeMode}
                />
              )}
            </View>
          )}
          showsHorizontalScrollIndicator={false}
          snapToAlignment="start"
          snapToInterval={slideWidth}
          style={styles.list}
        />
      ) : null}

      {slides.length > 1 ? (
        <View style={styles.footer}>
          <View style={styles.dots}>
            {slides.map((slide, index) => (
              <View
                key={slide.id}
                style={[styles.dot, index === activeIndex ? styles.dotActive : null]}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    wrap: {
      width: "100%",
      gap: 8,
    },
    list: {
      width: "100%",
      height: WORKOUT_STAT_CARD_HEIGHT,
    },
    slide: {
      width: "100%",
      height: WORKOUT_STAT_CARD_HEIGHT,
    },
    footer: {
      alignItems: "center",
    },
    dots: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    dot: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
    },
    dotActive: {
      width: 18,
      backgroundColor: theme.colors.primary,
    },
  });
