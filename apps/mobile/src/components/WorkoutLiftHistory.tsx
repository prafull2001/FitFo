import { useCallback, useMemo, useRef, useState } from "react";
import {
  FlatList,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewToken,
} from "react-native";


import { Text } from "./LocalizedText";
import {
  formatWorkoutSummarySet,
  type WorkoutSummaryLift,
} from "../lib/community";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";

interface WorkoutLiftHistoryProps {
  lifts: readonly WorkoutSummaryLift[];
  themeMode?: ThemeMode;
  /** Optional section label above the pager. */
  title?: string;
}

type LiftSlide = {
  key: string;
  lift: WorkoutSummaryLift;
};

/**
 * Contained lift log for Wins cards — one lift at a time, swipe for the rest.
 * Opens on the most recent lift (last in the workout).
 */
export function WorkoutLiftHistory({
  lifts,
  themeMode = "dark",
  title = "Lifts",
}: WorkoutLiftHistoryProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [slideWidth, setSlideWidth] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);

  // Most recent logged lift first. Skip exercises with no completed sets.
  const slides = useMemo((): LiftSlide[] => {
    const rows = lifts.filter((lift) => {
      if (!lift.name?.trim()) return false;
      return (lift.sets || []).some((set) => Boolean(formatWorkoutSummarySet(set)));
    });
    return [...rows].reverse().map((lift, index) => ({
      key: `${lift.name}-${index}`,
      lift,
    }));
  }, [lifts]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      const index = viewableItems[0]?.index;
      if (typeof index === "number" && index >= 0) {
        setActiveIndex(index);
      }
    },
  ).current;

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 60,
  }).current;

  const handleMomentumEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (slideWidth <= 0) return;
      const next = Math.round(event.nativeEvent.contentOffset.x / slideWidth);
      if (next >= 0 && next < slides.length) {
        setActiveIndex(next);
      }
    },
    [slideWidth, slides.length],
  );

  if (slides.length === 0) {
    return null;
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        {title ? <Text style={styles.title}>{title}</Text> : <View />}
        {slides.length > 1 ? (
          <Text style={styles.pageMeta} translate={false}>
            {activeIndex + 1}/{slides.length}
          </Text>
        ) : null}
      </View>

      <View
        onLayout={(event) => {
          const width = Math.round(event.nativeEvent.layout.width);
          if (width > 0 && width !== slideWidth) {
            setSlideWidth(width);
          }
        }}
      >
        {slideWidth > 0 ? (
          <FlatList
            bounces={slides.length > 1}
            data={slides}
            decelerationRate="fast"
            getItemLayout={(_, index) => ({
              index,
              length: slideWidth,
              offset: slideWidth * index,
            })}
            horizontal
            keyExtractor={(item) => item.key}
            nestedScrollEnabled
            onMomentumScrollEnd={handleMomentumEnd}
            onViewableItemsChanged={onViewableItemsChanged}
            pagingEnabled
            renderItem={({ item }) => {
              const setLabels = (item.lift.sets || [])
                .map(formatWorkoutSummarySet)
                .filter(Boolean);
              return (
                <View style={[styles.slide, { width: slideWidth }]}>
                  <Text style={styles.liftName} numberOfLines={2}>
                    {item.lift.name.trim()}
                  </Text>
                  {setLabels.length > 0 ? (
                    <View style={styles.setChipRow}>
                      {setLabels.map((label, setIndex) => (
                        <View
                          key={`${label}-${setIndex}`}
                          style={styles.setChip}
                        >
                          <Text style={styles.setChipText} translate={false}>
                            {label}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            }}
            showsHorizontalScrollIndicator={false}
            snapToAlignment="start"
            snapToInterval={slideWidth}
            viewabilityConfig={viewabilityConfig}
          />
        ) : (
          <View style={styles.slidePlaceholder} />
        )}
      </View>

      {slides.length > 1 ? (
        <View style={styles.dots}>
          {slides.map((slide, index) => (
            <View
              key={slide.key}
              style={[
                styles.dot,
                index === activeIndex ? styles.dotActive : null,
              ]}
            />
          ))}
        </View>
      ) : (
        <View style={styles.dotsSpacer} />
      )}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      marginTop: 12,
      borderRadius: 14,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : "rgba(20, 32, 85, 0.04)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 12,
      paddingTop: 10,
      paddingBottom: 10,
      overflow: "hidden",
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 8,
      minHeight: 14,
    },
    title: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 11,
      letterSpacing: 0.5,
      textTransform: "uppercase",
    },
    pageMeta: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
      fontVariant: ["tabular-nums"],
    },
    slide: {
      gap: 8,
      paddingBottom: 4,
      justifyContent: "center",
      minHeight: 64,
    },
    slidePlaceholder: {
      minHeight: 64,
    },
    liftName: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 15,
      letterSpacing: -0.25,
      lineHeight: 20,
    },
    setChipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
    },
    setChip: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(20, 32, 85, 0.06)",
    },
    setChipText: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 15,
      fontVariant: ["tabular-nums"],
      letterSpacing: -0.1,
    },
    dots: {
      alignItems: "center",
      flexDirection: "row",
      gap: 5,
      justifyContent: "center",
      marginTop: 8,
      minHeight: 6,
    },
    dotsSpacer: {
      height: 0,
    },
    dot: {
      width: 5,
      height: 5,
      borderRadius: 999,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.18)"
          : "rgba(20, 32, 85, 0.16)",
    },
    dotActive: {
      backgroundColor: theme.colors.primary,
      width: 14,
    },
  });
