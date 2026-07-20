import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Platform,
  ScrollView as RNScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { ScrollView as GHScrollView } from "react-native-gesture-handler";

import type { CoachingSection } from "./CoachingBottomNav";

export const COACHING_SWIPE_SECTIONS: CoachingSection[] = [
  "today",
  "plan",
  "fuel",
  "coach",
];

const PagerScrollView = Platform.OS === "android" ? GHScrollView : RNScrollView;

interface CoachingSectionPagerProps {
  section: CoachingSection;
  onSectionChange: (section: CoachingSection) => void;
  renderSection: (section: CoachingSection) => ReactNode;
  /** When false, pages stay mounted but horizontal swipes are disabled. */
  scrollEnabled?: boolean;
}

/**
 * Horizontal pager for coaching bottom-nav sections (Today → Plan → Fuel → Coach).
 * Mirrors MainTabPager: native paging, lazy mount adjacent tabs, animate nav taps.
 */
export function CoachingSectionPager({
  section,
  onSectionChange,
  renderSection,
  scrollEnabled = true,
}: CoachingSectionPagerProps) {
  const { width } = useWindowDimensions();
  const scrollRef = useRef<RNScrollView | GHScrollView>(null);
  const suppressScrollEventRef = useRef(false);
  const prevIndexRef = useRef<number | null>(null);
  const prevWidthRef = useRef(0);
  const activeIndex = Math.max(0, COACHING_SWIPE_SECTIONS.indexOf(section));
  const [mountedSections, setMountedSections] = useState<Set<CoachingSection>>(
    () => new Set([section]),
  );

  useEffect(() => {
    setMountedSections((prev) => {
      if (prev.has(section)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(section);
      return next;
    });
  }, [section]);

  useEffect(() => {
    if (width <= 0) {
      return;
    }
    const target = COACHING_SWIPE_SECTIONS[activeIndex];
    if (!target || !mountedSections.has(target)) {
      return;
    }

    const isFirstLayout = prevIndexRef.current === null;
    const indexChanged = prevIndexRef.current !== activeIndex;
    const widthChanged = prevWidthRef.current > 0 && prevWidthRef.current !== width;
    prevIndexRef.current = activeIndex;
    prevWidthRef.current = width;

    suppressScrollEventRef.current = true;
    scrollRef.current?.scrollTo({
      x: activeIndex * width,
      animated: !isFirstLayout && indexChanged && !widthChanged,
    });
  }, [activeIndex, width, mountedSections]);

  const commitPageFromOffset = useCallback(
    (offsetX: number) => {
      if (suppressScrollEventRef.current) {
        suppressScrollEventRef.current = false;
        return;
      }
      if (!scrollEnabled || width <= 0) {
        return;
      }
      const nextIndex = Math.round(offsetX / width);
      const nextSection = COACHING_SWIPE_SECTIONS[nextIndex];
      if (nextSection && nextSection !== section) {
        onSectionChange(nextSection);
      }
    },
    [onSectionChange, scrollEnabled, section, width],
  );

  const handleScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      commitPageFromOffset(event.nativeEvent.contentOffset.x);
    },
    [commitPageFromOffset],
  );

  return (
    <PagerScrollView
      ref={scrollRef}
      horizontal
      pagingEnabled
      scrollEnabled={scrollEnabled}
      bounces={false}
      decelerationRate="fast"
      directionalLockEnabled
      nestedScrollEnabled={Platform.OS === "android"}
      overScrollMode={Platform.OS === "android" ? "never" : undefined}
      removeClippedSubviews={Platform.OS === "android"}
      showsHorizontalScrollIndicator={false}
      scrollEventThrottle={16}
      keyboardShouldPersistTaps="handled"
      style={styles.pager}
      contentContainerStyle={
        width > 0 ? { width: width * COACHING_SWIPE_SECTIONS.length } : undefined
      }
      onMomentumScrollEnd={handleScrollEnd}
      onScrollEndDrag={handleScrollEnd}
    >
      {COACHING_SWIPE_SECTIONS.map((key) => (
        <View key={key} collapsable={false} style={[styles.page, { width }]}>
          {mountedSections.has(key) ? renderSection(key) : null}
        </View>
      ))}
    </PagerScrollView>
  );
}

const styles = StyleSheet.create({
  pager: {
    flex: 1,
  },
  page: {
    flex: 1,
    overflow: "hidden",
  },
});
