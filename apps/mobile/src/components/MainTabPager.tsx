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

export const MAIN_SWIPE_TABS: AppTab[] = ["saved", "coaching", "profile"];

/** Android nested vertical scrolls need RNGH; iOS paging is reliable with RN ScrollView. */
const PagerScrollView = Platform.OS === "android" ? GHScrollView : RNScrollView;

interface MainTabPagerProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  renderPage: (tab: AppTab) => ReactNode;
  /** When false, tab content stays in the pager but horizontal swipes are disabled. */
  scrollEnabled?: boolean;
}

function collectMountedTabs(activeTab: AppTab): Set<AppTab> {
  const activeIndex = Math.max(0, MAIN_SWIPE_TABS.indexOf(activeTab));
  const next = new Set<AppTab>();
  const left = MAIN_SWIPE_TABS[activeIndex - 1];
  const center = MAIN_SWIPE_TABS[activeIndex];
  const right = MAIN_SWIPE_TABS[activeIndex + 1];
  if (left) {
    next.add(left);
  }
  if (center) {
    next.add(center);
  }
  if (right) {
    next.add(right);
  }
  return next;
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
  const scrollRef = useRef<RNScrollView | GHScrollView>(null);
  const suppressScrollEventRef = useRef(false);
  const activeIndex = Math.max(0, MAIN_SWIPE_TABS.indexOf(activeTab));
  const [mountedTabs, setMountedTabs] = useState<Set<AppTab>>(() => new Set([activeTab]));

  useEffect(() => {
    const timer = setTimeout(() => {
      setMountedTabs((prev) => {
        const required = collectMountedTabs(activeTab);
        let changed = false;
        for (const tab of required) {
          if (!prev.has(tab)) {
            changed = true;
            break;
          }
        }
        if (!changed) {
          return prev;
        }
        const next = new Set(prev);
        for (const tab of required) {
          next.add(tab);
        }
        return next;
      });
    }, 350);

    return () => clearTimeout(timer);
  }, [activeTab]);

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
  },
});
