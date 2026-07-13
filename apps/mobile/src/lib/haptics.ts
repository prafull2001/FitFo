import * as Haptics from "expo-haptics";

import { shouldFireHaptic } from "./hapticsDebounce";

export type { HapticKind } from "./hapticsDebounce";
export { shouldFireHaptic } from "./hapticsDebounce";

async function runHaptic(task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch {
    // Simulators and some devices lack a Taptic Engine / vibrator.
  }
}

/** Set successfully logged during an active workout. */
export function hapticSetLogged(): void {
  if (!shouldFireHaptic("setLogged")) {
    return;
  }
  void runHaptic(() =>
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  );
}

/** Rest timer naturally reached zero (not skip / manual continue). */
export function hapticRestComplete(): void {
  if (!shouldFireHaptic("restComplete")) {
    return;
  }
  void runHaptic(() =>
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  );
}

/** Lightweight UI acknowledgement (nutrition chips, toggles). */
export function hapticSelection(): void {
  if (!shouldFireHaptic("selection")) {
    return;
  }
  void runHaptic(() => Haptics.selectionAsync());
}

/** Alias for subtle taps — same debounce lane as selection. */
export function hapticLightTap(): void {
  hapticSelection();
}
