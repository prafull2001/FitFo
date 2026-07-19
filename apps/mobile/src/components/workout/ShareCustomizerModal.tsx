import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  copyWorkoutShareText,
  downloadShareCardImage,
  shareCardImage,
} from "../../lib/workoutShareActions";
import {
  isInstagramStoriesShareAvailable,
  shareCardViewToInstagramStories,
} from "../../lib/shareToInstagramStories";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";
import {
  getDefaultVisibleFields,
  WORKOUT_SHARE_CARD_HEIGHT,
  WORKOUT_SHARE_CARD_WIDTH,
  WORKOUT_SHARE_TEMPLATES,
  type ShareFieldId,
  type ShareTemplateId,
} from "../../lib/workoutShareTemplates";
import { FitFoModal, useScreenInsets } from "../../lib/appInsets";
import { pickShareCardPhoto } from "../../lib/pickShareCardPhoto";
import type { ActiveExercisePreview } from "../../types";
import {
  createEmptyShareCustomization,
  type ShareCardCustomization,
} from "../../lib/workoutShareEditor";
import { ShareCardEditorModal } from "./ShareCardEditorModal";
import WorkoutShareCard from "./WorkoutShareCard";

const ORANGE = "#FF6B2C";
const MUTED = "#939AA6";
const TEXT = "#FFF8F5";
const CARD_GAP = 16;

const CARD_BACKGROUNDS = ["#080808", "#151515", "#1E1E1E", "#111111", "#1A1410"] as const;

export interface ShareCustomizerSelection {
  templateId: ShareTemplateId;
  visibleFields: ShareFieldId[];
  highlightedSetId: string | null;
  backgroundColor: string;
  backgroundImageUri: string | null;
  overlayImageUri: string | null;
  customization: ShareCardCustomization;
}

interface ShareCustomizerModalProps {
  visible: boolean;
  stats: WorkoutShareStats;
  exercises: readonly ActiveExercisePreview[];
  username?: string | null;
  isPro: boolean;
  isSharing: boolean;
  onClose: () => void;
  onPromptUpgrade: () => void;
  onShare: (
    captureRef: RefObject<View | null>,
    selection: ShareCustomizerSelection,
  ) => Promise<void>;
}

