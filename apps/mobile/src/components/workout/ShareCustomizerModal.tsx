import {
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  getDefaultShareMetricKey,
  getWorkoutShareMetricOptions,
  type ShareMetricKey,
  type ShareMetricOption,
  type UnlockedShareMetricKey,
  type WorkoutShareStats,
} from "../../lib/workoutShareStats";
import {
  STORY_LAYOUT_HEIGHT,
  STORY_LAYOUT_WIDTH,
} from "../../lib/storyShareLayout";
import WorkoutStoryShareCanvas from "./WorkoutStoryShareCanvas";

const ORANGE = "#FF6B2C";
const SHEET = "#10151C";
const CARD = "#171C24";
const CARD_SELECTED = "rgba(255, 107, 44, 0.12)";
const BORDER = "#29313C";
const TEXT = "#FFF8F5";
const MUTED = "#939AA6";

const METRIC_ICONS: Record<ShareMetricKey, keyof typeof Ionicons.glyphMap> = {
  volume: "barbell-outline",
  duration: "time-outline",
  calories: "flame-outline",
  prs: "trophy-outline",
  sets: "checkbox-outline",
  bpm: "heart-outline",
};

export interface ShareCustomizerSelection {
  selectedMetricKeys: UnlockedShareMetricKey[];
  heroMetricKey: UnlockedShareMetricKey | null;
  highlightedSetId: string | null;
}

interface ShareCustomizerModalProps {
  visible: boolean;
  stats: WorkoutShareStats;
  isSharing: boolean;
  onClose: () => void;
  onShare: (
    captureRef: RefObject<View | null>,
    selection: ShareCustomizerSelection,
  ) => Promise<void>;
}

function isUnlockedMetricKey(key: ShareMetricKey): key is UnlockedShareMetricKey {
  return key !== "bpm";
}

