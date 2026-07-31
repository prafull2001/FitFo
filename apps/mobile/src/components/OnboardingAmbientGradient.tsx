import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet } from "react-native";

/** Warm orange ambient wash used on personality reveal — shared across onboarding. */
export function OnboardingAmbientGradient() {
  return (
    <LinearGradient
      colors={[
        "rgba(255,64,32,0.18)",
        "rgba(0,0,0,0)",
        "rgba(255,111,34,0.10)",
      ]}
      pointerEvents="none"
      style={StyleSheet.absoluteFillObject}
    />
  );
}
