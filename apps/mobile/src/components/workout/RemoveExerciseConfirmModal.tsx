import { FitFoModal } from "../../lib/appInsets";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../LocalizedText";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";

const C = darkColors;

interface RemoveExerciseConfirmModalProps {
  visible: boolean;
  exerciseName?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Minimal confirm — title, one line, Cancel | Remove. */
export function RemoveExerciseConfirmModal({
  visible,
  exerciseName,
  onCancel,
  onConfirm,
}: RemoveExerciseConfirmModalProps) {
  const name = exerciseName?.trim() || "this exercise";

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onCancel}
    >
      <View style={styles.root} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          onPress={onCancel}
          style={styles.backdrop}
        />
        <View pointerEvents="box-none" style={styles.rail}>
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.title}>
              Remove exercise?
            </Text>
            <Text style={styles.body}>Remove {name} from this workout.</Text>
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                onPress={onCancel}
                style={({ pressed }) => [
                  styles.actionButton,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <View style={styles.divider} />
              <Pressable
                accessibilityRole="button"
                onPress={onConfirm}
                style={({ pressed }) => [
                  styles.actionButton,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Text style={styles.removeText}>Remove</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  rail: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    paddingHorizontal: 40,
  },
  card: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 280,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: C.surfaceStrong,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.borderSoft,
  },
  title: {
    color: C.textPrimary,
    fontFamily: F.bold,
    fontSize: 17,
    lineHeight: 22,
    letterSpacing: -0.3,
    textAlign: "center",
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 6,
  },
  body: {
    color: C.textMuted,
    fontFamily: F.regular,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
    paddingHorizontal: 18,
    paddingBottom: 16,
  },
  actions: {
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.borderSoft,
  },
  actionButton: {
    flex: 1,
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: C.borderSoft,
  },
  cancelText: {
    color: C.textSecondary,
    fontFamily: F.bold,
    fontSize: 16,
  },
  removeText: {
    color: "#EF4444",
    fontFamily: F.bold,
    fontSize: 16,
  },
  pressed: {
    opacity: 0.7,
  },
});