export function ShareCustomizerModal({
  visible,
  stats,
  isSharing,
  onClose,
  onShare,
}: ShareCustomizerModalProps) {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const storyCaptureRef = useRef<View>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [bpmFlash, setBpmFlash] = useState(false);
  const [selectedMetricKeys, setSelectedMetricKeys] = useState<UnlockedShareMetricKey[]>([]);
  const [heroMetricKey, setHeroMetricKey] = useState<UnlockedShareMetricKey | null>(null);
  const [highlightedSetId, setHighlightedSetId] = useState<string | null>(null);

  const metricOptions = useMemo(() => getWorkoutShareMetricOptions(stats), [stats]);

  useEffect(() => {
    if (!visible) {
      return;
    }

    const defaultMetric = getDefaultShareMetricKey(stats);
    const defaultHighlightSetId =
      stats.highlightSets.find((set) => set.id === stats.topLift?.id)?.id ??
      stats.highlightSets[0]?.id ??
      null;
    setSelectedMetricKeys([defaultMetric]);
    setHeroMetricKey(defaultMetric);
    setHighlightedSetId(defaultHighlightSetId);
    setBpmFlash(false);
  }, [stats, visible]);

  useEffect(
    () => () => {
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current);
      }
    },
    [],
  );

  const previewScale = Math.min(
    (width - 48) / STORY_LAYOUT_WIDTH,
    (height * 0.43) / STORY_LAYOUT_HEIGHT,
    0.88,
  );
  const previewWidth = STORY_LAYOUT_WIDTH * previewScale;
  const previewHeight = STORY_LAYOUT_HEIGHT * previewScale;
  const previewInsetX = (STORY_LAYOUT_WIDTH - previewWidth) / 2;
  const previewInsetY = (STORY_LAYOUT_HEIGHT - previewHeight) / 2;
  const sheetMaxHeight = Math.min(height * 0.62, 560);
  const shareDisabled = selectedMetricKeys.length === 0 || isSharing;

  const flashBpmPill = () => {
    setBpmFlash(true);
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = setTimeout(() => {
      setBpmFlash(false);
      flashTimerRef.current = null;
    }, 1600);
  };

  const toggleMetric = (option: ShareMetricOption) => {
    if (option.locked || option.key === "bpm") {
      flashBpmPill();
      return;
    }

    if (!option.available || !isUnlockedMetricKey(option.key)) {
      return;
    }

    const key = option.key;
    setSelectedMetricKeys((current) => {
      if (current.includes(key)) {
        const next = current.filter((item) => item !== key);
        setHeroMetricKey((hero) => (hero === key ? next[0] ?? null : hero));
        return next;
      }

      setHeroMetricKey(key);
      return [...current, key];
    });
  };

  const handleShare = () => {
    if (shareDisabled) {
      return;
    }

    void onShare(storyCaptureRef, {
      selectedMetricKeys,
      heroMetricKey,
      highlightedSetId,
    });
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={() => {
        if (!isSharing) {
          onClose();
        }
      }}
      transparent
      visible={visible}
    >
      <View style={styles.root}>
        <View
          style={[
            styles.previewArea,
            { paddingTop: insets.top + 12, paddingBottom: 14 },
          ]}
        >
          <View style={{ width: previewWidth, height: previewHeight, overflow: "hidden" }}>
            <View
              style={[
                styles.previewScaleWrap,
                {
                  marginLeft: -previewInsetX,
                  marginTop: -previewInsetY,
                  transform: [{ scale: previewScale }],
                },
              ]}
            >
              <WorkoutStoryShareCanvas
                highlightedSetId={highlightedSetId}
                heroMetricKey={heroMetricKey}
                selectedMetricKeys={selectedMetricKeys}
                stats={stats}
              />
            </View>
          </View>
        </View>

        <View
          style={[
            styles.sheet,
            {
              maxHeight: sheetMaxHeight,
              paddingBottom: insets.bottom > 0 ? insets.bottom + 14 : 18,
            },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>WHAT TO SHARE</Text>
            <Pressable
              accessibilityLabel="Close story customizer"
              accessibilityRole="button"
              disabled={isSharing}
              hitSlop={8}
              onPress={onClose}
              style={styles.closeButton}
            >
              <Ionicons color={MUTED} name="close" size={20} />
            </Pressable>
          </View>

          <ScrollView
            bounces={false}
            contentContainerStyle={styles.sheetScrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.metricGrid}>
              {metricOptions.map((option) => {
                const selected =
                  isUnlockedMetricKey(option.key) &&
                  selectedMetricKeys.includes(option.key);
                const locked = Boolean(option.locked);
                const unavailable = !option.available && !locked;

                return (
                  <Pressable
                    key={option.key}
                    accessibilityRole={locked ? "button" : "checkbox"}
                    accessibilityState={{
                      checked: selected,
                      disabled: unavailable,
                    }}
                    disabled={unavailable}
                    onPress={() => toggleMetric(option)}
                    style={({ pressed }) => [
                      styles.metricCard,
                      selected ? styles.metricCardSelected : null,
                      locked ? styles.metricCardLocked : null,
                      unavailable ? styles.metricCardUnavailable : null,
                      pressed && !unavailable ? styles.metricCardPressed : null,
                    ]}
                  >
                    <View style={styles.metricCardTop}>
                      <View
                        style={[
                          styles.metricIcon,
                          selected ? styles.metricIconSelected : null,
                          locked || unavailable ? styles.metricIconMuted : null,
                        ]}
                      >
                        <Ionicons
                          color={selected ? ORANGE : locked || unavailable ? MUTED : TEXT}
                          name={METRIC_ICONS[option.key]}
                          size={20}
                        />
                      </View>

                      {locked ? (
                        <Ionicons color={MUTED} name="lock-closed" size={17} />
                      ) : (
                        <View
                          style={[
                            styles.checkCircle,
                            selected ? styles.checkCircleSelected : null,
                          ]}
                        >
                          {selected ? (
                            <Ionicons color="#11151B" name="checkmark" size={14} />
                          ) : null}
                        </View>
                      )}
                    </View>

                    {locked ? (
                      <View
                        style={[
                          styles.comingSoonPill,
                          bpmFlash ? styles.comingSoonPillFlash : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.comingSoonText,
                            bpmFlash ? styles.comingSoonTextFlash : null,
                          ]}
                        >
                          COMING SOON
                        </Text>
                      </View>
                    ) : null}

                    <Text
                      numberOfLines={1}
                      style={[
                        styles.metricValue,
                        locked || unavailable ? styles.metricValueMuted : null,
                      ]}
                    >
                      {option.value}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.metricLabel,
                        locked || unavailable ? styles.metricLabelMuted : null,
                      ]}
                    >
                      {option.pickerLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {stats.highlightSets.length > 0 ? (
              <View style={styles.highlightSection}>
                <Text style={styles.sectionTitle}>HIGHLIGHT A SET</Text>
                <HighlightRow
                  active={highlightedSetId == null}
                  detail={null}
                  label="None"
                  onPress={() => setHighlightedSetId(null)}
                />
                {stats.highlightSets.map((set) => (
                  <HighlightRow
                    key={set.id}
                    active={highlightedSetId === set.id}
                    detail={set.valueLabel}
                    label={set.exerciseName}
                    onPress={() => setHighlightedSetId(set.id)}
                  />
                ))}
              </View>
            ) : null}
          </ScrollView>

          <Pressable
            accessibilityLabel="Share story"
            accessibilityRole="button"
            disabled={shareDisabled}
            onPress={handleShare}
            style={({ pressed }) => [
              styles.shareButton,
              pressed && !shareDisabled ? styles.shareButtonPressed : null,
              shareDisabled ? styles.shareButtonDisabled : null,
            ]}
          >
            {isSharing ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <>
                <Ionicons color="#fff" name="logo-instagram" size={20} />
                <Text style={styles.shareButtonText}>Share story</Text>
              </>
            )}
          </Pressable>
        </View>

        <View pointerEvents="none" style={styles.offscreenStory}>
          <WorkoutStoryShareCanvas
            ref={storyCaptureRef}
            highlightedSetId={highlightedSetId}
            heroMetricKey={heroMetricKey}
            selectedMetricKeys={selectedMetricKeys}
            stats={stats}
          />
        </View>
      </View>
    </Modal>
  );
}

function HighlightRow({
  active,
  detail,
  label,
  onPress,
}: {
  active: boolean;
  detail: string | null;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.highlightRow,
        active ? styles.highlightRowActive : null,
        pressed ? styles.highlightRowPressed : null,
      ]}
    >
      <View style={styles.highlightTextBlock}>
        <Text numberOfLines={1} style={styles.highlightLabel}>
          {label}
        </Text>
        {detail ? (
          <Text numberOfLines={1} style={styles.highlightDetail}>
            {detail}
          </Text>
        ) : null}
      </View>
      <View style={[styles.highlightRadio, active ? styles.highlightRadioActive : null]}>
        {active ? <Ionicons color="#11151B" name="checkmark" size={15} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#000",
  },
  previewArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  previewScaleWrap: {
    width: STORY_LAYOUT_WIDTH,
    height: STORY_LAYOUT_HEIGHT,
  },
  sheet: {
    width: "100%",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: SHEET,
    borderTopWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    paddingHorizontal: 24,
    paddingTop: 16,
    gap: 14,
  },
  handle: {
    alignSelf: "center",
    width: 56,
    height: 5,
    borderRadius: 999,
    backgroundColor: "#3B414C",
  },
  sheetHeader: {
    minHeight: 28,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sheetTitle: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 3,
    color: MUTED,
  },
  closeButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetScrollContent: {
    gap: 22,
    paddingBottom: 2,
  },
  metricGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
  },
  metricCard: {
    width: "47%",
    flexGrow: 1,
    minHeight: 132,
    borderRadius: 18,
    borderWidth: 1.4,
    borderColor: BORDER,
    backgroundColor: CARD,
    paddingHorizontal: 16,
    paddingVertical: 14,
    justifyContent: "space-between",
  },
  metricCardSelected: {
    borderColor: ORANGE,
    backgroundColor: CARD_SELECTED,
  },
  metricCardLocked: {
    opacity: 0.62,
  },
  metricCardUnavailable: {
    opacity: 0.42,
  },
  metricCardPressed: {
    opacity: 0.82,
  },
  metricCardTop: {
    minHeight: 28,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  metricIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.05)",
  },
  metricIconSelected: {
    backgroundColor: "rgba(255, 107, 44, 0.14)",
  },
  metricIconMuted: {
    backgroundColor: "rgba(255, 255, 255, 0.04)",
  },
  checkCircle: {
    width: 28,
    height: 28,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: "#3D4552",
    alignItems: "center",
    justifyContent: "center",
  },
  checkCircleSelected: {
    borderColor: ORANGE,
    backgroundColor: ORANGE,
  },
  metricValue: {
    marginTop: 10,
    fontFamily: F.black,
    fontSize: 25,
    lineHeight: 30,
    color: TEXT,
  },
  metricValueMuted: {
    color: MUTED,
  },
  metricLabel: {
    fontFamily: F.medium,
    fontSize: 15,
    color: MUTED,
  },
  metricLabelMuted: {
    color: "#787F8C",
  },
  comingSoonPill: {
    position: "absolute",
    top: 14,
    left: 40,
    maxWidth: 116,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  comingSoonPillFlash: {
    backgroundColor: ORANGE,
  },
  comingSoonText: {
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 1.3,
    color: "#A3AAB6",
  },
  comingSoonTextFlash: {
    color: "#fff",
  },
  highlightSection: {
    gap: 10,
  },
  sectionTitle: {
    marginTop: 2,
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 3,
    color: MUTED,
  },
  highlightRow: {
    minHeight: 66,
    borderRadius: 16,
    borderWidth: 1.4,
    borderColor: BORDER,
    backgroundColor: CARD,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  highlightRowActive: {
    borderColor: ORANGE,
    backgroundColor: CARD_SELECTED,
  },
  highlightRowPressed: {
    opacity: 0.84,
  },
  highlightTextBlock: {
    flex: 1,
    gap: 3,
  },
  highlightLabel: {
    fontFamily: F.bold,
    fontSize: 17,
    lineHeight: 22,
    color: TEXT,
  },
  highlightDetail: {
    fontFamily: F.medium,
    fontSize: 14,
    color: MUTED,
  },
  highlightRadio: {
    width: 28,
    height: 28,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: "#3D4552",
    alignItems: "center",
    justifyContent: "center",
  },
  highlightRadioActive: {
    borderColor: ORANGE,
    backgroundColor: ORANGE,
  },
  shareButton: {
    minHeight: 52,
    borderRadius: 18,
    backgroundColor: ORANGE,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
  },
  shareButtonPressed: {
    opacity: 0.9,
  },
  shareButtonDisabled: {
    opacity: 0.5,
  },
  shareButtonText: {
    fontFamily: F.bold,
    fontSize: 16,
    color: "#fff",
  },
  offscreenStory: {
    position: "absolute",
    left: -5000,
    top: 0,
  },
});
