import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  Alert,
  Linking,
  Platform,
  View,
  Pressable,
  StyleSheet,
  Animated,
  useWindowDimensions,
} from "react-native";
import { FitFoModal, useScreenInsets } from "../../lib/appInsets";
import { Text, TextInput } from "../LocalizedText";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import {
  getImportSourceIconColor,
  getImportSourceLinkIconName,
  getImportSourcePlatform,
} from "../../lib/importSource";
import DraggableFlatList, {
  type RenderItemParams,
} from "react-native-draggable-flatlist";
import type { ActiveExercisePreview } from "../../types";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import { DEFAULT_REST_BETWEEN_SETS_SEC } from "../../lib/fitfo";
import ExerciseOptionsSheet from "./ExerciseOptionsSheet";

const C = darkColors;

interface WorkoutOverviewSheetProps {
  title: string;
  exercises: ActiveExercisePreview[];
  /**
   * When set, the sheet renders a "View original" link so the athlete can pop
   * back into the TikTok / Instagram source video without losing their session.
   */
  sourceUrl?: string | null;
  onClose: () => void;
  onEditExercise: (id: string) => void;
  onSwapExercise?: (id: string) => void;
  onDislikeExercise?: (id: string) => void;
  onRemoveExercise: (id: string) => void;
  onAddExercise: (name: string) => void;
  /** Opens the catalog picker; preferred over the inline name field when set. */
  onBrowseExercises?: () => void;
  /** When false, the add-exercise footer is hidden (e.g. free tier at exercise cap). */
  canAddExercise?: boolean;
  /** Called when the user tries to add while `canAddExercise` is false. */
  onExerciseLimitReached?: () => void;
  onReorder: (exercises: ActiveExercisePreview[]) => void;
  /** Rename the overall workout. Called with the trimmed, non-empty title. */
  onRename: (title: string) => void;
  /** Permanently cancel the in-progress session without saving a log. */
  onDiscard?: () => void;
  /** Invite friends to work out at the same time. */
  onInviteFriends?: () => void;
}

