import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "../LocalizedText";
import { FitFoModal } from "../../lib/appInsets";
import {
  clearMyLocation,
  setMyLocation,
  type LocationVisibility,
  type MemberLocation,
} from "../../lib/community";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";

/** What a resolved pin looks like before it is saved. */
export interface DraftPin {
  label: string;
  city: string | null;
  region: string | null
  country: string | null;
  lat: number | null;
  lng: number | null;
}

const VISIBILITY_OPTIONS: {
  key: LocationVisibility;
  label: string;
  hint: string;
}[] = [
  {
    key: "community",
    label: "Everyone",
    hint: "Discoverable by any FitFo member in Nearby.",
  },
  { key: "friends", label: "Friends only", hint: "Only people you've added." },
  { key: "off", label: "Hidden", hint: "Saved, but nobody can see it." },
];

/**
 * Reverse-geocode the device's coarse position into a city-level pin.
 *
 * Requests `Low` accuracy on purpose: FitFo only ever stores a ~1 km grid
 * coordinate, so asking the OS for a precise fix would collect more than the
 * feature uses. Returns null when permission is denied or nothing resolves.
 */
export async function resolveCurrentPin(): Promise<DraftPin | null> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== Location.PermissionStatus.GRANTED) {
    return null;
  }
  const position = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Low,
  });
  const { latitude, longitude } = position.coords;

  let city: string | null = null;
  let region: string | null = null;
  let country: string | null = null;
  try {
    const [place] = await Location.reverseGeocodeAsync({ latitude, longitude });
    if (place) {
      city = place.city || place.subregion || place.district || null;
      region = place.region || null;
      country = place.country || null;
    }
  } catch {
    // Reverse geocoding is a nicety — the coordinate alone still works.
  }

  const label =
    [city, region || country].filter(Boolean).join(", ") || "My area";
  return { label, city, region, country, lat: latitude, lng: longitude };
}

interface LocationPinSheetProps {
  visible: boolean;
  accessToken: string | null;
  /** Existing pin, so the sheet opens pre-filled when editing. */
  current: MemberLocation | null;
  themeMode?: ThemeMode;
  onClose: () => void;
  onSaved: (location: MemberLocation | null) => void;
}

/**
 * Add or edit the member's general location pin.
 *
 * Two ways in: "Use my location" (coarse device fix + reverse geocode) or typing
 * a city. Either way what gets stored is a label plus a coordinate the server
 * rounds to roughly a kilometre — enough to find training partners, not enough
 * to find a person.
 */
