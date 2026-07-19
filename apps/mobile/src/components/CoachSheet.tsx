import {
  useRef,
  useEffect,
  useMemo,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  Animated,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { FitFoModal, useDeviceInsets } from "../lib/appInsets";
import CoachChatView from "./CoachChatView";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { WorkoutContext } from "../lib/chat";
import type { CoachChatMessage } from "../types";

export type { CoachChatMessage };

interface CoachSheetProps {
  visible: boolean;
  onClose: () => void;
  workout: WorkoutContext | null;
  messages: CoachChatMessage[];
  setMessages: Dispatch<SetStateAction<CoachChatMessage[]>>;
  themeMode?: ThemeMode;
  userId?: string | null;
  accessToken?: string | null;
  coachName?: string | null;
  onOpenSuggestFeatures?: () => void;
  onApplySwap?: (exerciseName: string) => void;
}

export default function CoachSheet({
  visible,
  onClose,
  workout,
  messages,
  setMessages,
  themeMode = "dark",
  userId = null,
  accessToken = null,
  coachName = null,
  onOpenSuggestFeatures,
  onApplySwap,
}: CoachSheetProps) {
  const theme = getTheme(themeMode);
  const deviceInsets = useDeviceInsets();
  /** Sheet owns home-indicator / nav-bar spacing; composer keeps a small visual gap only. */
  const sheetBottomInset =
    Platform.OS === "android"
      ? 34 + deviceInsets.bottom
      : Math.max(deviceInsets.bottom, 8);
  const composerBottomInset = 6;
  const styles = useMemo(
    () => createStyles(theme, sheetBottomInset),
    [theme, sheetBottomInset],
  );

  const coachStatusBlink = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!visible) {
      coachStatusBlink.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(coachStatusBlink, {
          toValue: 0.28,
          duration: 600,
          useNativeDriver: true,
        }),
        Animated.timing(coachStatusBlink, {
          toValue: 1,
          duration: 600,
          useNativeDriver: true,
        }),
      ]),
    );

    loop.start();
    return () => {
      loop.stop();
      coachStatusBlink.setValue(1);
    };
  }, [visible, coachStatusBlink]);

  return (
    <FitFoModal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      reserveSystemChrome={false}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} onPress={onClose} />
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.sheetWrap}
        >
          <View style={styles.sheet}>
            <View style={styles.handle} />
            <View style={styles.header}>
              <View style={styles.headerTitleRow}>
                <Animated.View
                  style={[styles.statusDot, { opacity: coachStatusBlink }]}
                />
                <Text style={styles.headerTitle}>{coachName?.trim() || "Coach"}</Text>
              </View>
              <Pressable
                onPress={onClose}
                hitSlop={12}
                style={styles.closeButton}
              >
                <Ionicons
                  name="close"
                  size={18}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
            </View>

            <View style={styles.chatBody}>
              <CoachChatView
              isActive={visible}
              workout={workout}
              messages={messages}
              setMessages={setMessages}
              themeMode={themeMode}
              userId={userId}
              accessToken={accessToken}
              coachName={coachName}
              onOpenSuggestFeatures={onOpenSuggestFeatures}
              composerBottomInsetOverride={composerBottomInset}
              onApplySwap={onApplySwap}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </FitFoModal>
  );
}

function createStyles(
  theme: ReturnType<typeof getTheme>,
  sheetBottomInset: number,
) {
  const { colors } = theme;
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: "flex-end",
    },
    backdropTouch: {
      ...StyleSheet.absoluteFillObject,
    },
    sheetWrap: {
      width: "100%",
    },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingBottom: sheetBottomInset,
      height: Math.round(Dimensions.get("window").height * 0.7),
      maxHeight: "96%",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSoft,
      flexDirection: "column",
      overflow: "hidden",
    },
    chatBody: {
      flex: 1,
      minHeight: 0,
    },
    handle: {
      alignSelf: "center",
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.border,
      marginTop: 8,
      marginBottom: 4,
      opacity: 0.7,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 18,
      paddingTop: 8,
      paddingBottom: 12,
    },
    headerTitleRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: colors.success,
    },
    headerTitle: {
      color: colors.textPrimary,
      fontSize: 17,
      fontFamily: F.bold,
      letterSpacing: -0.2,
    },
    closeButton: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceMuted,
    },
  });
}
