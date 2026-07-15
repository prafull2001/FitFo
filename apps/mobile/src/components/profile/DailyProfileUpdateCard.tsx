import { useMemo, useRef, useState } from "react";
import {
  FlatList,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import type {
  DailyProfileUpdate,
  DailyProfileUpdateSlide,
  DailyProfileUpdateTone,
} from "../../lib/dailyProfileUpdate";
import { getTheme, type ThemeMode } from "../../theme";

const SLIDE_MIN_HEIGHT = 116;

function toneIcon(tone: DailyProfileUpdateTone): keyof typeof Ionicons.glyphMap {
  switch (tone) {
    case "warning":
      return "alert-circle-outline";
    case "celebration":
      return "flame-outline";
    default:
      return "trending-up-outline";
  }
}

function toneAccent(
  tone: DailyProfileUpdateTone,
  theme: ReturnType<typeof getTheme>,
): string {
  switch (tone) {
    case "warning":
      return theme.colors.warning;
    case "celebration":
      return theme.colors.primaryBright;
    default:
      return theme.colors.textSecondary;
  }
}

function toneIconBackground(
  tone: DailyProfileUpdateTone,
  theme: ReturnType<typeof getTheme>,
): string {
  const isDark = theme.mode === "dark";
  switch (tone) {
    case "warning":
      return theme.colors.warningSoft;
    case "celebration":
      return isDark ? "rgba(255, 111, 34, 0.14)" : theme.colors.primarySoftText;
    default:
      return isDark ? "rgba(255, 255, 255, 0.06)" : theme.colors.surfaceMuted;
  }
}

interface DailyProfileUpdateCardProps {
  update: DailyProfileUpdate;
  themeMode?: ThemeMode;
}

function UpdateSlide({
  slide,
  theme,
  styles,
  width,
}: {
  slide: DailyProfileUpdateSlide;
  theme: ReturnType<typeof getTheme>;
  styles: ReturnType<typeof createStyles>;
  width: number;
}) {
  const accent = toneAccent(slide.tone, theme);

  return (
    <View style={[styles.slide, { width }]}>
      <View style={styles.heroBlock}>
        <View
          style={[
            styles.heroIconWrap,
            { backgroundColor: toneIconBackground(slide.tone, theme) },
          ]}
        >
          <Ionicons color={accent} name={toneIcon(slide.tone)} size={16} />
        </View>
        <View style={styles.heroCopy}>
          <Text style={styles.headline}>{slide.headline}</Text>
          <Text style={styles.body}>{slide.body}</Text>
        </View>
      </View>
    </View>
  );
}

export function DailyProfileUpdateCard({
  update,
  themeMode = "dark",
}: DailyProfileUpdateCardProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const listRef = useRef<FlatList<DailyProfileUpdateSlide>>(null);
  const [slideWidth, setSlideWidth] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const slides =
    update.slides?.length > 0
      ? update.slides
      : [
          {
            tone: "fact" as const,
            headline: "Your daily update",
            body: "Check back after your next workout.",
          },
        ];

  const handleMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (slideWidth <= 0) {
      return;
    }
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / slideWidth);
    const clamped = Math.max(0, Math.min(nextIndex, slides.length - 1));
    if (clamped !== activeIndex) {
      setActiveIndex(clamped);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.eyebrow}>Today&apos;s update</Text>
        <Text style={styles.dayLabel}>{update.dayLabel}</Text>
      </View>

      <View
        style={styles.carouselWrap}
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
            bounces={slides.length > 1}
            data={slides}
            decelerationRate="fast"
            getItemLayout={(_, index) => ({
              index,
              length: slideWidth,
              offset: slideWidth * index,
            })}
            horizontal
            keyExtractor={(slide, index) => `${slide.headline}-${index}`}
            nestedScrollEnabled
            onMomentumScrollEnd={handleMomentumEnd}
            pagingEnabled
            renderItem={({ item }) => (
              <UpdateSlide
                slide={item}
                styles={styles}
                theme={theme}
                width={slideWidth}
              />
            )}
            scrollEnabled={slides.length > 1}
            showsHorizontalScrollIndicator={false}
            snapToAlignment="start"
            snapToInterval={slideWidth}
            style={styles.carouselList}
          />
        ) : (
          <View style={styles.carouselPlaceholder}>
            <UpdateSlide
              slide={slides[0]}
              styles={styles}
              theme={theme}
              width={0}
            />
          </View>
        )}
      </View>

      {slides.length > 1 ? (
        <View style={styles.dotsRow}>
          {slides.map((slide, index) => (
            <View
              key={`${slide.headline}-${index}`}
              style={[styles.dot, index === activeIndex ? styles.dotActive : null]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const isDark = theme.mode === "dark";

  return StyleSheet.create({
    card: {
      borderRadius: theme.radii.medium,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 14,
      backgroundColor: isDark ? theme.colors.surfaceMuted : theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      gap: 12,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    eyebrow: {
      color: theme.colors.primaryBright,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    dayLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
    },
    carouselWrap: {
      width: "100%",
      minHeight: SLIDE_MIN_HEIGHT,
    },
    carouselList: {
      width: "100%",
      minHeight: SLIDE_MIN_HEIGHT,
    },
    carouselPlaceholder: {
      minHeight: SLIDE_MIN_HEIGHT,
    },
    slide: {
      minHeight: SLIDE_MIN_HEIGHT,
      justifyContent: "center",
    },
    heroBlock: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingRight: 4,
    },
    heroIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      marginTop: 1,
    },
    heroCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    headline: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.2,
      lineHeight: 21,
    },
    body: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
    },
    dotsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingTop: 2,
    },
    dot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.track,
    },
    dotActive: {
      width: 16,
      backgroundColor: theme.colors.primaryBright,
    },
  });
}
