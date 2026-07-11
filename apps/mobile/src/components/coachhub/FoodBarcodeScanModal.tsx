import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, View } from "react-native";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

const FOOD_BARCODE_TYPES = ["ean13", "ean8", "upc_a", "upc_e", "code128"] as const;
const SCAN_COOLDOWN_MS = 2200;

interface FoodBarcodeScanModalProps {
  visible: boolean;
  onClose: () => void;
  onScanned: (value: string) => void;
  themeMode?: ThemeMode;
}

export function FoodBarcodeScanModal({
  visible,
  onClose,
  onScanned,
  themeMode = "dark",
}: FoodBarcodeScanModalProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const [permission, requestPermission] = useCameraPermissions();
  const [scannedValue, setScannedValue] = useState<string | null>(null);
  const lastScanRef = useRef<{ value: string; at: number } | null>(null);

  useEffect(() => {
    if (!visible) {
      setScannedValue(null);
      lastScanRef.current = null;
      return;
    }
    if (!permission?.granted) {
      void requestPermission();
    }
  }, [permission?.granted, requestPermission, visible]);

  const handleBarcode = useCallback(
    (result: BarcodeScanningResult) => {
      const value = result.data?.trim();
      if (!value) return;

      const now = Date.now();
      const last = lastScanRef.current;
      if (last && last.value === value && now - last.at < SCAN_COOLDOWN_MS) {
        return;
      }
      lastScanRef.current = { value, at: now };
      setScannedValue(value);
      onScanned(value);
    },
    [onScanned],
  );

  const openSettings = () => {
    void Linking.openSettings();
  };

  return (
    <Modal animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen" visible={visible}>
      <View style={s.root}>
        {permission?.granted ? (
          <CameraView
            barcodeScannerSettings={{ barcodeTypes: [...FOOD_BARCODE_TYPES] }}
            facing="back"
            onBarcodeScanned={scannedValue ? undefined : handleBarcode}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={s.permissionCard}>
            <Ionicons color={c.primary} name="barcode-outline" size={34} />
            <Text style={s.permissionTitle}>Camera access needed</Text>
            <Text style={s.permissionBody}>
              FitFo uses your camera to scan food barcodes and pull nutrition from our database.
            </Text>
            {permission?.canAskAgain ? (
              <Pressable onPress={() => void requestPermission()} style={s.primaryBtn}>
                <Text style={s.primaryBtnText}>Allow camera</Text>
              </Pressable>
            ) : (
              <Pressable onPress={openSettings} style={s.primaryBtn}>
                <Text style={s.primaryBtnText}>Open Settings</Text>
              </Pressable>
            )}
          </View>
        )}

        <View style={s.topBar}>
          <Pressable accessibilityLabel="Close barcode scanner" hitSlop={10} onPress={onClose} style={s.closeBtn}>
            <Ionicons color={c.textPrimary} name="close" size={22} />
          </Pressable>
        </View>

        {permission?.granted ? (
          <View style={s.overlay} pointerEvents="none">
            <Text style={s.eyebrow}>Scan barcode</Text>
            <Text style={s.hint}>Line up the barcode inside the frame</Text>
            <View style={s.frame} />
            {scannedValue ? (
              <Text style={s.foundText}>Found {scannedValue.replace(/\D/g, "") || scannedValue}</Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const createStyles = (mode: ThemeMode) => {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: "#000",
    },
    topBar: {
      position: "absolute",
      top: 54,
      right: 18,
      zIndex: 2,
    },
    closeBtn: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    overlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 28,
      gap: 10,
    },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: c.primary,
    },
    hint: {
      fontFamily: F.medium,
      fontSize: 15,
      color: "#fff",
      textAlign: "center",
      marginBottom: 18,
    },
    frame: {
      width: "88%",
      maxWidth: 340,
      height: 148,
      borderRadius: 18,
      borderWidth: 2,
      borderColor: "rgba(255,111,34,0.9)",
      backgroundColor: "rgba(0,0,0,0.12)",
    },
    foundText: {
      marginTop: 16,
      fontFamily: F.semiBold,
      fontSize: 13,
      color: "#fff",
    },
    permissionCard: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      paddingHorizontal: 28,
      backgroundColor: c.background,
    },
    permissionTitle: {
      fontFamily: F.bold,
      fontSize: 20,
      color: c.textPrimary,
      textAlign: "center",
    },
    permissionBody: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: c.textMuted,
      textAlign: "center",
    },
    primaryBtn: {
      marginTop: 8,
      minHeight: 48,
      borderRadius: 14,
      paddingHorizontal: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
    },
    primaryBtnText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.surface,
    },
  });
};
