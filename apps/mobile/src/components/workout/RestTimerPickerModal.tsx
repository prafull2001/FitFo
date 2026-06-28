import React, { useEffect, useRef } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../LocalizedText";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";

const C = darkColors;
const ITEM_H = 52;
const VISIBLE_ITEMS = 5;
const PICKER_H = ITEM_H * VISIBLE_ITEMS;

const MINUTES = Array.from({ length: 11 }, (_, i) => i);      // 0–10 min
const SECONDS = Array.from({ length: 12 }, (_, i) => i * 5);  // 0, 5, 10 … 55

interface RestTimerPickerModalProps {
  visible: boolean;
  currentSeconds: number;
  onConfirm: (seconds: number) => void;
  onClose: () => void;
}

function DrumPicker({
  items,
  selected,
  onSelect,
  label,
  format,
}: {
  items: number[];
  selected: number;
  onSelect: (v: number) => void;
  label: string;
  format?: (v: number) => string;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const selectedIndexRef = useRef(items.indexOf(selected));

  // Scroll to the selected item on open.
  useEffect(() => {
    const idx = items.indexOf(selected);
    if (idx < 0) return;
    selectedIndexRef.current = idx;
    const id = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: idx * ITEM_H, animated: false });
    }, 50);
    return () => clearTimeout(id);
  }, [items, selected]);

  const handleMomentumEnd = (e: { nativeEvent: { contentOffset: { y: number } } }) => {
    const idx = Math.round(e.nativeEvent.contentOffset.y / ITEM_H);
    const clamped = Math.max(0, Math.min(items.length - 1, idx));
    selectedIndexRef.current = clamped;
    onSelect(items[clamped]);
  };

  return (
    <View style={styles.pickerColumn}>
      <Text style={styles.pickerLabel}>{label}</Text>
      <View style={styles.pickerWindow}>
        {/* Selection highlight band */}
        <View pointerEvents="none" style={styles.selectionBand} />

        <ScrollView
          ref={scrollRef}
          showsVerticalScrollIndicator={false}
          snapToInterval={ITEM_H}
          decelerationRate="fast"
          onMomentumScrollEnd={handleMomentumEnd}
          contentContainerStyle={{ paddingVertical: ITEM_H * 2 }}
        >
          {items.map((v) => {
            const isSelected = v === selected;
            return (
              <View key={v} style={styles.pickerItem}>
                <Text style={[styles.pickerItemText, isSelected && styles.pickerItemTextSelected]}>
                  {format ? format(v) : String(v).padStart(2, "0")}
                </Text>
              </View>
            );
          })}
        </ScrollView>

        {/* Fade top */}
        <View pointerEvents="none" style={[styles.fadeMask, styles.fadeMaskTop]} />
        {/* Fade bottom */}
        <View pointerEvents="none" style={[styles.fadeMask, styles.fadeMaskBottom]} />
      </View>
    </View>
  );
}

export default function RestTimerPickerModal({
  visible,
  currentSeconds,
  onConfirm,
  onClose,
}: RestTimerPickerModalProps) {
  const insets = useSafeAreaInsets();
  const initMins = Math.floor(currentSeconds / 60);
  const initSecs = Math.round((currentSeconds % 60) / 5) * 5; // snap to nearest 5s

  const [mins, setMins] = React.useState(initMins);
  const [secs, setSecs] = React.useState(Math.min(initSecs, 55));

  // Reset local state each time the modal opens.
  useEffect(() => {
    if (visible) {
      setMins(Math.floor(currentSeconds / 60));
      setSecs(Math.min(Math.round((currentSeconds % 60) / 5) * 5, 55));
    }
  }, [visible, currentSeconds]);

  const handleConfirm = () => {
    onConfirm(mins * 60 + secs);
    onClose();
  };

  return (
    <Modal
      animationType="slide"
      transparent
      visible={visible}
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropPress} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            Platform.OS === "android"
              ? { paddingBottom: 40 + insets.bottom }
              : null,
          ]}
        >
          <View style={styles.handle} />

          <View style={styles.header}>
            <Text style={styles.title}>Set rest time</Text>
            <Text style={styles.subtitle}>Applied after every logged set.</Text>
          </View>

          <View style={styles.pickers}>
            <DrumPicker
              items={MINUTES}
              selected={mins}
              onSelect={setMins}
              label="min"
            />
            <View style={styles.pickerColon}>
              <Text style={styles.colonText}>:</Text>
            </View>
            <DrumPicker
              items={SECONDS}
              selected={secs}
              onSelect={setSecs}
              label="sec"
              format={(v) => String(v).padStart(2, "0")}
            />
          </View>

          <Pressable
            onPress={handleConfirm}
            style={({ pressed }) => [styles.confirmBtn, pressed && styles.confirmBtnPressed]}
          >
            <Text style={styles.confirmBtnText}>
              Set {mins}:{String(secs).padStart(2, "0")} rest
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdropPress: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  sheet: {
    backgroundColor: "#1a1714",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 24,
    paddingBottom: 40,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: C.borderSoft,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.surfaceStrong,
    alignSelf: "center",
    marginBottom: 20,
  },
  header: {
    alignItems: "center",
    marginBottom: 24,
    gap: 4,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 18,
    color: C.textPrimary,
    letterSpacing: -0.3,
  },
  subtitle: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textMuted,
  },
  pickers: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 0,
    marginBottom: 28,
  },
  pickerColumn: {
    alignItems: "center",
    gap: 8,
  },
  pickerLabel: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1,
    color: C.textMuted,
    textTransform: "uppercase",
  },
  pickerWindow: {
    height: PICKER_H,
    width: 110,
    overflow: "hidden",
    position: "relative",
  },
  selectionBand: {
    position: "absolute",
    left: 8,
    right: 8,
    top: ITEM_H * 2,
    height: ITEM_H,
    borderRadius: 14,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  pickerItem: {
    height: ITEM_H,
    alignItems: "center",
    justifyContent: "center",
  },
  pickerItemText: {
    fontFamily: F.black,
    fontSize: 36,
    letterSpacing: -1,
    color: C.textMuted,
  },
  pickerItemTextSelected: {
    color: C.textPrimary,
  },
  fadeMask: {
    position: "absolute",
    left: 0,
    right: 0,
    height: ITEM_H * 2,
    zIndex: 2,
    pointerEvents: "none",
  },
  fadeMaskTop: {
    top: 0,
    // Gradient from sheet background to transparent — approximated with opacity
    backgroundColor: "rgba(26,23,20,0.72)",
  },
  fadeMaskBottom: {
    bottom: 0,
    backgroundColor: "rgba(26,23,20,0.72)",
  },
  pickerColon: {
    paddingTop: 28,
    paddingHorizontal: 4,
  },
  colonText: {
    fontFamily: F.black,
    fontSize: 32,
    color: C.textMuted,
  },
  confirmBtn: {
    backgroundColor: C.primary,
    borderRadius: 18,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: C.primary,
    shadowOpacity: 0.5,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  confirmBtnPressed: {
    opacity: 0.88,
  },
  confirmBtnText: {
    fontFamily: F.bold,
    fontSize: 16,
    color: "#fff",
  },
});