export function LocationPinSheet({
  visible,
  accessToken,
  current,
  themeMode = "dark",
  onClose,
  onSaved,
}: LocationPinSheetProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();

  const [cityDraft, setCityDraft] = useState("");
  const [pin, setPin] = useState<DraftPin | null>(null);
  const [visibility, setVisibility] = useState<LocationVisibility>("community");
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setPin(null);
    setCityDraft(current?.city || current?.label || "");
    setVisibility(
      current?.visibility && current.visibility !== "off"
        ? current.visibility
        : "community",
    );
  }, [current, visible]);

  const useDeviceLocation = useCallback(async () => {
    setLocating(true);
    setError(null);
    try {
      const resolved = await resolveCurrentPin();
      if (!resolved) {
        setError(
          "Location permission is off. Turn it on in Settings, or type your city instead.",
        );
        return;
      }
      setPin(resolved);
      setCityDraft(resolved.label);
    } catch {
      setError("Couldn't get your location. Type your city instead.");
    } finally {
      setLocating(false);
    }
  }, []);

  const save = useCallback(async () => {
    const typed = cityDraft.trim();
    if (!pin && !typed) {
      setError("Add a city, or use your location.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // A typed city that no longer matches the resolved pin wins — the member
      // edited the label after locating, so honour what they typed.
      const useResolved = pin != null && typed === pin.label;
      const result = await setMyLocation(accessToken, {
        label: typed || pin?.label || null,
        city: useResolved ? pin!.city : typed || null,
        region: useResolved ? pin!.region : null,
        country: useResolved ? pin!.country : null,
        lat: useResolved ? pin!.lat : null,
        lng: useResolved ? pin!.lng : null,
        precision: "city",
        visibility,
      });
      onSaved(result.location);
      onClose();
    } catch (cause: unknown) {
      setError(
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Couldn't save your location.",
      );
    } finally {
      setSaving(false);
    }
  }, [accessToken, cityDraft, onClose, onSaved, pin, visibility]);

  const remove = useCallback(async () => {
    setSaving(true);
    try {
      const result = await clearMyLocation(accessToken);
      onSaved(result.location);
      onClose();
    } catch (cause: unknown) {
      setError(
        cause instanceof Error ? cause.message : "Couldn't remove your location.",
      );
    } finally {
      setSaving(false);
    }
  }, [accessToken, onClose, onSaved]);

  return (
    <FitFoModal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close"
          onPress={onClose}
          style={styles.dismiss}
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 14) + 6 },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.hero}>
            <View style={styles.heroIcon}>
              <Ionicons
                color={theme.colors.primary}
                name="location"
                size={20}
              />
            </View>
            <Text style={styles.title}>Drop a pin</Text>
            <Text style={styles.subtitle}>
              Show the general area you train in so people nearby can find you.
              FitFo only ever stores your city — never your exact spot.
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            disabled={locating}
            onPress={() => void useDeviceLocation()}
            style={({ pressed }) => [
              styles.locateBtn,
              pressed ? styles.pressed : null,
            ]}
          >
            {locating ? (
              <ActivityIndicator color={theme.colors.primary} size="small" />
            ) : (
              <Ionicons
                color={theme.colors.primary}
                name="navigate-outline"
                size={17}
              />
            )}
            <Text style={styles.locateText}>Use my current area</Text>
          </Pressable>

          <Text style={styles.fieldLabel}>Or type it</Text>
          <TextInput
            autoCapitalize="words"
            maxLength={80}
            onChangeText={setCityDraft}
            placeholder="Austin, TX"
            placeholderTextColor={theme.colors.textMuted}
            style={styles.input}
            value={cityDraft}
          />

          <Text style={styles.fieldLabel}>Who can see it</Text>
          <View style={styles.visRow}>
            {VISIBILITY_OPTIONS.map((option) => {
              const active = option.key === visibility;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  key={option.key}
                  onPress={() => setVisibility(option.key)}
                  style={({ pressed }) => [
                    styles.visChip,
                    active ? styles.visChipActive : null,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.visChipText,
                      active ? styles.visChipTextActive : null,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.visHint}>
            {VISIBILITY_OPTIONS.find((o) => o.key === visibility)?.hint}
          </Text>

          {error ? (
            <Text style={styles.error} translate={false}>
              {error}
            </Text>
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={saving}
            onPress={() => void save()}
            style={({ pressed }) => [
              styles.saveBtn,
              pressed || saving ? styles.pressed : null,
            ]}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.saveText}>Save location</Text>
            )}
          </Pressable>

          {current ? (
            <Pressable
              accessibilityRole="button"
              disabled={saving}
              hitSlop={8}
              onPress={() => void remove()}
              style={styles.removeBtn}
            >
              <Text style={styles.removeText}>Remove my location</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    dismiss: { flex: 1 },
    sheet: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: theme.radii.xlarge,
      borderTopRightRadius: theme.radii.xlarge,
      paddingHorizontal: 18,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.surfaceStrong,
      marginBottom: 14,
    },
    pressed: { opacity: 0.8 },
    hero: { alignItems: "center", gap: 6, paddingHorizontal: 6 },
    heroIcon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.coachAccentSoft,
      marginBottom: 2,
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 20,
      letterSpacing: -0.3,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13.5,
      lineHeight: 19,
      textAlign: "center",
    },
    locateBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 16,
      paddingVertical: 13,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.coachAccentSoft,
    },
    locateText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 14.5,
    },
    fieldLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 11.5,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      marginTop: 18,
      marginBottom: 8,
    },
    input: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15.5,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
    },
    visRow: { flexDirection: "row", gap: 8 },
    visChip: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
    },
    visChipActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.coachAccentSoft,
    },
    visChipText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
    },
    visChipTextActive: { color: theme.colors.primary },
    visHint: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 8,
    },
    error: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 12.5,
      lineHeight: 18,
      marginTop: 12,
    },
    saveBtn: {
      marginTop: 18,
      paddingVertical: 15,
      borderRadius: 999,
      alignItems: "center",
      backgroundColor: theme.colors.primary,
    },
    saveText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 15.5 },
    removeBtn: { alignItems: "center", paddingVertical: 13 },
    removeText: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 13.5,
    },
  });
