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

import type { AppTab } from "../types";

export const MAIN_SWIPE_TABS: AppTab[] = ["saved", "feed", "coaching"];

/** Android nested vertical scrolls need RNGH; iOS paging is reliable with RN ScrollView. */
const PagerScrollView = Platform.OS === "android" ? GHScrollView : RNScrollView;

interface MainTabPagerProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  renderPage: (tab: AppTab) => ReactNode;
  /** When false, tab content stays in the pager but horizontal swipes are disabled. */
  scrollEnabled?: boolean;
}

/**
 * Horizontal pager for the primary bottom-nav tabs (Workouts, Feed,
 * Coaching). Uses a native
 * paging ScrollView so swipes track the finger and settle with momentum.
 * Programmatic tab changes (bottom nav, Workouts back control) animate so
 * they feel like a swipe; resize / first layout snaps without a slide.
 *
 * Only the active tab is mounted — adjacent tabs mount on first visit so
 * background preloads cannot take down the shell via RootErrorBoundary.
 */
export function MainTabPager({
  activeTab,
  onTabChange,
  renderPage,
  scrollEnabled = true,
}: MainTabPagerProps) {
  const { width } = useWindowDimensions();
  const scrollRef = useRef<RNScrollView | GHScrollView>(null);
  const suppressScrollEventRef = useRef(false);
  const prevIndexRef = useRef<number | null>(null);
  const prevWidthRef = useRef(0);
  const activeIndex = Math.max(0, MAIN_SWIPE_TABS.indexOf(activeTab));
  const [mountedTabs, setMountedTabs] = useState<Set<AppTab>>(() => new Set([activeTab]));

  useEffect(() => {
    setMountedTabs((prev) => {
      if (prev.has(activeTab)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  useEffect(() => {
    if (width <= 0) {
      return;
    }
    const targetTab = MAIN_SWIPE_TABS[activeIndex];
    // Wait until the destination page is mounted so we don't animate onto blank.
    if (!targetTab || !mountedTabs.has(targetTab)) {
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
  }, [activeIndex, width, mountedTabs]);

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
      const nextTab = MAIN_SWIPE_TABS[nextIndex];
      if (nextTab && nextTab !== activeTab) {
        onTabChange(nextTab);
      }
    },
    [activeTab, onTabChange, scrollEnabled, width],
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
        width > 0 ? { width: width * MAIN_SWIPE_TABS.length } : undefined
      }
      onMomentumScrollEnd={handleScrollEnd}
      onScrollEndDrag={handleScrollEnd}
    >
      {MAIN_SWIPE_TABS.map((tab) => (
        <View key={tab} collapsable={false} style={[styles.page, { width }]}>
          {mountedTabs.has(tab) ? renderPage(tab) : null}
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
    // Keep absolute glows/shadows from the offscreen Coaching page from
    // painting over Workouts (and vice versa) when both tabs stay mounted.
    overflow: "hidden",
  },
});
