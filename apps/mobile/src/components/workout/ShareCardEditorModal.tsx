import { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  createEmptyShareCustomization,
  createShareCustomElement,
  getShareFieldText,
  isShareElementKey,
  type ShareCardCustomization,
  type ShareElementKey,
} from "../../lib/workoutShareEditor";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";
import {
  getDefaultVisibleFields,
  getShareTemplate,
  SHARE_FIELD_LABELS,
  WORKOUT_SHARE_CARD_HEIGHT,
  WORKOUT_SHARE_CARD_WIDTH,
  type ShareFieldId,
  type ShareTemplateId,
} from "../../lib/workoutShareTemplates";
import { FitFoModal, useScreenInsets } from "../../lib/appInsets";
import type { ActiveExercisePreview } from "../../types";
import WorkoutShareCard from "./WorkoutShareCard";

const ORANGE = "#FF6F22";
const TEXT = "#FFF8F5";
const MUTED = "#8A8078";
const SHEET = "#111111";
const BORDER = "#2D2824";

interface ShareCardEditorModalProps {
  visible: boolean;
  templateId: ShareTemplateId;
  stats: WorkoutShareStats;
  exercises: readonly ActiveExercisePreview[];
  username?: string | null;
  backgroundColor: string;
  backgroundImageUri?: string | null;
  overlayImageUri?: string | null;
  visibleFields: ShareFieldId[];
  customization: ShareCardCustomization;
  onClose: () => void;
  onSave: (customization: ShareCardCustomization, visibleFields: ShareFieldId[]) => void;
}

