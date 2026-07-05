import { useEffect, useRef, type ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import type { AppTab } from "../types";

export const MAIN_SWIPE_TABS: AppTab[] = ["saved", "coaching", "profile"];

interface MainTabPagerProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  renderPage: (tab: AppTab) => ReactNode;
}

/**
 * Horizontal pager for the three primary bottom-nav tabs. Uses a native
 * paging ScrollView so swipes track the finger and settle with momentum.
 */
export function MainTabPager({
  activeTab,
  onTabChange,
  renderPage,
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
      animated: true,
    });
  }, [activeIndex, width]);

  const handleMomentumScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    if (suppressScrollEventRef.current) {
      suppressScrollEventRef.current = false;
      return;
    }
    if (width <= 0) {
      return;
    }
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / width);
    const nextTab = MAIN_SWIPE_TABS[nextIndex];
    if (nextTab && nextTab !== activeTab) {
      onTabChange(nextTab);
    }
  };

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      pagingEnabled
      bounces={false}
      decelerationRate="fast"
      directionalLockEnabled
      showsHorizontalScrollIndicator={false}
      scrollEventThrottle={16}
      style={styles.pager}
      contentContainerStyle={styles.content}
      onMomentumScrollEnd={handleMomentumScrollEnd}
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
