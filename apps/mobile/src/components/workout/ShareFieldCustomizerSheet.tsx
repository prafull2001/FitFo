import { Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import { FitFoModal } from "../../lib/appInsets";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  SHARE_FIELD_LABELS,
  type ShareFieldId,
  type ShareTemplateDefinition,
} from "../../lib/workoutShareTemplates";

const SHEET = "#10151C";
const CARD = "#171C24";
const BORDER = "#29313C";
const TEXT = "#FFF8F5";
const MUTED = "#939AA6";
const ORANGE = "#FF6B2C";

interface ShareFieldCustomizerSheetProps {
  visible: boolean;
  template: ShareTemplateDefinition;
  visibleFields: ShareFieldId[];
  onClose: () => void;
  onToggleField: (field: ShareFieldId) => void;
}

export function ShareFieldCustomizerSheet({
  visible,
  template,
  visibleFields,
  onClose,
  onToggleField,
}: ShareFieldCustomizerSheetProps) {
  return (
    <FitFoModal animationType="fade" onRequestClose={onClose} transparent visible={visible}>
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={(event) => event.stopPropagation()} style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Customize card</Text>
            <Pressable accessibilityLabel="Close field customizer" onPress={onClose}>
              <Ionicons color={MUTED} name="close" size={22} />
            </Pressable>
          </View>
          <Text style={styles.subtitle}>{template.label} · choose what to show</Text>
          <ScrollView bounces={false} contentContainerStyle={styles.list}>
            {template.availableFields.map((field) => {
              const enabled = visibleFields.includes(field);
              return (
                <View key={field} style={styles.row}>
                  <Text style={styles.rowLabel}>{SHARE_FIELD_LABELS[field]}</Text>
                  <Switch
                    onValueChange={() => onToggleField(field)}
                    thumbColor="#fff"
                    trackColor={{ false: "#3B414C", true: ORANGE }}
                    value={enabled}
                  />
                </View>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </FitFoModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: SHEET,
    borderTopWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
    maxHeight: "62%",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    fontFamily: F.bold,
    fontSize: 18,
    color: TEXT,
  },
  subtitle: {
    marginTop: 6,
    marginBottom: 14,
    fontFamily: F.medium,
    fontSize: 13,
    color: MUTED,
  },
  list: {
    gap: 10,
    paddingBottom: 8,
  },
  row: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: CARD,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  rowLabel: {
    flex: 1,
    fontFamily: F.semiBold,
    fontSize: 15,
    color: TEXT,
  },
});
