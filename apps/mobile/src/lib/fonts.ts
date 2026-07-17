import React, { type ReactElement } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  TextInput,
  type StyleProp,
  type TextStyle,
} from "react-native";

// ─── Font family tokens ────────────────────────────────────────────────────
//
// Body — Satoshi (Fontshare), clean modern grotesk. Handles all UI chrome,
// labels, buttons, copy. Loaded in App.tsx via expo-font and embedded natively
// via the expo-font config plugin (assets/fonts/*.ttf).
//
// Display — Clash Display (Fontshare), editorial display type for hero
// headlines and brand moments.
//
// Satoshi only ships 300/400/500/700/900, so extraBold (800) and semiBold
// (600) get mapped to the nearest available weight.

export const F = {
  display:         "ClashDisplay-Semibold",
  displayMedium:   "ClashDisplay-Medium",
  displayLight:    "ClashDisplay-Medium",

  black:           "Satoshi-Black",
  extraBold:       "Satoshi-Bold",   // Satoshi has no 800; use 700.
  bold:            "Satoshi-Bold",
  semiBold:        "Satoshi-Medium", // Satoshi has no 600; use 500.
  medium:          "Satoshi-Medium",
  regular:         "Satoshi-Regular",

  condensedBlack:  "ClashDisplay-Semibold",
  condensedBold:   "ClashDisplay-Medium",
} as const;

/** Satoshi body weights bundled with the app (TTF — matches native expo-font embed). */
export const SATOSHI_FONT_ASSETS = {
  "Satoshi-Regular": require("../../assets/fonts/Satoshi-Regular.ttf"),
  "Satoshi-Medium": require("../../assets/fonts/Satoshi-Medium.ttf"),
  "Satoshi-Bold": require("../../assets/fonts/Satoshi-Bold.ttf"),
  "Satoshi-Black": require("../../assets/fonts/Satoshi-Black.ttf"),
} as const;

// ─── Font weight → Satoshi family map ──────────────────────────────────────
//
// Custom font files in React Native do NOT auto-synthesize weights — setting
// `fontWeight: "900"` on a style that uses "Satoshi-Regular" keeps the same
// thin strokes. We have to pick the right family per weight.

const WEIGHT_TO_FAMILY: Record<string, string> = {
  "100": "Satoshi-Regular",
  "200": "Satoshi-Regular",
  "300": "Satoshi-Regular",
  "400": "Satoshi-Regular",
  "500": "Satoshi-Medium",
  "600": "Satoshi-Medium",  // No 600; collapse to 500.
  "700": "Satoshi-Bold",
  "800": "Satoshi-Bold",    // No 800; collapse to 700.
  "900": "Satoshi-Black",
  normal: "Satoshi-Regular",
  bold: "Satoshi-Bold",
};

function isBundledCustomFamily(family: string): boolean {
  return (
    family.startsWith("Satoshi-") || family.startsWith("ClashDisplay-")
  );
}

function familyForWeight(weight: TextStyle["fontWeight"] | undefined): string {
  const key = weight != null ? String(weight) : "400";
  return WEIGHT_TO_FAMILY[key] || "Satoshi-Regular";
}

/**
 * Fabric-safe Satoshi/Clash mapping for wrapped Text / TextInput.
 *
 * On Android, pairing a single-face custom `fontFamily` (e.g. Satoshi-Bold)
 * with `fontWeight` makes React Native look for a missing face and fall back
 * to Roboto — so we strip `fontWeight` once the correct file is selected.
 */
export function resolveTextFontStyle(
  style: StyleProp<TextStyle>,
): StyleProp<TextStyle> {
  const flattened = StyleSheet.flatten(style) as TextStyle | undefined;
  if (!flattened) {
    return { fontFamily: "Satoshi-Regular" };
  }

  const existingFamily = flattened.fontFamily;
  if (existingFamily && !isBundledCustomFamily(existingFamily)) {
    // System / icon / emoji fonts — leave alone.
    return style;
  }

  const family = existingFamily || familyForWeight(flattened.fontWeight);

  if (Platform.OS !== "android") {
    if (existingFamily) {
      return style;
    }
    return [{ fontFamily: family }, style];
  }

  // Android: rebuild without fontWeight so the exact bundled face is used.
  const { fontWeight: _omitWeight, ...rest } = flattened;
  return {
    ...rest,
    fontFamily: family,
  };
}

function patchComponent(component: unknown): void {
  const target = component as { render?: (...args: unknown[]) => unknown };
  const originalRender = target.render;
  if (typeof originalRender !== "function") {
    return;
  }
  try {
    // RN New Architecture / React 19: `render` may be a non-configurable accessor.
    // Throwing here during App load prevents `main` registration and crashes the bundle.
    target.render = function patchedRender(...args: unknown[]) {
      const origin = originalRender.apply(this, args) as ReactElement<{ style?: unknown }> | null;
      if (!origin || typeof origin !== "object" || !("props" in origin)) {
        return origin;
      }
      const originalStyle = origin.props.style as StyleProp<TextStyle>;
      const nextStyle = resolveTextFontStyle(originalStyle);
      if (nextStyle === originalStyle) {
        return origin;
      }
      return React.cloneElement(origin, {
        style: nextStyle,
      });
    };
  } catch {
    // Fall back to defaultProps only below (often all that survives on Fabric).
  }
}

function applyDefaultPropsFallback(component: unknown): void {
  try {
    const target = component as {
      defaultProps?: { style?: unknown };
    };
    target.defaultProps = target.defaultProps || {};
    const prev = target.defaultProps.style;
    target.defaultProps.style = prev
      ? [{ fontFamily: "Satoshi-Regular" }, prev]
      : { fontFamily: "Satoshi-Regular" };
  } catch {
    // React 19 + Fabric: legacy defaultProps mutate may be blocked; explicit `fontFamily` in styles still applies.
  }
}

let applied = false;

function shouldSkipGlobalTextPatch(): boolean {
  const g = globalThis as { nativeFabricUIManager?: unknown };
  // RN New Architecture: host `Text` / `TextInput` are sealed; assigning
  // `.render` or mutating `.defaultProps` can throw Hermes-side and abort the
  // whole bundle (`"main" has not been registered`), even though strict-mode JS
  // assignment usually surfaces as a caught TypeError — skip patching entirely on Fabric.
  return typeof g.nativeFabricUIManager !== "undefined";
}

/**
 * Best-effort global Satoshi mapping: patches `Text` / `TextInput` on legacy
 * (Paper) when the runtime allows it. Skipped entirely on Fabric (New
 * Architecture) — rely on LocalizedText / explicit `fontFamily` (typically `F.*`).
 */
export function applyDefaultFont(): void {
  if (applied) {
    return;
  }
  applied = true;
  if (shouldSkipGlobalTextPatch()) {
    return;
  }
  patchComponent(Text);
  patchComponent(TextInput);
  applyDefaultPropsFallback(Text);
  applyDefaultPropsFallback(TextInput);
}