export default function WorkoutOverviewSheet({
  title,
  exercises,
  sourceUrl,
  onClose,
  onEditExercise,
  onSwapExercise,
  onDislikeExercise,
  onRemoveExercise,
  onAddExercise,
  onBrowseExercises,
  canAddExercise = true,
  onExerciseLimitReached,
  onReorder,
  onRename,
  onDiscard,
  onInviteFriends,
}: WorkoutOverviewSheetProps) {
  const insets = useScreenInsets();
  const { height: windowHeight } = useWindowDimensions();
  const sheetMaxHeight = Math.round(windowHeight * 0.72);
  const listMaxHeight = Math.round(windowHeight * 0.38);
  const slideAnim = useRef(new Animated.Value(600)).current;
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [menuExerciseId, setMenuExerciseId] = useState<string | null>(null);
  const sourcePlatform = getImportSourcePlatform(sourceUrl);
  const sourceIconName = getImportSourceLinkIconName(sourcePlatform);
  const sourceIconColor = getImportSourceIconColor(sourcePlatform, C.primary);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const inputRef = useRef<TextInput>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(title);
  const titleInputRef = useRef<TextInput>(null);

  useEffect(() => {
    Animated.spring(slideAnim, {
      toValue: 0,
      useNativeDriver: true,
      tension: 65,
      friction: 11,
    }).start();
  }, []);

  useEffect(() => {
    if (!editingTitle) {
      setTitleDraft(title);
    }
  }, [title, editingTitle]);

  useEffect(() => {
    if (editingTitle) {
      setTimeout(() => titleInputRef.current?.focus(), 60);
    }
  }, [editingTitle]);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    setEditingTitle(false);
    if (trimmed && trimmed !== title) {
      onRename(trimmed);
    } else {
      setTitleDraft(title);
    }
  };

  useEffect(() => {
    if (adding) {
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [adding]);

  const submitAdd = () => {
    const trimmed = newName.trim();
    if (trimmed) {
      onAddExercise(trimmed);
      setNewName("");
      setAdding(false);
    }
  };

  const handleDiscardPress = useCallback(() => {
    if (!onDiscard) {
      return;
    }
    Alert.alert(
      "Discard workout?",
      "This removes the in-progress session without saving it to your history.",
      [
        { text: "Keep workout", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: onDiscard,
        },
      ],
    );
  }, [onDiscard]);

  const renderItem = useCallback(
    ({
      item: ex,
      drag,
      getIndex,
      isActive,
    }: RenderItemParams<ActiveExercisePreview>) => {
      const idx = getIndex() ?? 0;
      const done = ex.sets.filter((s) => s.completed).length;
      const skippedCount = ex.sets.filter((s) => s.skipped).length;
      const total = ex.sets.length;
      const restSeconds = ex.restSeconds ?? DEFAULT_REST_BETWEEN_SETS_SEC;
      const allDone = done + skippedCount === total;
      const isConfirming = confirmRemoveId === ex.id;

      const openRowMenu = () => {
        setMenuExerciseId(ex.id);
      };

      return (
        <View
          style={[
            styles.exerciseRow,
            isConfirming && styles.exerciseRowDanger,
            isActive && styles.exerciseRowDragging,
          ]}
        >
          <Pressable
            onPress={() => onEditExercise(ex.id)}
            onLongPress={drag}
            delayLongPress={160}
            disabled={isActive}
            style={styles.exerciseMain}
          >
            <Text style={[styles.indexLabel, allDone && styles.indexLabelDone]}>
              {allDone ? "✓" : String(idx + 1).padStart(2, "0")}
            </Text>
            <View style={styles.exerciseInfo}>
              <Text style={styles.exerciseName} numberOfLines={1}>
                {ex.name}
              </Text>
              <View style={styles.exerciseMetaRow}>
                <Text style={styles.exerciseMeta} numberOfLines={1}>
                  {done}/{total} sets · {restSeconds}s rest
                  {skippedCount > 0 ? ` · ${skippedCount} skipped` : ""}
                </Text>
                <View style={styles.exDots}>
                  {ex.sets.map((s) => {
                    let bg: string = C.borderSoft;
                    if (s.completed) bg = C.success;
                    else if (s.skipped) bg = "#5b524b";
                    return (
                      <View
                        key={s.id}
                        style={[styles.exDot, { backgroundColor: bg }]}
                      />
                    );
                  })}
                </View>
              </View>
            </View>
          </Pressable>

          {isConfirming ? (
            <View style={styles.confirmBtns}>
              <Pressable
                onPress={() => setConfirmRemoveId(null)}
                style={styles.keepBtn}
              >
                <Text style={styles.keepBtnText}>Keep</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onRemoveExercise(ex.id);
                  setConfirmRemoveId(null);
                }}
                style={styles.confirmRemoveBtn}
              >
                <Ionicons color="#FFFFFF" name="trash-outline" size={15} />
              </Pressable>
            </View>
          ) : (
            <View style={styles.actionBtns}>
              {onSwapExercise ? (
                <Pressable
                  onPress={() => onSwapExercise(ex.id)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Swap exercise"
                  style={styles.iconBtn}
                >
                  <Ionicons color={C.primaryBright} name="swap-horizontal" size={18} />
                </Pressable>
              ) : null}
              <Pressable
                onPress={openRowMenu}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Exercise options"
                style={styles.iconBtn}
              >
                <Ionicons color={C.textMuted} name="ellipsis-horizontal" size={18} />
              </Pressable>
            </View>
          )}
        </View>
      );
    },
    [confirmRemoveId, onDislikeExercise, onEditExercise, onRemoveExercise, onSwapExercise],
  );

  const renderFooter = () => {
    if (!canAddExercise) {
      return null;
    }

    return adding ? (
      <View style={styles.addRow}>
        <View style={styles.addBadge}>
          <Text style={styles.addBadgeText}>+</Text>
        </View>
        <TextInput
          ref={inputRef}
          value={newName}
          onChangeText={setNewName}
          onSubmitEditing={submitAdd}
          returnKeyType="done"
          placeholder="Exercise name (e.g. Lat Pulldown)"
          placeholderTextColor={C.textMuted}
          style={styles.addInput}
        />
        <Pressable
          onPress={() => {
            setAdding(false);
            setNewName("");
          }}
          style={styles.cancelAddBtn}
          hitSlop={4}
        >
          <Text style={styles.cancelAddBtnText}>✕</Text>
        </Pressable>
        <Pressable
          onPress={submitAdd}
          disabled={!newName.trim()}
          style={[
            styles.confirmAddBtn,
            !newName.trim() && styles.confirmAddBtnDisabled,
          ]}
          hitSlop={4}
        >
          <Text style={styles.confirmAddBtnText}>✓</Text>
        </Pressable>
      </View>
    ) : (
      <Pressable
        onPress={() => {
          if (onBrowseExercises) {
            onBrowseExercises();
            return;
          }
          setAdding(true);
        }}
        style={({ pressed }) => [
          styles.addExerciseBtn,
          pressed ? styles.addExerciseBtnPressed : null,
        ]}
        accessibilityRole="button"
        accessibilityLabel="Add exercise"
      >
        <Ionicons color={C.primary} name="add" size={20} />
        <Text style={styles.addExerciseTitle}>Add exercise</Text>
        {onBrowseExercises ? (
          <Ionicons
            color={C.textMuted}
            name="chevron-forward"
            size={16}
            style={styles.addExerciseChevron}
          />
        ) : null}
      </Pressable>
    );
  };

  return (
    <FitFoModal visible transparent animationType="fade" onRequestClose={onClose}>
      {/* Modal renders into a separate native view tree on iOS, so we re-root
          the gesture-handler tree here — without this, the DraggableFlatList
          drag gesture never reaches the recognizer. */}
      <GestureHandlerRootView style={styles.modalRoot}>
        <View style={styles.backdrop}>
          <Pressable
            accessibilityLabel="Close workout overview"
            onPress={onClose}
            style={styles.backdropPress}
          />
          <Animated.View
            style={[
              styles.sheet,
              {
                maxHeight: sheetMaxHeight,
                transform: [{ translateY: slideAnim }],
              },
              Platform.OS === "android"
                ? { paddingBottom: 34 + insets.bottom }
                : null,
            ]}
          >
            <View style={styles.handle} />

            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderText}>
                <Text style={styles.sheetEyebrow}>WORKOUT</Text>
                {editingTitle ? (
                  <TextInput
                    ref={titleInputRef}
                    value={titleDraft}
                    onChangeText={setTitleDraft}
                    onSubmitEditing={commitTitle}
                    onBlur={commitTitle}
                    returnKeyType="done"
                    maxLength={200}
                    placeholder="Workout name"
                    placeholderTextColor={C.textMuted}
                    style={styles.titleInput}
                    accessibilityLabel="Edit workout name"
                  />
                ) : (
                  <Pressable
                    onPress={() => setEditingTitle(true)}
                    style={styles.titleRow}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="Edit workout name"
                  >
                    <Text style={styles.sheetTitle} numberOfLines={1}>
                      {title}
                    </Text>
                    <Ionicons
                      color={C.textMuted}
                      name="pencil"
                      size={13}
                      style={styles.titlePencil}
                    />
                  </Pressable>
                )}
                {sourceUrl ? (
                  <Pressable
                    onPress={() => {
                      Linking.openURL(sourceUrl).catch(() => undefined);
                    }}
                    style={styles.sourceLink}
                    hitSlop={6}
                    accessibilityRole="link"
                    accessibilityLabel="Open original source video"
                  >
                    <Ionicons color={sourceIconColor} name={sourceIconName} size={14} />
                    <Text style={styles.sourceLinkText}>View original</Text>
                  </Pressable>
                ) : null}
              </View>
              <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                <Text style={styles.closeBtnText}>✕</Text>
              </Pressable>
            </View>

            <DraggableFlatList
              data={exercises}
              keyExtractor={(item) => item.id}
              renderItem={renderItem}
              onDragBegin={() => setConfirmRemoveId(null)}
              onDragEnd={({ data, from, to }) => {
                if (from !== to) {
                  onReorder(data);
                }
              }}
              activationDistance={8}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.list}
              style={[styles.listScroll, { maxHeight: listMaxHeight }]}
              ListFooterComponent={renderFooter}
              nestedScrollEnabled
            />
            {onInviteFriends || onDiscard ? (
              <View style={styles.actions}>
                {onInviteFriends ? (
                  <Pressable
                    accessibilityLabel="Invite friends to work out together"
                    accessibilityRole="button"
                    onPress={onInviteFriends}
                    style={({ pressed }) => [
                      styles.inviteFriendsBtn,
                      pressed ? styles.actionBtnPressed : null,
                    ]}
                  >
                    <Ionicons color={C.primary} name="person-add-outline" size={17} />
                    <Text style={styles.inviteFriendsBtnText}>
                      Invite friends to train
                    </Text>
                  </Pressable>
                ) : null}
                {onDiscard ? (
                  <Pressable
                    accessibilityLabel="Discard workout"
                    accessibilityRole="button"
                    onPress={handleDiscardPress}
                    style={({ pressed }) => [
                      styles.discardBtn,
                      pressed ? styles.actionBtnPressed : null,
                    ]}
                  >
                    <Ionicons color={C.error} name="trash-outline" size={16} />
                    <Text style={styles.discardBtnText}>Discard workout</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </Animated.View>
        </View>
        <ExerciseOptionsSheet
          exerciseName={
            menuExerciseId
              ? exercises.find((item) => item.id === menuExerciseId)?.name ?? null
              : null
          }
          visible={menuExerciseId != null}
          onClose={() => setMenuExerciseId(null)}
          onEdit={() => {
            const exerciseId = menuExerciseId;
            if (!exerciseId) return;
            onEditExercise(exerciseId);
          }}
          onSubstitute={
            onSwapExercise
              ? () => {
                  const exerciseId = menuExerciseId;
                  if (!exerciseId) return;
                  onSwapExercise(exerciseId);
                }
              : undefined
          }
          onDislike={
            onDislikeExercise
              ? () => {
                  const exerciseId = menuExerciseId;
                  if (!exerciseId) return;
                  onDislikeExercise(exerciseId);
                }
              : undefined
          }
          onRemove={() => {
            const exerciseId = menuExerciseId;
            if (!exerciseId) return;
            setConfirmRemoveId(exerciseId);
          }}
        />
      </GestureHandlerRootView>
    </FitFoModal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "flex-end",
  },
  backdropPress: {
    ...StyleSheet.absoluteFillObject,
  },
  sheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: C.borderSoft,
    borderBottomWidth: 0,
    padding: 14,
    paddingHorizontal: 18,
    paddingBottom: 34,
    flexDirection: "column",
    overflow: "hidden",
    gap: 8,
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
    marginBottom: 14,
    gap: 12,
  },
  sheetHeaderText: {
    flex: 1,
    minWidth: 0,
  },
  sourceLink: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceMuted,
  },
  sourceLinkText: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 0.4,
    color: C.primary,
  },
  sheetEyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: C.primary,
  },
  sheetTitle: {
    fontFamily: F.bold,
    fontSize: 18,
    color: C.textPrimary,
    flexShrink: 1,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 7,
  },
  titlePencil: {
    opacity: 0.8,
    marginTop: 1,
  },
  titleInput: {
    fontFamily: F.bold,
    fontSize: 18,
    color: C.textPrimary,
    padding: 0,
    paddingVertical: 2,
    borderBottomWidth: 1.5,
    borderBottomColor: C.primary,
    alignSelf: "flex-start",
    minWidth: 120,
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
  list: {
    paddingBottom: 4,
  },
  listScroll: {
    flexGrow: 0,
  },
  exerciseRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.borderSoft,
  },
  exerciseRowDanger: {
    backgroundColor: C.errorSoft,
  },
  exerciseRowDragging: {
    backgroundColor: C.surfaceMuted,
    borderBottomColor: C.primary,
  },
  exerciseMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    minWidth: 0,
  },
  indexLabel: {
    width: 22,
    fontFamily: F.bold,
    fontSize: 12,
    color: C.textMuted,
    marginTop: 2,
  },
  indexLabelDone: {
    color: C.success,
  },
  actionBtns: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  iconBtn: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  exerciseInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  exerciseName: {
    fontFamily: F.semiBold,
    fontSize: 15,
    lineHeight: 20,
    color: C.textPrimary,
  },
  exerciseMetaRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minWidth: 0,
  },
  exerciseMeta: {
    flexShrink: 1,
    fontFamily: F.regular,
    fontSize: 12,
    color: C.textMuted,
  },
  exDots: {
    flexDirection: "row",
    gap: 3,
    flexShrink: 0,
  },
  exDot: {
    width: 12,
    height: 3,
    borderRadius: 999,
  },
  confirmBtns: {
    flexDirection: "row",
    gap: 4,
    flexShrink: 0,
  },
  keepBtn: {
    width: 40,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.surfaceStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  keepBtnText: {
    fontFamily: F.bold,
    fontSize: 11,
    color: C.textMuted,
  },
  confirmRemoveBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.error,
    alignItems: "center",
    justifyContent: "center",
  },
  addRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1.5,
    borderColor: C.primary,
    marginTop: 4,
  },
  addBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "#2a1a10",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  addBadgeText: {
    fontFamily: F.bold,
    fontSize: 18,
    color: C.primaryBright,
  },
  addInput: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 14,
    color: C.textPrimary,
    padding: 0,
    minWidth: 0,
  },
  cancelAddBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  cancelAddBtnText: {
    fontSize: 12,
    color: C.textMuted,
  },
  confirmAddBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  confirmAddBtnDisabled: {
    backgroundColor: C.surfaceStrong,
  },
  confirmAddBtnText: {
    fontSize: 14,
    color: "#fff",
  },
  addExerciseBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.borderSoft,
    marginTop: 4,
  },
  addExerciseBtnPressed: {
    opacity: 0.7,
  },
  addExerciseTitle: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 15,
    color: C.primary,
  },
  addExerciseChevron: {
    marginLeft: "auto",
  },
  actions: {
    gap: 8,
    marginTop: 6,
    paddingTop: 4,
  },
  actionBtnPressed: {
    opacity: 0.88,
  },
  inviteFriendsBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 90, 20, 0.35)",
    backgroundColor: "rgba(255, 90, 20, 0.12)",
  },
  inviteFriendsBtnText: {
    color: C.primary,
    fontFamily: F.bold,
    fontSize: 14,
  },
  discardBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(232, 152, 144, 0.28)",
    backgroundColor: "rgba(232, 152, 144, 0.08)",
  },
  discardBtnText: {
    color: C.error,
    fontFamily: F.bold,
    fontSize: 14,
  },
});
