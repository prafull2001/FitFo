import { useCallback, useEffect, useRef, type ReactNode } from "react";
import {
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { ScrollView } from "react-native-gesture-handler";

import type { AppTab } from "../types";

export const MAIN_SWIPE_TABS: AppTab[] = ["saved", "coaching", "profile"];

interface MainTabPagerProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  renderPage: (tab: AppTab) => ReactNode;
  /** When false, tab content stays in the pager but horizontal swipes are disabled. */
  scrollEnabled?: boolean;
}

/**
 * Horizontal pager for the three primary bottom-nav tabs. Uses a native
 * paging ScrollView so swipes track the finger and settle with momentum.
 * Programmatic tab sync is instant (no scroll animation) so back navigation
 * from sub-screens does not flash a cross-tab slide.
 */
export function MainTabPager({
  activeTab,
  onTabChange,
  renderPage,
  scrollEnabled = true,
}: MainTabPagerProps) {
  const { width } = useWindowDimensions();
  const scrollRef = useRef<ScrollView>(null);
  const suppressScrollEventRef = useRef(false);
  const activeIndex = Math.max(0, MAIN_SWIPE_TABS.indexOf(activeTab));

  useEffect(() => {
    if (width <= 0) {
      return;
    }
    suppressScrollEventRef.current = true;
    scrollRef.current?.scrollTo({
      x: activeIndex * width,
      animated: false,
    });
  }, [activeIndex, width]);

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
    <ScrollView
      ref={scrollRef}
      horizontal
      pagingEnabled
      scrollEnabled={scrollEnabled}
      bounces={false}
      decelerationRate="fast"
      directionalLockEnabled
      nestedScrollEnabled={Platform.OS === "android"}
      overScrollMode={Platform.OS === "android" ? "never" : undefined}
      showsHorizontalScrollIndicator={false}
      scrollEventThrottle={16}
      style={styles.pager}
      contentContainerStyle={styles.content}
      onMomentumScrollEnd={handleScrollEnd}
      onScrollEndDrag={handleScrollEnd}
    >
      {MAIN_SWIPE_TABS.map((tab) => (
        <View key={tab} collapsable={false} style={[styles.page, { width }]}>
          {renderPage(tab)}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pager: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
  },
  page: {
    flex: 1,
  },
});