export function ShareCustomizerModal({
  visible,
  stats,
  exercises,
  username = null,
  isPro,
  isSharing,
  onClose,
  onPromptUpgrade,
  onShare,
}: ShareCustomizerModalProps) {
  const insets = useScreenInsets();
  const { width, height } = useWindowDimensions();
  const carouselRef = useRef<FlatList<(typeof WORKOUT_SHARE_TEMPLATES)[number]>>(null);
  const captureRefs = useRef<Record<ShareTemplateId, View | null>>({
    "classic-stats": null,
    "exercise-list": null,
    "muscle-focus": null,
    "body-map": null,
    "stats-grid": null,
  });

  const [activeIndex, setActiveIndex] = useState(0);
  const [backgroundIndex, setBackgroundIndex] = useState(0);
  const [backgroundImageUri, setBackgroundImageUri] = useState<string | null>(null);
  const [overlayImageUri, setOverlayImageUri] = useState<string | null>(null);
  const [highlightedSetId, setHighlightedSetId] = useState<string | null>(null);
  const [fieldConfigByTemplate, setFieldConfigByTemplate] = useState<
    Partial<Record<ShareTemplateId, ShareFieldId[]>>
  >({});
  const [customizationByTemplate, setCustomizationByTemplate] = useState<
    Partial<Record<ShareTemplateId, ShareCardCustomization>>
  >({});
  const [editorVisible, setEditorVisible] = useState(false);
  const [localSharing, setLocalSharing] = useState(false);

  const instagramShareAvailable = isInstagramStoriesShareAvailable();
  // Fit the 9:16 story canvas into the share sheet without clipping.
  const maxPreviewWidth = width - 48;
  const maxPreviewHeight = height * 0.52;
  const cardScale = Math.min(
    maxPreviewWidth / WORKOUT_SHARE_CARD_WIDTH,
    maxPreviewHeight / WORKOUT_SHARE_CARD_HEIGHT,
  );
  const cardWidth = WORKOUT_SHARE_CARD_WIDTH * cardScale;
  const cardHeight = WORKOUT_SHARE_CARD_HEIGHT * cardScale;
  const snapInterval = cardWidth + CARD_GAP;

  const activeTemplate = WORKOUT_SHARE_TEMPLATES[activeIndex] ?? WORKOUT_SHARE_TEMPLATES[0];
  const activeTemplateId = activeTemplate.id;
  const isLocked = activeTemplate.isPro && !isPro;
  const backgroundColor = CARD_BACKGROUNDS[backgroundIndex % CARD_BACKGROUNDS.length];

  const visibleFields = useMemo(() => {
    return fieldConfigByTemplate[activeTemplateId] ?? getDefaultVisibleFields(activeTemplateId);
  }, [activeTemplateId, fieldConfigByTemplate]);

  const activeCustomization = useMemo(
    () => customizationByTemplate[activeTemplateId] ?? createEmptyShareCustomization(),
    [activeTemplateId, customizationByTemplate],
  );

  useEffect(() => {
    if (!visible) {
      return;
    }

    const defaultHighlightSetId =
      stats.highlightSets.find((set) => set.id === stats.topLift?.id)?.id ??
      stats.highlightSets[0]?.id ??
      null;
    setHighlightedSetId(defaultHighlightSetId);
    setActiveIndex(0);
    setBackgroundIndex(0);
    setBackgroundImageUri(null);
    setOverlayImageUri(null);
    setEditorVisible(false);
    setLocalSharing(false);
    carouselRef.current?.scrollToOffset({ animated: false, offset: 0 });
  }, [stats, visible]);

  const getSelection = useCallback(
    (templateId: ShareTemplateId): ShareCustomizerSelection => ({
      templateId,
      visibleFields: fieldConfigByTemplate[templateId] ?? getDefaultVisibleFields(templateId),
      highlightedSetId,
      backgroundColor,
      backgroundImageUri,
      overlayImageUri,
      customization: customizationByTemplate[templateId] ?? createEmptyShareCustomization(),
    }),
    [
      backgroundColor,
      backgroundImageUri,
      customizationByTemplate,
      fieldConfigByTemplate,
      highlightedSetId,
      overlayImageUri,
    ],
  );

  const hasPhoto = Boolean(backgroundImageUri || overlayImageUri);

  const handlePickPhoto = async (options?: {
    preferredTarget?: "background" | "overlay";
    preferredSource?: "camera" | "library";
  }) => {
    if (isLocked) {
      runLockedAction();
      return;
    }

    const result = await pickShareCardPhoto({
      hasPhoto,
      preferredTarget: options?.preferredTarget,
      preferredSource: options?.preferredSource,
    });
    if (!result) {
      return;
    }
    if (result.action === "remove") {
      setBackgroundImageUri(null);
      setOverlayImageUri(null);
      return;
    }
    if (result.action === "solid") {
      setBackgroundImageUri(null);
      setOverlayImageUri(null);
      setBackgroundIndex((current) => (current + 1) % CARD_BACKGROUNDS.length);
      return;
    }
    if (result.target === "background") {
      setBackgroundImageUri(result.uri);
      return;
    }
    setOverlayImageUri(result.uri);
  };

  const getCaptureRef = (templateId: ShareTemplateId): RefObject<View | null> => ({
    get current() {
      return captureRefs.current[templateId];
    },
    set current(value) {
      captureRefs.current[templateId] = value;
    },
  });

  const runLockedAction = () => {
    onPromptUpgrade();
  };

  const handleOpenEditor = (index: number) => {
    const template = WORKOUT_SHARE_TEMPLATES[index];
    if (!template) {
      return;
    }
    const locked = template.isPro && !isPro;
    if (!isPro || locked) {
      runLockedAction();
      return;
    }
    setActiveIndex(index);
    setEditorVisible(true);
  };

  const handleSaveEditor = (
    customization: ShareCardCustomization,
    nextVisibleFields: ShareFieldId[],
  ) => {
    setCustomizationByTemplate((current) => ({
      ...current,
      [activeTemplateId]: customization,
    }));
    setFieldConfigByTemplate((current) => ({
      ...current,
      [activeTemplateId]: nextVisibleFields,
    }));
  };

  const handleInstagramShare = async () => {
    if (isLocked) {
      runLockedAction();
      return;
    }
    if (isSharing || localSharing || !instagramShareAvailable) {
      return;
    }

    setLocalSharing(true);
    await onShare(getCaptureRef(activeTemplateId), getSelection(activeTemplateId));
    setLocalSharing(false);
  };

  const handleMoreShare = async () => {
    if (isLocked) {
      runLockedAction();
      return;
    }
    setLocalSharing(true);
    const result = await shareCardImage(getCaptureRef(activeTemplateId));
    setLocalSharing(false);
    if (!result.ok) {
      Alert.alert("Could not share", result.message);
    }
  };

  const handleDownload = async () => {
    if (isLocked) {
      runLockedAction();
      return;
    }
    setLocalSharing(true);
    const result = await downloadShareCardImage(getCaptureRef(activeTemplateId));
    setLocalSharing(false);
    if (!result.ok) {
      Alert.alert("Could not save", result.message);
    }
  };

  const handleCopyText = async () => {
    if (isLocked) {
      runLockedAction();
      return;
    }
    const result = await copyWorkoutShareText(stats, username);
    if (!result.ok) {
      Alert.alert("Could not copy", result.message);
    }
  };

  const busy = isSharing || localSharing;

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      visible={visible}
    >
      <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
        <View style={styles.header}>
          <View style={styles.headerSide} />
          <Text style={styles.headerTitle}>Share</Text>
          <Pressable
            accessibilityLabel="Close share screen"
            disabled={busy}
            hitSlop={8}
            onPress={onClose}
            style={styles.headerSide}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </View>

        <View style={styles.carouselArea}>
          <FlatList
            ref={carouselRef}
            contentContainerStyle={[
              styles.carouselContent,
              { paddingHorizontal: (width - cardWidth) / 2 },
            ]}
            data={[...WORKOUT_SHARE_TEMPLATES]}
            decelerationRate="fast"
            getItemLayout={(_, index) => ({
              index,
              length: snapInterval,
              offset: snapInterval * index,
            })}
            horizontal
            keyExtractor={(item) => item.id}
            onMomentumScrollEnd={(event) => {
              const index = Math.round(event.nativeEvent.contentOffset.x / snapInterval);
              setActiveIndex(Math.max(0, Math.min(index, WORKOUT_SHARE_TEMPLATES.length - 1)));
            }}
            pagingEnabled={false}
            renderItem={({ item, index }) => {
              const templateFields =
                fieldConfigByTemplate[item.id] ?? getDefaultVisibleFields(item.id);
              const templateCustomization =
                customizationByTemplate[item.id] ?? createEmptyShareCustomization();
              const locked = item.isPro && !isPro;
              const scaleOffsetX = (WORKOUT_SHARE_CARD_WIDTH * (1 - cardScale)) / 2;
              const scaleOffsetY = (WORKOUT_SHARE_CARD_HEIGHT * (1 - cardScale)) / 2;

              return (
                <View style={[styles.carouselItem, { width: snapInterval }]}>
                  <View style={[styles.cardFrame, { height: cardHeight, width: cardWidth }]}>
                    <View
                      style={[
                        styles.cardScaleWrap,
                        {
                          transform: [
                            { translateX: -scaleOffsetX },
                            { translateY: -scaleOffsetY },
                            { scale: cardScale },
                          ],
                        },
                      ]}
                    >
                      <WorkoutShareCard
                        backgroundColor={backgroundColor}
                        backgroundImageUri={backgroundImageUri}
                        customization={templateCustomization}
                        exercises={exercises}
                        highlightedSetId={highlightedSetId}
                        overlayImageUri={overlayImageUri}
                        stats={stats}
                        templateId={item.id}
                        username={username}
                        visibleFields={templateFields}
                      />
                    </View>

                    {locked ? (
                      <Pressable
                        accessibilityLabel="Unlock Pro share styles"
                        onPress={runLockedAction}
                        style={styles.lockOverlay}
                      >
                        <View style={styles.lockBadge}>
                          <Ionicons color={ORANGE} name="lock-closed" size={28} />
                        </View>
                      </Pressable>
                    ) : null}

                    <Pressable
                      accessibilityLabel="Edit share card"
                      hitSlop={8}
                      onPress={() => handleOpenEditor(index)}
                      style={styles.cardEditButton}
                    >
                      <Ionicons color="rgba(255,248,245,0.92)" name="pencil" size={14} />
                    </Pressable>

                    {!hasPhoto && !locked ? (
                      <Pressable
                        accessibilityLabel="Add gym photo to share card"
                        onPress={() => {
                          void handlePickPhoto();
                        }}
                        style={styles.cardPhotoPrompt}
                      >
                        <Ionicons color={ORANGE} name="camera" size={18} />
                        <Text style={styles.cardPhotoPromptTitle}>Add gym photo</Text>
                        <Text style={styles.cardPhotoPromptBody}>
                          Background or on the card
                        </Text>
                      </Pressable>
                    ) : null}

                    {hasPhoto && !locked ? (
                      <Pressable
                        accessibilityLabel="Change gym photo"
                        hitSlop={8}
                        onPress={() => {
                          void handlePickPhoto();
                        }}
                        style={styles.cardPhotoBadge}
                      >
                        <Ionicons color="#fff" name="camera" size={12} />
                        <Text style={styles.cardPhotoBadgeText}>Photo</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            }}
            showsHorizontalScrollIndicator={false}
            snapToInterval={snapInterval}
          />
        </View>

        <View style={styles.dotsRow}>
          {WORKOUT_SHARE_TEMPLATES.map((template, index) => (
            <View
              key={template.id}
              style={[
                styles.dot,
                index === activeIndex ? styles.dotActive : null,
                template.isPro ? styles.dotPro : null,
              ]}
            />
          ))}
        </View>

        <View style={styles.photoActionsRow}>
          <Pressable
            accessibilityLabel="Take photo for card background"
            disabled={busy}
            onPress={() => {
              void handlePickPhoto({
                preferredTarget: "background",
                preferredSource: "camera",
              });
            }}
            style={({ pressed }) => [
              styles.photoActionPrimary,
              pressed && !busy ? styles.photoActionPressed : null,
              isLocked ? styles.photoActionLocked : null,
            ]}
          >
            <Ionicons color="#fff" name="camera" size={18} />
            <View style={styles.photoActionCopy}>
              <Text style={styles.photoActionTitle}>Take photo</Text>
              <Text style={styles.photoActionSubtitle}>Card background</Text>
            </View>
          </Pressable>
          <Pressable
            accessibilityLabel="Add photo on card"
            disabled={busy}
            onPress={() => {
              void handlePickPhoto({
                preferredTarget: "overlay",
                preferredSource: "camera",
              });
            }}
            style={({ pressed }) => [
              styles.photoActionSecondary,
              pressed && !busy ? styles.photoActionPressed : null,
              isLocked ? styles.photoActionLocked : null,
            ]}
          >
            <Ionicons color={ORANGE} name="image-outline" size={18} />
            <View style={styles.photoActionCopy}>
              <Text style={styles.photoActionTitleDark}>On card</Text>
              <Text style={styles.photoActionSubtitleDark}>Pump pic inset</Text>
            </View>
          </Pressable>
        </View>

        <Text style={styles.shareHint}>
          Share workout · Tag <Text style={styles.shareHintAccent}>@fitfo.app</Text>
        </Text>

        <View style={[styles.actionsRow, { paddingBottom: insets.bottom + 16 }]}>
          <ShareActionButton
            disabled={busy}
            icon="color-palette-outline"
            label="Color"
            onPress={() => {
              if (isLocked) {
                runLockedAction();
                return;
              }
              setBackgroundImageUri(null);
              setOverlayImageUri(null);
              setBackgroundIndex((current) => (current + 1) % CARD_BACKGROUNDS.length);
            }}
          />
          <ShareActionButton
            disabled={busy || !instagramShareAvailable}
            icon="logo-instagram"
            label="Stories"
            onPress={() => {
              void handleInstagramShare();
            }}
          />
          <ShareActionButton
            disabled={busy}
            icon="share-outline"
            label="More"
            onPress={() => {
              void handleMoreShare();
            }}
          />
          <ShareActionButton
            disabled={busy}
            icon="download-outline"
            label="Download"
            onPress={() => {
              void handleDownload();
            }}
          />
          <ShareActionButton
            disabled={busy}
            icon="copy-outline"
            label="Copy text"
            onPress={() => {
              void handleCopyText();
            }}
          />
        </View>

        {busy ? (
          <View style={styles.busyOverlay}>
            <ActivityIndicator color="#fff" size="small" />
          </View>
        ) : null}

        <View pointerEvents="none" style={styles.offscreenCapture}>
          <WorkoutShareCard
            ref={(node) => {
              captureRefs.current[activeTemplateId] = node;
            }}
            backgroundColor={backgroundColor}
            backgroundImageUri={backgroundImageUri}
            customization={activeCustomization}
            exercises={exercises}
            highlightedSetId={highlightedSetId}
            overlayImageUri={overlayImageUri}
            stats={stats}
            templateId={activeTemplateId}
            username={username}
            visibleFields={visibleFields}
          />
        </View>
      </View>

      <ShareCardEditorModal
        backgroundColor={backgroundColor}
        backgroundImageUri={backgroundImageUri}
        customization={activeCustomization}
        exercises={exercises}
        onClose={() => setEditorVisible(false)}
        onSave={handleSaveEditor}
        overlayImageUri={overlayImageUri}
        stats={stats}
        templateId={activeTemplateId}
        username={username}
        visible={editorVisible}
        visibleFields={visibleFields}
      />
    </FitFoModal>
  );
}

function ShareActionButton({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        pressed && !disabled ? styles.actionButtonPressed : null,
        disabled ? styles.actionButtonDisabled : null,
      ]}
    >
      <View style={styles.actionIconShell}>
        <Ionicons color={TEXT} name={icon} size={20} />
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#ECEFF3",
  },
  header: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
  },
  headerSide: {
    minWidth: 72,
    alignItems: "flex-end",
  },
  headerTitle: {
    fontFamily: F.bold,
    fontSize: 17,
    color: "#11151B",
  },
  cancelText: {
    fontFamily: F.medium,
    fontSize: 16,
    color: "#4B5563",
  },
  carouselArea: {
    flex: 1,
    justifyContent: "center",
  },
  carouselContent: {
    alignItems: "center",
  },
  carouselItem: {
    alignItems: "center",
    justifyContent: "center",
  },
  cardFrame: {
    // Soft preview frame only — the exported story canvas itself is square.
    borderRadius: 18,
    overflow: "hidden",
    position: "relative",
  },
  cardScaleWrap: {
    width: WORKOUT_SHARE_CARD_WIDTH,
    height: WORKOUT_SHARE_CARD_HEIGHT,
  },
  cardEditButton: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.42)",
    zIndex: 4,
  },
  cardPhotoPrompt: {
    position: "absolute",
    left: 14,
    right: 14,
    bottom: 16,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "rgba(255, 111, 34, 0.55)",
    borderStyle: "dashed",
    backgroundColor: "rgba(0, 0, 0, 0.58)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
    zIndex: 3,
  },
  cardPhotoPromptTitle: {
    fontFamily: F.bold,
    fontSize: 14,
    color: TEXT,
    marginTop: 2,
  },
  cardPhotoPromptBody: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "rgba(255,248,245,0.78)",
    textAlign: "center",
  },
  cardPhotoBadge: {
    position: "absolute",
    top: 10,
    left: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(255, 111, 34, 0.88)",
    zIndex: 4,
  },
  cardPhotoBadgeText: {
    fontFamily: F.bold,
    fontSize: 11,
    color: "#fff",
  },
  photoActionsRow: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 18,
    marginBottom: 10,
  },
  photoActionPrimary: {
    flex: 1,
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: ORANGE,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  photoActionSecondary: {
    flex: 1,
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: "#fff",
    borderWidth: 1.5,
    borderColor: "rgba(255, 111, 34, 0.45)",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  photoActionCopy: {
    flex: 1,
    gap: 1,
  },
  photoActionTitle: {
    fontFamily: F.bold,
    fontSize: 14,
    color: "#fff",
  },
  photoActionSubtitle: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "rgba(255,255,255,0.86)",
  },
  photoActionTitleDark: {
    fontFamily: F.bold,
    fontSize: 14,
    color: "#11151B",
  },
  photoActionSubtitleDark: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "#667085",
  },
  photoActionPressed: {
    opacity: 0.88,
  },
  photoActionLocked: {
    opacity: 0.55,
  },
  lockOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.34)",
  },
  lockBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 107, 44, 0.18)",
    borderWidth: 1.5,
    borderColor: "rgba(255, 107, 44, 0.55)",
  },
  dotsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    marginTop: 12,
    marginBottom: 10,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: "#C5CAD3",
  },
  dotActive: {
    backgroundColor: ORANGE,
    width: 8,
    height: 8,
  },
  dotPro: {
    opacity: 0.85,
  },
  shareHint: {
    fontFamily: F.medium,
    fontSize: 13,
    color: "#667085",
    textAlign: "center",
    marginBottom: 14,
  },
  shareHintAccent: {
    fontFamily: F.bold,
    color: ORANGE,
  },
  actionsRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingHorizontal: 8,
    gap: 4,
  },
  actionButton: {
    alignItems: "center",
    gap: 6,
    minWidth: 58,
  },
  actionButtonPressed: {
    opacity: 0.82,
  },
  actionButtonDisabled: {
    opacity: 0.45,
  },
  actionIconShell: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#11151B",
  },
  actionLabel: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "#475467",
    textAlign: "center",
  },
  busyOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.18)",
  },
  offscreenCapture: {
    position: "absolute",
    left: -5000,
    top: 0,
  },
});

export async function shareSelectedWorkoutCard(
  captureRef: RefObject<View | null>,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const result = await shareCardViewToInstagramStories(captureRef);
  if (result.ok) {
    return { ok: true };
  }
  return { ok: false, message: result.message };
}
