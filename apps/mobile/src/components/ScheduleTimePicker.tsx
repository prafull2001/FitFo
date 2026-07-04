import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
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
  /** Wheel columns or +/- stepper with quick presets. */
  variant?: "wheel" | "stepper";
  /** Flatten inner card styling when nested inside a parent shell. */
  embedded?: boolean;
  /** @deprecated Presets removed — wheel picker is always shown. */
  defaultToCustom?: boolean;
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MINUTES = Array.from({ length: 60 }, (_, index) => index);
const PERIODS = ["AM", "PM"] as const;
const WHEEL_ITEM_HEIGHT = 44;
const WHEEL_VISIBLE_ROWS = 5;

const QUICK_TIME_PRESETS = [
  { label: "6:00 AM", minutes: 6 * 60 },
  { label: "7:00 AM", minutes: 7 * 60 },
  { label: "12:00 PM", minutes: 12 * 60 },
  { label: "6:00 PM", minutes: 18 * 60 },
] as const;

function stepHour12(hour12: number, delta: number): number {
  const index = HOURS_12.indexOf(hour12 as (typeof HOURS_12)[number]);
  const baseIndex = index >= 0 ? index : 0;
  const nextIndex = (baseIndex + delta + HOURS_12.length) % HOURS_12.length;
  return HOURS_12[nextIndex] ?? hour12;
}

function stepMinute(minute: number, delta: number): number {
  return (minute + delta + 60) % 60;
}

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

function StepperButton({
  label,
  onPress,
  styles,
}: {
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <Pressable
      accessibilityLabel={label === "+" ? "Increase" : "Decrease"}
      accessibilityRole="button"
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.stepperButton,
        pressed ? styles.stepperButtonPressed : null,
      ]}
    >
      <Text style={styles.stepperButtonText}>{label}</Text>
    </Pressable>
  );
}

function StepperTimePicker({
  value,
  onChange,
  styles,
  theme,
}: {
  value: number;
  onChange: (minutes: number) => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const parts = useMemo(() => splitMinutesTo12h(value), [value]);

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
      <View style={styles.stepperCard}>
        <View style={styles.stepperRow}>
          <View style={styles.stepperColumn}>
            <StepperButton
              label="+"
              onPress={() =>
                updateTime({ hour12: stepHour12(parts.hour12, 1) })
              }
              styles={styles}
            />
            <Text style={styles.stepperValue}>{String(parts.hour12)}</Text>
            <StepperButton
              label="−"
              onPress={() =>
                updateTime({ hour12: stepHour12(parts.hour12, -1) })
              }
              styles={styles}
            />
          </View>

          <Text style={styles.stepperColon}>:</Text>

          <View style={styles.stepperColumn}>
            <StepperButton
              label="+"
              onPress={() =>
                updateTime({ minute: stepMinute(parts.minute, 1) })
              }
              styles={styles}
            />
            <Text style={styles.stepperValue}>
              {String(parts.minute).padStart(2, "0")}
            </Text>
            <StepperButton
              label="−"
              onPress={() =>
                updateTime({ minute: stepMinute(parts.minute, -1) })
              }
              styles={styles}
            />
          </View>

          <View style={styles.periodToggle}>
            {PERIODS.map((period) => {
              const isSelected = parts.period === period;
              return (
                <Pressable
                  key={period}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => updateTime({ period })}
                  style={[
                    styles.periodOption,
                    isSelected ? styles.periodOptionSelected : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.periodOptionText,
                      isSelected ? styles.periodOptionTextSelected : null,
                    ]}
                  >
                    {period}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      <View style={styles.presetRow}>
        {QUICK_TIME_PRESETS.map((preset) => {
          const isSelected = value === preset.minutes;
          return (
            <Pressable
              key={preset.label}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              onPress={() => onChange(preset.minutes)}
              style={[
                styles.presetChip,
                isSelected ? styles.presetChipSelected : null,
              ]}
            >
              <Text
                style={[
                  styles.presetChipText,
                  isSelected ? styles.presetChipTextSelected : null,
                ]}
              >
                {preset.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ScheduleTimePicker({
  value,
  onChange,
  themeMode = "light",
  hideHeader = false,
  variant = "wheel",
  embedded = false,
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

  if (variant === "stepper") {
    return (
      <StepperTimePicker
        onChange={onChange}
        styles={styles}
        theme={theme}
        value={value}
      />
    );
  }

  return (
    <View style={styles.block}>
      {!hideHeader ? (
        <View style={styles.header}>
          <Text style={styles.eyebrow}>Time</Text>
          <Text style={styles.selected}>{formatScheduleTimeMinutes(value)}</Text>
        </View>
      ) : null}

      <View style={styles.presetRow}>
        {QUICK_TIME_PRESETS.map((preset) => {
          const isSelected = value === preset.minutes;
          return (
            <Pressable
              key={preset.label}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              onPress={() => onChange(preset.minutes)}
              style={[
                styles.presetChip,
                isSelected ? styles.presetChipSelected : null,
              ]}
            >
              <Text
                style={[
                  styles.presetChipText,
                  isSelected ? styles.presetChipTextSelected : null,
                ]}
              >
                {preset.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View
        onMoveShouldSetResponder={(_, gestureState) =>
          Math.abs(gestureState.dy) > Math.abs(gestureState.dx)
        }
        onStartShouldSetResponder={() => true}
        style={[styles.wheelCard, embedded ? styles.wheelCardEmbedded : null]}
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

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const onPrimaryText =
    theme.mode === "dark" ? "#0A0A0A" : theme.colors.surface;
  return StyleSheet.create({
    block: {
      gap: 10,
    },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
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
    wheelCardEmbedded: {
      backgroundColor: "transparent",
      borderWidth: 0,
      borderRadius: 0,
      paddingHorizontal: 0,
      paddingVertical: 0,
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
    stepperCard: {
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingVertical: 14,
      paddingHorizontal: 14,
    },
    stepperRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    stepperColumn: {
      alignItems: "center",
      gap: 10,
      minWidth: 72,
    },
    stepperButton: {
      width: 34,
      height: 30,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(15, 23, 42, 0.06)",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    stepperButtonPressed: {
      opacity: 0.75,
    },
    stepperButtonText: {
      color: theme.colors.textMuted,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      lineHeight: 18,
    },
    stepperValue: {
      color: theme.colors.textPrimary,
      fontSize: 36,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.2,
      minWidth: 64,
      textAlign: "center",
    },
    stepperColon: {
      color: theme.colors.textPrimary,
      fontSize: 32,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      marginBottom: 2,
    },
    periodToggle: {
      marginLeft: 6,
      borderRadius: 14,
      overflow: "hidden",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : "rgba(15, 23, 42, 0.05)",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    periodOption: {
      paddingVertical: 11,
      paddingHorizontal: 14,
      alignItems: "center",
      justifyContent: "center",
      minWidth: 50,
    },
    periodOptionSelected: {
      backgroundColor: theme.colors.primary,
    },
    periodOptionText: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.4,
    },
    periodOptionTextSelected: {
      color: onPrimaryText,
    },
    presetRow: {
      flexDirection: "row",
      gap: 8,
    },
    presetChip: {
      flex: 1,
      minWidth: 0,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 6,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    presetChipSelected: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.16)"
          : "rgba(255, 111, 34, 0.1)",
    },
    presetChipText: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      textAlign: "center",
    },
    presetChipTextSelected: {
      color: theme.colors.textPrimary,
    },
  });
};