export function ShareCardEditorModal({
  visible,
  templateId,
  stats,
  exercises,
  username = null,
  backgroundColor,
  backgroundImageUri = null,
  overlayImageUri = null,
  visibleFields,
  customization,
  onClose,
  onSave,
}: ShareCardEditorModalProps) {
  const insets = useScreenInsets();
  const { width: windowWidth } = useWindowDimensions();
  const stageScale = Math.min(1, (windowWidth - 48) / WORKOUT_SHARE_CARD_WIDTH);
  const stageWidth = WORKOUT_SHARE_CARD_WIDTH * stageScale;
  const stageHeight = WORKOUT_SHARE_CARD_HEIGHT * stageScale;
  const stageOffsetX = (WORKOUT_SHARE_CARD_WIDTH * (1 - stageScale)) / 2;
  const stageOffsetY = (WORKOUT_SHARE_CARD_HEIGHT * (1 - stageScale)) / 2;
  const template = getShareTemplate(templateId);
  const [draft, setDraft] = useState<ShareCardCustomization>(customization);
  const [draftVisibleFields, setDraftVisibleFields] = useState<ShareFieldId[]>(visibleFields);
  const [selectedElementId, setSelectedElementId] = useState<ShareElementKey | null>(null);
  const [showFieldPanel, setShowFieldPanel] = useState(false);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setDraft(customization);
    setDraftVisibleFields(visibleFields);
    setSelectedElementId(null);
    setShowFieldPanel(false);
  }, [customization, visible, visibleFields]);

  const handleLabel = username ? `@${username.replace(/^@/, "")}` : "@fitfo.app";
  const selectedField = selectedElementId && isShareElementKey(selectedElementId)
    ? selectedElementId
    : null;

  const selectedTextValue = useMemo(() => {
    if (!selectedField || selectedField === "brand" || selectedField === "main") {
      return "";
    }
    return getShareFieldText(selectedField, stats, draft, handleLabel);
  }, [draft, handleLabel, selectedField, stats]);

  const selectedCustomElement = useMemo(() => {
    if (!selectedElementId?.startsWith("custom:")) {
      return null;
    }
    const customId = selectedElementId.replace("custom:", "");
    return draft.customElements.find((element) => element.id === customId) ?? null;
  }, [draft.customElements, selectedElementId]);

  const updateOffset = (id: ShareElementKey, offset: { x: number; y: number }) => {
    setDraft((current) => ({
      ...current,
      offsets: {
        ...current.offsets,
        [id]: offset,
      },
    }));
  };

  const updateCustomElementPosition = (id: string, x: number, y: number) => {
    setDraft((current) => ({
      ...current,
      customElements: current.customElements.map((element) =>
        element.id === id ? { ...element, x, y } : element,
      ),
    }));
  };

  const updateFieldText = (field: ShareFieldId, value: string) => {
    setDraft((current) => ({
      ...current,
      textOverrides: {
        ...current.textOverrides,
        [field]: value,
      },
    }));
  };

  const updateCustomElementText = (id: string, text: string) => {
    setDraft((current) => ({
      ...current,
      customElements: current.customElements.map((element) =>
        element.id === id ? { ...element, text } : element,
      ),
    }));
  };

  const handleAddText = () => {
    const element = createShareCustomElement();
    setDraft((current) => ({
      ...current,
      customElements: [...current.customElements, element],
    }));
    setSelectedElementId(`custom:${element.id}`);
    setShowFieldPanel(false);
  };

  const handleDeleteSelected = () => {
    if (!selectedCustomElement) {
      return;
    }
    setDraft((current) => ({
      ...current,
      customElements: current.customElements.filter(
        (element) => element.id !== selectedCustomElement.id,
      ),
    }));
    setSelectedElementId(null);
  };

  const toggleField = (field: ShareFieldId) => {
    setDraftVisibleFields((current) => {
      const next = current.includes(field)
        ? current.filter((item) => item !== field)
        : [...current, field];
      return next.length > 0 ? next : current;
    });
  };

  const handleReset = () => {
    setDraft(createEmptyShareCustomization());
    setDraftVisibleFields(getDefaultVisibleFields(templateId));
    setSelectedElementId(null);
  };

  const handleDone = () => {
    onSave(draft, draftVisibleFields);
    onClose();
  };

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} visible={visible}>
      <GestureHandlerRootView style={styles.root}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable hitSlop={8} onPress={onClose}>
            <Text style={styles.headerAction}>Cancel</Text>
          </Pressable>
          <Text style={styles.headerTitle}>Edit card</Text>
          <Pressable hitSlop={8} onPress={handleDone}>
            <Text style={[styles.headerAction, styles.headerActionDone]}>Done</Text>
          </Pressable>
        </View>

        <ScrollView
          bounces={false}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.hint}>Drag elements to reposition. Tap one to edit its text.</Text>

          <View style={[styles.cardStage, { width: stageWidth, height: stageHeight }]}>
            <View
              style={{
                width: WORKOUT_SHARE_CARD_WIDTH,
                height: WORKOUT_SHARE_CARD_HEIGHT,
                transform: [
                  { translateX: -stageOffsetX },
                  { translateY: -stageOffsetY },
                  { scale: stageScale },
                ],
              }}
            >
              <WorkoutShareCard
                backgroundColor={backgroundColor}
                backgroundImageUri={backgroundImageUri}
                customization={draft}
                editorMode
                exercises={exercises}
                onCustomElementMove={updateCustomElementPosition}
                onOffsetChange={updateOffset}
                onSelectElement={setSelectedElementId}
                overlayImageUri={overlayImageUri}
                selectedElementId={selectedElementId}
                stats={stats}
                templateId={templateId}
                username={username}
                visibleFields={draftVisibleFields}
              />
            </View>
          </View>

          {selectedField && selectedField !== "brand" && selectedField !== "main" ? (
            <View style={styles.editorPanel}>
              <Text style={styles.panelLabel}>{SHARE_FIELD_LABELS[selectedField]}</Text>
              <TextInput
                onChangeText={(value) => updateFieldText(selectedField, value)}
                placeholder="Edit text"
                placeholderTextColor={MUTED}
                style={styles.panelInput}
                value={selectedTextValue}
              />
            </View>
          ) : null}

          {selectedCustomElement ? (
            <View style={styles.editorPanel}>
              <View style={styles.panelHeader}>
                <Text style={styles.panelLabel}>Custom text</Text>
                <Pressable hitSlop={8} onPress={handleDeleteSelected}>
                  <Ionicons color={MUTED} name="trash-outline" size={18} />
                </Pressable>
              </View>
              <TextInput
                multiline
                onChangeText={(value) => updateCustomElementText(selectedCustomElement.id, value)}
                placeholder="Your text"
                placeholderTextColor={MUTED}
                style={[styles.panelInput, styles.panelInputMultiline]}
                value={selectedCustomElement.text}
              />
            </View>
          ) : null}

          {showFieldPanel ? (
            <View style={styles.fieldPanel}>
              <Text style={styles.panelLabel}>Show on card</Text>
              {template.availableFields.map((field) => {
                const enabled = draftVisibleFields.includes(field);
                return (
                  <Pressable
                    key={field}
                    onPress={() => toggleField(field)}
                    style={[styles.fieldRow, enabled ? styles.fieldRowActive : null]}
                  >
                    <Text style={styles.fieldRowLabel}>{SHARE_FIELD_LABELS[field]}</Text>
                    <Ionicons
                      color={enabled ? ORANGE : MUTED}
                      name={enabled ? "checkmark-circle" : "ellipse-outline"}
                      size={20}
                    />
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </ScrollView>

        <View style={[styles.toolbar, { paddingBottom: insets.bottom + 12 }]}>
          <ToolbarButton icon="text-outline" label="Add text" onPress={handleAddText} />
          <ToolbarButton
            icon="options-outline"
            label="Fields"
            onPress={() => setShowFieldPanel((current) => !current)}
          />
          <ToolbarButton icon="refresh-outline" label="Reset" onPress={handleReset} />
        </View>
      </GestureHandlerRootView>
    </FitFoModal>
  );
}

function ToolbarButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.toolbarButton}>
      <View style={styles.toolbarIconShell}>
        <Ionicons color={TEXT} name={icon} size={18} />
      </View>
      <Text style={styles.toolbarLabel}>{label}</Text>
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
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerTitle: {
    fontFamily: F.bold,
    fontSize: 17,
    color: "#11151B",
  },
  headerAction: {
    fontFamily: F.medium,
    fontSize: 16,
    color: "#4B5563",
    minWidth: 64,
  },
  headerActionDone: {
    color: ORANGE,
    textAlign: "right",
    fontFamily: F.bold,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingBottom: 16,
    gap: 14,
  },
  hint: {
    fontFamily: F.medium,
    fontSize: 13,
    color: "#667085",
    textAlign: "center",
  },
  cardStage: {
    alignSelf: "center",
    borderRadius: 22,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  editorPanel: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: SHEET,
    padding: 14,
    gap: 8,
  },
  panelHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  panelLabel: {
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 1.1,
    color: MUTED,
  },
  panelInput: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: "#1A1A1A",
    paddingHorizontal: 12,
    fontFamily: F.semiBold,
    fontSize: 16,
    color: TEXT,
  },
  panelInputMultiline: {
    minHeight: 72,
    paddingTop: 10,
    textAlignVertical: "top",
  },
  fieldPanel: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: SHEET,
    padding: 14,
    gap: 8,
  },
  fieldRow: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: "#1A1A1A",
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  fieldRowActive: {
    borderColor: "rgba(255, 111, 34, 0.45)",
  },
  fieldRowLabel: {
    fontFamily: F.semiBold,
    fontSize: 14,
    color: TEXT,
  },
  toolbar: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingHorizontal: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#D7DCE3",
    backgroundColor: "#ECEFF3",
  },
  toolbarButton: {
    alignItems: "center",
    gap: 6,
    minWidth: 72,
  },
  toolbarIconShell: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#11151B",
  },
  toolbarLabel: {
    fontFamily: F.medium,
    fontSize: 11,
    color: "#475467",
  },
});

export const SHARE_CARD_STAGE_WIDTH = WORKOUT_SHARE_CARD_WIDTH;
export const SHARE_CARD_STAGE_HEIGHT = WORKOUT_SHARE_CARD_HEIGHT;
