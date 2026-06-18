import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";

import {
  DEFAULT_SCHEDULE_TIME_MINUTES,
  formatScheduleTimeMinutes,
  minutesFrom12h,
  splitMinutesTo12h,
} from "../lib/scheduleTime";
import { getTheme, type ThemeMode } from "../theme";

interface ScheduleTimePickerProps {
  value: number;
  onChange: (minutes: number) => void;
  themeMode?: ThemeMode;
  /** Hide the section header row (when a parent already shows a combined summary). */
  hideHeader?: boolean;
  /** @deprecated Presets removed — wheel picker is always shown. */
  defaultToCustom?: boolean;
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MINUTES = Array.from({ length: 60 }, (_, index) => index);
const PERIODS = ["AM", "PM"] as const;
const WHEEL_ITEM_HEIGHT = 44;
const WHEEL_VISIBLE_ROWS = 5;

function WheelColumn<T extends string | number>({
  items,
  selectedIndex,
  onSelectIndex,
  formatItem,
  styles,
  theme,
  width,
}: {
  items: readonly T[];
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  formatItem: (item: T) => string;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  width: number;
}) {
  const scrollRef = useRef<ScrollView | null>(null);
  const isUserScrollingRef = useRef(false);
  const selectedIndexRef = useRef(selectedIndex);
  const wheelHeight = WHEEL_ITEM_HEIGHT * WHEEL_VISIBLE_ROWS;
  const edgePadding = (wheelHeight - WHEEL_ITEM_HEIGHT) / 2;

  const scrollToIndex = useCallback(
    (index: number, animated: boolean) => {
      const clamped = Math.max(0, Math.min(items.length - 1, index));
      scrollRef.current?.scrollTo({
        y: clamped * WHEEL_ITEM_HEIGHT,
        animated,
      });
    },
    [items.length],
  );

  useEffect(() => {
    selectedIndexRef.current = selectedIndex;
    if (isUserScrollingRef.current) {
      return;
    }
    const syncId = setTimeout(() => {
      scrollToIndex(selectedIndex, false);
    }, 0);
    return () => clearTimeout(syncId);
  }, [scrollToIndex, selectedIndex]);

  const handleScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const nextIndex = Math.round(
      event.nativeEvent.contentOffset.y / WHEEL_ITEM_HEIGHT,
    );
    const clamped = Math.max(0, Math.min(items.length - 1, nextIndex));
    selectedIndexRef.current = clamped;
    scrollToIndex(clamped, true);
    if (clamped !== selectedIndex) {
      onSelectIndex(clamped);
    }
    setTimeout(() => {
      isUserScrollingRef.current = false;
    }, 120);
  };

  return (
    <View style={[styles.wheelColumn, { width }]}>
      <ScrollView
        ref={scrollRef}
        bounces={false}
        decelerationRate="fast"
        disableIntervalMomentum
        nestedScrollEnabled
        onScrollBeginDrag={() => {
          isUserScrollingRef.current = true;
        }}
        onMomentumScrollEnd={handleScrollEnd}
        onScrollEndDrag={handleScrollEnd}
        showsVerticalScrollIndicator={false}
        snapToAlignment="start"
        snapToInterval={WHEEL_ITEM_HEIGHT}
        style={{ height: wheelHeight, width }}
        contentContainerStyle={{ paddingVertical: edgePadding }}
      >
        {items.map((item, index) => {
          const isSelected = index === selectedIndex;
          return (
            <View key={`${String(item)}-${index}`} style={styles.wheelItem}>
              <Text
                style={[
                  styles.wheelItemText,
                  isSelected ? styles.wheelItemTextSelected : null,
                ]}
              >
                {formatItem(item)}
              </Text>
            </View>
          );
        })}
      </ScrollView>
      <View
        pointerEvents="none"
        style={[
          styles.wheelSelectionOverlay,
          {
            top: edgePadding,
            height: WHEEL_ITEM_HEIGHT,
            borderColor: theme.colors.borderSoft,
          },
        ]}
      />
    </View>
  );
}

export function ScheduleTimePicker({
  value,
  onChange,
  themeMode = "light",
  hideHeader = false,
}: ScheduleTimePickerProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const parts = useMemo(() => splitMinutesTo12h(value), [value]);

  const hourIndex = Math.max(
    0,
    HOURS_12.indexOf(parts.hour12 as (typeof HOURS_12)[number]),
  );
  const minuteIndex = parts.minute;
  const periodIndex = parts.period === "PM" ? 1 : 0;

  const updateTime = useCallback(
    (patch: Partial<{
      hour12: number;
      minute: number;
      period: "AM" | "PM";
    }>) => {
      onChange(
        minutesFrom12h(
          patch.hour12 ?? parts.hour12,
          patch.minute ?? parts.minute,
          patch.period ?? parts.period,
        ),
      );
    },
    [onChange, parts.hour12, parts.minute, parts.period],
  );

  return (
    <View style={styles.block}>
      {hideHeader ? null : (
        <View style={styles.header}>
          <Text style={styles.eyebrow}>Time</Text>
          <Text style={styles.selected}>{formatScheduleTimeMinutes(value)}</Text>
        </View>
      )}

      <View
        onMoveShouldSetResponder={(_, gestureState) =>
          Math.abs(gestureState.dy) > Math.abs(gestureState.dx)
        }
        onStartShouldSetResponder={() => true}
        style={styles.wheelCard}
      >
        <View style={styles.wheelRow}>
          <WheelColumn
            formatItem={(hour) => String(hour)}
            items={HOURS_12}
            onSelectIndex={(index) =>
              updateTime({ hour12: HOURS_12[index] ?? parts.hour12 })
            }
            selectedIndex={hourIndex}
            styles={styles}
            theme={theme}
            width={72}
          />
          <Text style={styles.wheelColon}>:</Text>
          <WheelColumn
            formatItem={(minute) => String(minute).padStart(2, "0")}
            items={MINUTES}
            onSelectIndex={(index) => updateTime({ minute: MINUTES[index] ?? 0 })}
            selectedIndex={minuteIndex}
            styles={styles}
            theme={theme}
            width={72}
          />
          <WheelColumn
            formatItem={(period) => period}
            items={PERIODS}
            onSelectIndex={(index) =>
              updateTime({ period: PERIODS[index] ?? parts.period })
            }
            selectedIndex={periodIndex}
            styles={styles}
            theme={theme}
            width={64}
          />
        </View>
      </View>
    </View>
  );
}

export function useDefaultScheduleTimeMinutes(): number {
  return DEFAULT_SCHEDULE_TIME_MINUTES;
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    block: {
      gap: 10,
    },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-end",
    },
    eyebrow: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    selected: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    wheelCard: {
      borderRadius: 20,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    wheelRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    wheelColumn: {
      height: WHEEL_ITEM_HEIGHT * WHEEL_VISIBLE_ROWS,
      overflow: "hidden",
      position: "relative",
    },
    wheelItem: {
      height: WHEEL_ITEM_HEIGHT,
      alignItems: "center",
      justifyContent: "center",
    },
    wheelItemText: {
      color: theme.colors.textMuted,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: -0.4,
    },
    wheelItemTextSelected: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      fontWeight: "800",
    },
    wheelSelectionOverlay: {
      position: "absolute",
      left: 0,
      right: 0,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : "rgba(15, 23, 42, 0.04)",
    },
    wheelColon: {
      color: theme.colors.textMuted,
      fontSize: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      marginBottom: 2,
    },
  });
