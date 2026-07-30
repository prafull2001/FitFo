import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  InteractionManager,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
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
  /** Render inside an existing modal instead of opening another RN Modal. */
  embedded?: boolean;
}

export function FoodBarcodeScanModal({
  visible,
  onClose,
  onScanned,
  themeMode = "dark",
  embedded = false,
}: FoodBarcodeScanModalProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const [permission, requestPermission] = useCameraPermissions();
  const [scannedValue, setScannedValue] = useState<string | null>(null);
  const [mountError, setMountError] = useState<string | null>(null);
  const lastScanRef = useRef<{ value: string; at: number } | null>(null);
  const closingRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      setScannedValue(null);
      setMountError(null);
      lastScanRef.current = null;
      closingRef.current = false;
      return;
    }
    void requestPermission();
  }, [requestPermission, visible]);

  const handleBarcode = useCallback(
    (result: BarcodeScanningResult) => {
      if (closingRef.current) return;
      const value = result.data?.trim();
      if (!value) return;

      const now = Date.now();
      const last = lastScanRef.current;
      if (last && last.value === value && now - last.at < SCAN_COOLDOWN_MS) {
        return;
      }
      lastScanRef.current = { value, at: now };
      closingRef.current = true;
      setScannedValue(value);
      InteractionManager.runAfterInteractions(() => {
        onScanned(value);
      });
    },
    [onScanned],
  );

  const openSettings = () => {
    void Linking.openSettings();
  };

  if (!visible) {
    return null;
  }

  const content = (
    <View style={[s.root, embedded ? s.embeddedRoot : null]}>
      {permission?.granted && !mountError ? (
        <CameraView
          barcodeScannerSettings={{ barcodeTypes: [...FOOD_BARCODE_TYPES] }}
          facing="back"
          onBarcodeScanned={scannedValue ? undefined : handleBarcode}
          onMountError={({ message }) => {
            setMountError(message || "Couldn't start the camera.");
          }}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <View style={s.permissionCard}>
          <Ionicons color={c.primary} name="barcode-outline" size={34} />
          <Text style={s.permissionTitle}>
            {mountError ? "Camera unavailable" : "Camera access needed"}
          </Text>
          <Text style={s.permissionBody}>
            {mountError ??
              "FitFo uses your camera to scan food barcodes and pull nutrition from our database."}
          </Text>
          {mountError ? (
            <Pressable onPress={onClose} style={s.primaryBtn}>
              <Text style={s.primaryBtnText}>Close</Text>
            </Pressable>
          ) : permission?.canAskAgain ? (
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
        <Pressable accessibilityLabel="Close barcode scanner" hitSlop={10} onPress={onClose} style={s.roundBtn}>
          <Ionicons color="#0A0A0A" name="chevron-back" size={20} />
        </Pressable>
        <Text style={s.topTitle}>Food Scanner</Text>
        <Pressable accessibilityLabel="Close barcode scanner" hitSlop={10} onPress={onClose} style={s.roundBtn}>
          <Ionicons color="#0A0A0A" name="close" size={18} />
        </Pressable>
      </View>

      {permission?.granted && !mountError ? (
        <View style={s.overlay} pointerEvents="none">
          <View style={s.frame}>
            <View style={[s.frameCorner, s.frameTL]} />
            <View style={[s.frameCorner, s.frameTR]} />
            <View style={[s.frameCorner, s.frameBL]} />
            <View style={[s.frameCorner, s.frameBR]} />
          </View>
          <Text style={s.hint}>Line up the barcode</Text>
          {scannedValue ? (
            <Text style={s.foundText}>Found {scannedValue.replace(/\D/g, "") || scannedValue}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  if (embedded) {
    return content;
  }

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen" visible>
      {content}
    </FitFoModal>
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
    embeddedRoot: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 30,
    },
    topBar: {
      position: "absolute",
      top: 54,
      left: 16,
      right: 16,
      zIndex: 2,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    roundBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.92)",
    },
    topTitle: {
      fontFamily: F.semiBold,
      fontSize: 16,
      color: "#FFFFFF",
    },
    overlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 28,
      gap: 16,
    },
    hint: {
      fontFamily: F.medium,
      fontSize: 15,
      color: "#fff",
      textAlign: "center",
    },
    frame: {
      width: "78%",
      maxWidth: 300,
      height: 180,
      position: "relative",
    },
    frameCorner: {
      position: "absolute",
      width: 28,
      height: 28,
      borderColor: "#FFFFFF",
    },
    frameTL: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 6 },
    frameTR: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 6 },
    frameBL: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 6 },
    frameBR: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 6 },
    foundText: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: c.primaryBright,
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
