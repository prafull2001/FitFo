import {
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Image,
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
import { pickStoryPhotoFromSource, type StoryPhotoSource } from "../../lib/pickStoryBackgroundPhoto";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";
import {
  STORY_LAYOUT_HEIGHT,
  STORY_LAYOUT_WIDTH,
} from "../../lib/storyShareLayout";
import WorkoutShareSticker from "./WorkoutShareSticker";

const ORANGE = "#FF6B2C";
const SHEET = "#10151C";
const CARD = "#171C24";
const CARD_SELECTED = "rgba(255, 107, 44, 0.12)";
const BORDER = "#29313C";
const TEXT = "#FFF8F5";
const MUTED = "#939AA6";

export interface ShareCustomizerSelection {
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
    backgroundImageUri: string,
  ) => Promise<void>;
  onPostToProfile?: (backgroundImageUri: string) => void;
}

export function ShareCustomizerModal({
  visible,
  stats,
  isSharing,
  onClose,
  onShare,
  onPostToProfile,
}: ShareCustomizerModalProps) {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const storyCaptureRef = useRef<View>(null);
  const [highlightedSetId, setHighlightedSetId] = useState<string | null>(null);
  const [backgroundImageUri, setBackgroundImageUri] = useState<string | null>(null);
  const [pickingSource, setPickingSource] = useState<StoryPhotoSource | null>(null);

  const isPickingPhoto = pickingSource !== null;

  useEffect(() => {
    if (!visible) {
      return;
    }

    const defaultHighlightSetId =
      stats.highlightSets.find((set) => set.id === stats.topLift?.id)?.id ??
      stats.highlightSets[0]?.id ??
      null;
    setHighlightedSetId(defaultHighlightSetId);
    setBackgroundImageUri(null);
    setPickingSource(null);
  }, [stats, visible]);

  const handlePickPhotoFromSource = async (source: StoryPhotoSource) => {
    if (isSharing || isPickingPhoto) {
      return;
    }

    setPickingSource(source);
    try {
      const uri = await pickStoryPhotoFromSource(source);
      if (uri) {
        setBackgroundImageUri(uri);
      }
    } finally {
      setPickingSource(null);
    }
  };

  const previewScale = Math.min(
    (width - 32) / STORY_LAYOUT_WIDTH,
    (height * 0.48) / STORY_LAYOUT_HEIGHT,
    0.94,
  );
  const previewWidth = STORY_LAYOUT_WIDTH * previewScale;
  const previewHeight = STORY_LAYOUT_HEIGHT * previewScale;
  const previewInsetX = (STORY_LAYOUT_WIDTH - previewWidth) / 2;
  const previewInsetY = (STORY_LAYOUT_HEIGHT - previewHeight) / 2;
  const sheetMaxHeight = Math.min(height * 0.54, 500);

  const handleInstagramShare = () => {
    if (isSharing || isPickingPhoto || !backgroundImageUri) {
      return;
    }

    void onShare(storyCaptureRef, { highlightedSetId }, backgroundImageUri);
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={() => {
        if (!isSharing && !isPickingPhoto) {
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
            { paddingTop: insets.top + 10, paddingBottom: 12 },
          ]}
        >
          <View style={{ width: previewWidth, height: previewHeight, overflow: "hidden" }}>
            {backgroundImageUri ? (
              <Image
                resizeMode="cover"
                source={{ uri: backgroundImageUri }}
                style={StyleSheet.absoluteFillObject}
              />
            ) : (
              <View style={styles.photoPlaceholder} />
            )}
            <View
              pointerEvents="none"
              style={[
                styles.previewScaleWrap,
                {
                  marginLeft: -previewInsetX,
                  marginTop: -previewInsetY,
                  transform: [{ scale: previewScale }],
                },
              ]}
            >
              <WorkoutShareSticker
                highlightedSetId={highlightedSetId}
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
            <Text style={styles.sheetTitle}>CUSTOMIZE</Text>
            <Pressable
              accessibilityLabel="Close story customizer"
              accessibilityRole="button"
              disabled={isSharing || isPickingPhoto}
              hitSlop={8}
              onPress={onClose}
              style={styles.closeButton}
            >
              <Ionicons color={MUTED} name="close" size={20} />
            </Pressable>
          </View>

          <View style={styles.fixedStatsNote}>
            <Ionicons color={MUTED} name="information-circle-outline" size={17} />
            <Text style={styles.fixedStatsText}>Total weight and time are always shown</Text>
          </View>

          <ScrollView
            bounces={false}
            contentContainerStyle={styles.sheetScrollContent}
            showsVerticalScrollIndicator={false}
          >
            {stats.highlightSets.length > 0 ? (
              <View style={styles.highlightSection}>
                <Text style={styles.sectionTitle}>CHOOSE A SET TO DISPLAY</Text>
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
            ) : (
              <Text style={styles.emptySetNote}>No completed sets to feature yet.</Text>
            )}
          </ScrollView>

          {backgroundImageUri ? (
            <View style={styles.destinationActions}>
              <Pressable
                accessibilityLabel="Send story to Instagram"
                accessibilityRole="button"
                disabled={isSharing || isPickingPhoto}
                onPress={handleInstagramShare}
                style={({ pressed }) => [
                  styles.shareButton,
                  pressed && !isSharing ? styles.shareButtonPressed : null,
                  isSharing ? styles.shareButtonDisabled : null,
                ]}
              >
                {isSharing ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <>
                    <Ionicons color="#fff" name="logo-instagram" size={20} />
                    <Text style={styles.shareButtonText}>Send to Instagram</Text>
                  </>
                )}
              </Pressable>

              {onPostToProfile ? (
                <Pressable
                  accessibilityLabel="Post photo to your profile"
                  accessibilityRole="button"
                  disabled={isSharing || isPickingPhoto}
                  onPress={() => onPostToProfile(backgroundImageUri)}
                  style={({ pressed }) => [
                    styles.profileButton,
                    pressed ? styles.profileButtonPressed : null,
                  ]}
                >
                  <Ionicons color={ORANGE} name="create-outline" size={19} />
                  <Text style={styles.profileButtonText}>Post to your profile</Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityLabel="Choose a different story photo"
                accessibilityRole="button"
                disabled={isSharing || isPickingPhoto}
                onPress={() => setBackgroundImageUri(null)}
                style={({ pressed }) => [
                  styles.changePhotoButton,
                  pressed ? styles.changePhotoButtonPressed : null,
                ]}
              >
                <Ionicons color={MUTED} name="camera-outline" size={17} />
                <Text style={styles.changePhotoText}>Change photo</Text>
              </Pressable>
            </View>
          ) : (
            <PhotoSourceActions
              disabled={isSharing}
              pickingSource={pickingSource}
              onPick={(source) => {
                void handlePickPhotoFromSource(source);
              }}
            />
          )}
        </View>

        <View pointerEvents="none" style={styles.offscreenSticker}>
          <WorkoutShareSticker
            ref={storyCaptureRef}
            highlightedSetId={highlightedSetId}
            stats={stats}
          />
        </View>
      </View>
    </Modal>
  );
}

function PhotoSourceActions({
  disabled,
  pickingSource,
  onPick,
}: {
  disabled: boolean;
  pickingSource: StoryPhotoSource | null;
  onPick: (source: StoryPhotoSource) => void;
}) {
  return (
    <View style={styles.photoSourceBlock}>
      <Text style={styles.photoSourceTitle}>Add your pump pic</Text>
      <View style={styles.photoSourceRow}>
        <Pressable
          accessibilityLabel="Take photo"
          accessibilityRole="button"
          disabled={disabled || pickingSource !== null}
          onPress={() => onPick("camera")}
          style={({ pressed }) => [
            styles.photoSourcePrimary,
            pressed && !pickingSource ? styles.shareButtonPressed : null,
            pickingSource ? styles.shareButtonDisabled : null,
          ]}
        >
          {pickingSource === "camera" ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <>
              <Ionicons color="#fff" name="camera-outline" size={20} />
              <Text style={styles.shareButtonText}>Take photo</Text>
            </>
          )}
        </Pressable>
        <Pressable
          accessibilityLabel="Choose from library"
          accessibilityRole="button"
          disabled={disabled || pickingSource !== null}
          onPress={() => onPick("library")}
          style={({ pressed }) => [
            styles.photoSourceSecondary,
            pressed && !pickingSource ? styles.photoSourceSecondaryPressed : null,
            pickingSource ? styles.shareButtonDisabled : null,
          ]}
        >
          {pickingSource === "library" ? (
            <ActivityIndicator color={ORANGE} size="small" />
          ) : (
            <>
              <Ionicons color={ORANGE} name="images-outline" size={20} />
              <Text style={styles.photoSourceSecondaryText}>Choose from library</Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function HighlightRow({
  active,
  detail,
  label,
  onPress,
}: {
  active: boolean;
  detail: string;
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
        <Text numberOfLines={1} style={styles.highlightDetail}>
          {detail}
        </Text>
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
    alignItems: "center",
    justifyContent: "center",
  },
  photoPlaceholder: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#15191F",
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
  fixedStatsNote: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  fixedStatsText: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 14,
    color: MUTED,
  },
  sheetScrollContent: {
    gap: 12,
    paddingBottom: 2,
  },
  highlightSection: {
    gap: 10,
  },
  sectionTitle: {
    marginTop: 2,
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 2.5,
    color: MUTED,
  },
  highlightRow: {
    minHeight: 72,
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
    fontFamily: F.semiBold,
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
    width: 30,
    height: 30,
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
  emptySetNote: {
    fontFamily: F.medium,
    fontSize: 14,
    color: MUTED,
    textAlign: "center",
    paddingVertical: 8,
  },
  photoSourceBlock: {
    gap: 12,
  },
  photoSourceTitle: {
    fontFamily: F.semiBold,
    fontSize: 16,
    color: TEXT,
    textAlign: "center",
  },
  photoSourceRow: {
    gap: 10,
  },
  photoSourcePrimary: {
    minHeight: 54,
    borderRadius: 18,
    backgroundColor: ORANGE,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
  },
  photoSourceSecondary: {
    minHeight: 54,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: BORDER,
    backgroundColor: CARD,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
  },
  photoSourceSecondaryPressed: {
    opacity: 0.84,
  },
  photoSourceSecondaryText: {
    fontFamily: F.bold,
    fontSize: 16,
    color: TEXT,
  },
  shareButton: {
    minHeight: 54,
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
  destinationActions: {
    gap: 10,
  },
  profileButton: {
    minHeight: 50,
    borderRadius: 17,
    borderWidth: 1.5,
    borderColor: ORANGE,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  profileButtonPressed: {
    opacity: 0.78,
  },
  profileButtonText: {
    fontFamily: F.bold,
    fontSize: 16,
    color: ORANGE,
  },
  changePhotoButton: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  changePhotoButtonPressed: {
    opacity: 0.72,
  },
  changePhotoText: {
    fontFamily: F.medium,
    fontSize: 14,
    color: MUTED,
  },
  offscreenSticker: {
    position: "absolute",
    left: -5000,
    top: 0,
  },
});
