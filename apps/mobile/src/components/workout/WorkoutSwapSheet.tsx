import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  View,
  Pressable,
  ScrollView,
  StyleSheet,
  Animated,
} from "react-native";
import { FitFoModal, useScreenInsets } from "../../lib/appInsets";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import type { ActiveExercisePreview } from "../../types";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import {
  getExerciseSwapRecommendations,
  matchCatalogExercise,
  searchCatalogExercises,
  type SwapContext,
} from "../../lib/exerciseSubstitutions";

const C = darkColors;
const LIST_MAX_HEIGHT = 340;
const LIST_MAX_HEIGHT_KEYBOARD = 160;

interface WorkoutSwapSheetProps {
  exercise: ActiveExercisePreview | null;
  swapContext: SwapContext;
  /** Prefill search when opened from a coach swap suggestion. */
  initialQuery?: string | null;
  onClose: () => void;
  onSwap: (exerciseId: string, nextName: string) => void;
  onDislike?: (exerciseId: string) => void;
  onEdit?: (exerciseId: string) => void;
}

export default function WorkoutSwapSheet({
  exercise,
  swapContext,
  initialQuery = null,
  onClose,
  onSwap,
  onDislike,
  onEdit,
}: WorkoutSwapSheetProps) {
  const insets = useScreenInsets();
  const slideAnim = useRef(new Animated.Value(600)).current;
  const [query, setQuery] = useState("");
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const inputRef = useRef<TextInput>(null);

  useEffect(() => {
    if (exercise) {
      setQuery((initialQuery ?? "").trim());
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 65,
        friction: 11,
      }).start();
    }
  }, [exercise?.id, initialQuery]);

  useEffect(() => {
    if (!exercise) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [exercise]);

  const recommendations = useMemo(() => {
    if (!exercise) return [];
    const context: SwapContext = {
      ...swapContext,
      excludeNames: [
        ...(swapContext.excludeNames ?? []),
        exercise.name,
      ],
    };
    if (query.trim()) {
      return searchCatalogExercises(query, context);
    }
    return getExerciseSwapRecommendations(exercise.name, context);
  }, [exercise, query, swapContext]);

  if (!exercise) return null;

  const trimmedQuery = query.trim();
  const topMatch = recommendations[0] ?? null;
  const exactCatalogMatch = trimmedQuery
    ? matchCatalogExercise(trimmedQuery)
    : null;
  const confirmCatalogName =
    exactCatalogMatch?.name ?? topMatch?.name ?? null;

  const applyCatalogConfirm = () => {
    if (!confirmCatalogName) return;
    onSwap(exercise.id, confirmCatalogName);
    onClose();
  };

  const applyCustom = () => {
    if (!trimmedQuery) return;
    onSwap(exercise.id, trimmedQuery);
    onClose();
  };

  const handleSubmitEditing = () => {
    if (confirmCatalogName) {
      applyCatalogConfirm();
      return;
    }
    // No catalog hit — keep keyboard Done from silently inventing a custom
    // name; user can tap the explicit custom action below.
  };

  const keyboardOpen = keyboardHeight > 0;
  const sheetBottomPad = keyboardOpen
    ? 12
    : Platform.OS === "android"
      ? 34 + insets.bottom
      : 34;
  const listMaxHeight = keyboardOpen ? LIST_MAX_HEIGHT_KEYBOARD : LIST_MAX_HEIGHT;

  return (
    <FitFoModal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close swap sheet"
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
          style={StyleSheet.absoluteFillObject}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={0}
          style={[
            styles.sheetKeyboardWrap,
            Platform.OS === "android" && keyboardHeight > 0
              ? { paddingBottom: keyboardHeight }
              : null,
          ]}
        >
          <Animated.View
            style={[
              styles.sheet,
              {
                transform: [{ translateY: slideAnim }],
                paddingBottom: sheetBottomPad,
                maxHeight: keyboardOpen ? "72%" : "88%",
              },
            ]}
          >
            <View style={styles.handle} />

            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderText}>
                <Text style={styles.sheetEyebrow}>SWAP EXERCISE</Text>
                <Text style={styles.sheetTitle} numberOfLines={2}>
                  {exercise.name}
                </Text>
                {keyboardOpen ? null : (
                  <Text style={styles.sheetHint}>
                    Pick a replacement from our library. Sets and rest carry over.
                  </Text>
                )}
              </View>
              <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                <Text style={styles.closeBtnText}>✕</Text>
              </Pressable>
            </View>

            {onDislike && !keyboardOpen ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Don't use this exercise again"
                onPress={() => {
                  onDislike(exercise.id);
                  onClose();
                }}
                style={styles.dislikeRow}
              >
                <Ionicons color={C.error} name="thumbs-down-outline" size={16} />
                <Text style={styles.dislikeRowText}>Don't use this again</Text>
              </Pressable>
            ) : null}

            <View style={styles.searchRow}>
              <Ionicons color={C.textMuted} name="search" size={16} />
              <TextInput
                ref={inputRef}
                value={query}
                onChangeText={setQuery}
                placeholder="Search our exercise library"
                placeholderTextColor={C.textMuted}
                style={styles.searchInput}
                returnKeyType="done"
                onSubmitEditing={handleSubmitEditing}
              />
              {trimmedQuery && confirmCatalogName ? (
                <Pressable
                  accessibilityLabel={`Use ${confirmCatalogName}`}
                  onPress={applyCatalogConfirm}
                  style={styles.useCatalogBtn}
                  hitSlop={6}
                >
                  <Ionicons color="#fff" name="checkmark" size={18} />
                </Pressable>
              ) : null}
            </View>

            <Text style={styles.sectionLabel}>
              {trimmedQuery ? "SEARCH RESULTS" : "RECOMMENDED SWAPS"}
            </Text>

            <ScrollView
              style={[styles.listScroll, { maxHeight: listMaxHeight }]}
              contentContainerStyle={styles.list}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {recommendations.length === 0 ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>No library matches</Text>
                  <Text style={styles.emptyBody}>
                    Try another search, or use your typed name as a custom
                    exercise below.
                  </Text>
                </View>
              ) : (
                recommendations.map((item) => (
                  <Pressable
                    key={item.name}
                    onPress={() => {
                      onSwap(exercise.id, item.name);
                      onClose();
                    }}
                    style={styles.optionRow}
                  >
                    <View style={styles.optionIcon}>
                      <Ionicons color={C.primary} name="swap-horizontal" size={18} />
                    </View>
                    <View style={styles.optionCopy}>
                      <Text style={styles.optionName}>{item.name}</Text>
                      <Text style={styles.optionReason} numberOfLines={2}>
                        {item.reason}
                      </Text>
                    </View>
                    <Ionicons color={C.textMuted} name="chevron-forward" size={16} />
                  </Pressable>
                ))
              )}
            </ScrollView>

            {trimmedQuery &&
            (!confirmCatalogName ||
              confirmCatalogName.toLowerCase() !== trimmedQuery.toLowerCase()) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Use custom exercise ${trimmedQuery}`}
                onPress={applyCustom}
                style={styles.customLink}
              >
                <Ionicons color={C.textMuted} name="create-outline" size={16} />
                <Text style={styles.customLinkText}>
                  Use “{trimmedQuery}” as custom
                </Text>
              </Pressable>
            ) : null}

            {onEdit && !keyboardOpen ? (
              <Pressable
                onPress={() => {
                  onClose();
                  onEdit(exercise.id);
                }}
                style={styles.editLink}
              >
                <Ionicons color={C.textMuted} name="create-outline" size={16} />
                <Text style={styles.editLinkText}>Edit sets, reps & rest instead</Text>
              </Pressable>
            ) : null}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </FitFoModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "flex-end",
  },
  sheetKeyboardWrap: {
    width: "100%",
  },
  sheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: C.borderSoft,
    borderBottomWidth: 0,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 34,
    maxHeight: "88%",
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 999,
    backgroundColor: C.surfaceStrong,
    alignSelf: "center",
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 14,
  },
  sheetHeaderText: {
    flex: 1,
    minWidth: 0,
  },
  sheetEyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.primary,
  },
  sheetTitle: {
    fontFamily: F.bold,
    fontSize: 20,
    letterSpacing: -0.3,
    color: C.textPrimary,
    marginTop: 2,
  },
  sheetHint: {
    fontFamily: F.regular,
    fontSize: 12,
    color: C.textMuted,
    marginTop: 4,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 999,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  closeBtnText: {
    fontSize: 14,
    color: C.textMuted,
  },
  dislikeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(232, 152, 144, 0.35)",
    backgroundColor: "rgba(232, 152, 144, 0.08)",
  },
  dislikeRowText: {
    fontFamily: F.medium,
    fontSize: 14,
    color: C.error,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 14,
    color: C.textPrimary,
    padding: 0,
    minWidth: 0,
  },
  useCatalogBtn: {
    width: 32,
    height: 32,
    borderRadius: 999,
    backgroundColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionLabel: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: C.textMuted,
    marginBottom: 8,
  },
  listScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  list: {
    gap: 8,
    paddingBottom: 8,
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  optionIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "#2a1a10",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  optionCopy: {
    flex: 1,
    minWidth: 0,
  },
  optionName: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.textPrimary,
  },
  optionReason: {
    fontFamily: F.regular,
    fontSize: 11,
    color: C.textMuted,
    marginTop: 2,
  },
  emptyState: {
    paddingVertical: 24,
    paddingHorizontal: 8,
    alignItems: "center",
  },
  emptyTitle: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.textPrimary,
  },
  emptyBody: {
    fontFamily: F.regular,
    fontSize: 12,
    color: C.textMuted,
    marginTop: 4,
    textAlign: "center",
  },
  customLink: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 4,
    paddingVertical: 10,
  },
  customLinkText: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textMuted,
  },
  editLink: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 2,
    paddingVertical: 10,
  },
  editLinkText: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textMuted,
  },
});
