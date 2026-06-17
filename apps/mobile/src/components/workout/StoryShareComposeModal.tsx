import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { captureRef } from "react-native-view-shot";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import WorkoutShareSticker, {
  WORKOUT_SHARE_STICKER_WIDTH,
} from "./WorkoutShareSticker";
import { F } from "../../lib/fonts";
import {
  STORY_EXPORT_HEIGHT,
  STORY_EXPORT_WIDTH,
  STORY_LAYOUT_HEIGHT,
  STORY_LAYOUT_WIDTH,
} from "../../lib/storyShareLayout";
import {
  isInstagramStoriesShareAvailable,
  shareStoryToInstagramStories,
} from "../../lib/shareToInstagramStories";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";
import { getTheme, type ThemeMode } from "../../theme";

interface StoryShareComposeModalProps {
  backgroundUri: string;
  onClose: () => void;
  onShared?: () => void;
  stats: WorkoutShareStats;
  themeMode?: ThemeMode;
  visible: boolean;
}

const DEFAULT_STICKER_HEIGHT = 220;

type StickerPosition = {
  x: number;
  y: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function defaultStickerPosition(stickerHeight = DEFAULT_STICKER_HEIGHT): StickerPosition {
  return {
    x: clamp(
      (STORY_LAYOUT_WIDTH - WORKOUT_SHARE_STICKER_WIDTH) / 2,
      0,
      STORY_LAYOUT_WIDTH - WORKOUT_SHARE_STICKER_WIDTH,
    ),
    y: clamp(
      STORY_LAYOUT_HEIGHT * 0.42 - stickerHeight / 2,
      0,
      STORY_LAYOUT_HEIGHT - stickerHeight,
    ),
  };
}

export function StoryShareComposeModal({
  backgroundUri,
  onClose,
  onShared,
  stats,
  themeMode = "dark",
  visible,
}: StoryShareComposeModalProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const styles = createStyles(theme, insets.top, insets.bottom);

  const previewWidth = Math.min(windowWidth - 48, 320);
  const previewScale = previewWidth / STORY_LAYOUT_WIDTH;
  const previewHeight = STORY_LAYOUT_HEIGHT * previewScale;

  const [stickerHeight, setStickerHeight] = useState(DEFAULT_STICKER_HEIGHT);
  const [stickerPosition, setStickerPosition] = useState<StickerPosition>(() =>
    defaultStickerPosition(),
  );
  const [isSharing, setIsSharing] = useState(false);
  const [isExportReady, setIsExportReady] = useState(false);

  const dragStartRef = useRef(stickerPosition);
  const stickerPositionRef = useRef(stickerPosition);
  stickerPositionRef.current = stickerPosition;
  const stickerExportRef = useRef<View>(null);
  const instagramShareAvailable = isInstagramStoriesShareAvailable();

  useEffect(() => {
    if (!visible) {
      setIsExportReady(false);
      return;
    }
    setStickerPosition(defaultStickerPosition());
  }, [backgroundUri, visible]);

  const clampStickerPosition = useCallback(
    (next: StickerPosition): StickerPosition => ({
      x: clamp(
        next.x,
        0,
        STORY_LAYOUT_WIDTH - WORKOUT_SHARE_STICKER_WIDTH,
      ),
      y: clamp(next.y, 0, STORY_LAYOUT_HEIGHT - stickerHeight),
    }),
    [stickerHeight],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragStartRef.current = stickerPositionRef.current;
        },
        onPanResponderMove: (_, gesture) => {
          setStickerPosition(
            clampStickerPosition({
              x: dragStartRef.current.x + gesture.dx / previewScale,
              y: dragStartRef.current.y + gesture.dy / previewScale,
            }),
          );
        },
      }),
    [clampStickerPosition, previewScale],
  );

  const handleShare = async () => {
    if (isSharing || !instagramShareAvailable) {
      return;
    }

    setIsSharing(true);
    try {
      await Image.prefetch(backgroundUri);
      setIsExportReady(true);

      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      });

      if (!stickerExportRef.current) {
        throw new Error("sticker_export_unavailable");
      }

      const stickerImageUri = await captureRef(stickerExportRef, {
        format: "png",
        quality: 1,
        result: "tmpfile",
        width: STORY_EXPORT_WIDTH,
        height: STORY_EXPORT_HEIGHT,
      });

      const result = await shareStoryToInstagramStories({
        backgroundImageUri: backgroundUri,
        stickerImageUri,
      });

      if (result.ok) {
        onShared?.();
        onClose();
        return;
      }

      Alert.alert("Could not share", result.message);
    } catch {
      Alert.alert(
        "Could not share",
        "Could not prepare your story image. Try again.",
      );
    } finally {
      setIsExportReady(false);
      setIsSharing(false);
    }
  };

  return (
    <Modal animationType="slide" onRequestClose={onClose} visible={visible}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Close story composer"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onClose}
            style={styles.closeButton}
          >
            <Ionicons color={theme.colors.textPrimary} name="close" size={22} />
          </Pressable>
          <Text style={styles.headerTitle}>Place your stats</Text>
          <View style={styles.closeButtonSpacer} />
        </View>

        <Text style={styles.subtitle}>
          Drag the sticker where you want it. You can fine-tune placement in
          Instagram too.
        </Text>

        <View style={styles.previewShell}>
          <View
            style={[
              styles.previewFrame,
              { width: previewWidth, height: previewHeight },
            ]}
          >
            <View
              style={[
                styles.layoutCanvas,
                {
                  transform: [{ scale: previewScale }],
                },
              ]}
            >
              <Image
                resizeMode="cover"
                source={{ uri: backgroundUri }}
                style={styles.backgroundImage}
              />
              <View
                {...panResponder.panHandlers}
                onLayout={(event) => {
                  const measuredHeight = event.nativeEvent.layout.height;
                  if (measuredHeight > 0 && measuredHeight !== stickerHeight) {
                    setStickerHeight(measuredHeight);
                  }
                }}
                style={[
                  styles.stickerLayer,
                  {
                    left: stickerPosition.x,
                    top: stickerPosition.y,
                  },
                ]}
              >
                <WorkoutShareSticker stats={stats} />
              </View>
            </View>
          </View>
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share workout to Instagram Stories"
            disabled={isSharing || !instagramShareAvailable}
            onPress={() => {
              void handleShare();
            }}
            style={({ pressed }) => [
              styles.shareButton,
              pressed ? styles.shareButtonPressed : null,
              isSharing || !instagramShareAvailable
                ? styles.shareButtonDisabled
                : null,
            ]}
          >
            {isSharing ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <>
                <Ionicons color="#fff" name="logo-instagram" size={20} />
                <Text style={styles.shareButtonText}>Share to Instagram</Text>
              </>
            )}
          </Pressable>
        </View>

        <View pointerEvents="none" style={styles.offscreenExport}>
          {isExportReady ? (
            <View
              ref={stickerExportRef}
              collapsable={false}
              style={styles.exportCanvas}
            >
              <View
                style={[
                  styles.stickerLayer,
                  {
                    left: stickerPosition.x,
                    top: stickerPosition.y,
                  },
                ]}
              >
                <WorkoutShareSticker stats={stats} />
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  topInset: number,
  bottomInset: number,
) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
      paddingTop: topInset + 8,
      paddingBottom: bottomInset + 16,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      marginBottom: 8,
    },
    closeButton: {
      width: 40,
      height: 40,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    closeButtonSpacer: {
      width: 40,
      height: 40,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 18,
      letterSpacing: -0.3,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
      paddingHorizontal: 28,
      marginBottom: 20,
    },
    previewShell: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    previewFrame: {
      borderRadius: 24,
      overflow: "hidden",
      backgroundColor: "#0E0E0E",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    layoutCanvas: {
      width: STORY_LAYOUT_WIDTH,
      height: STORY_LAYOUT_HEIGHT,
      transformOrigin: "top left",
    },
    backgroundImage: {
      ...StyleSheet.absoluteFillObject,
      width: STORY_LAYOUT_WIDTH,
      height: STORY_LAYOUT_HEIGHT,
    },
    stickerLayer: {
      position: "absolute",
      width: WORKOUT_SHARE_STICKER_WIDTH,
    },
    actions: {
      paddingHorizontal: 24,
      paddingTop: 16,
    },
    shareButton: {
      minHeight: 52,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    shareButtonPressed: {
      opacity: 0.9,
    },
    shareButtonDisabled: {
      opacity: 0.7,
    },
    shareButtonText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: "#fff",
    },
    offscreenExport: {
      position: "absolute",
      left: -5000,
      top: 0,
    },
    exportCanvas: {
      width: STORY_LAYOUT_WIDTH,
      height: STORY_LAYOUT_HEIGHT,
      backgroundColor: "transparent",
      overflow: "hidden",
    },
  });
