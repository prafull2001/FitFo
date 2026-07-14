import type React from "react";
import type { ScrollView } from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";

/**
 * react-native-draggable-flatlist doesn't export its nestable-scroll context
 * from the package root, so we have to reach into a build directory. Two
 * hazards with a bare deep re-export:
 *   1. The package's `main` is lib/commonjs, so NestableScrollContainer et al.
 *      resolve through the commonjs build — deep-importing lib/module loads a
 *      SECOND copy of the context, and useContext then reads a different
 *      instance than the provider writes (hook silently returns undefined).
 *   2. If the internal path moves in an upgrade, a static import throws at
 *      module-eval time and takes down every screen that imports this file.
 * So: require the commonjs build first (matching the components), fall back to
 * the module build, and degrade to undefined — which every caller handles.
 */

export interface NestableScrollContainerContextValue {
  outerScrollEnabled: boolean;
  setOuterScrollEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  outerScrollOffset: SharedValue<number>;
  scrollViewSize: SharedValue<number>;
  scrollableRef: React.RefObject<ScrollView>;
  containerSize: SharedValue<number>;
}

type ContextHook = () => NestableScrollContainerContextValue | undefined;

const noopHook: ContextHook = () => undefined;

function resolveHook(): ContextHook {
  /* eslint-disable @typescript-eslint/no-var-requires */
  try {
    const mod = require("react-native-draggable-flatlist/lib/commonjs/context/nestableScrollContainerContext");
    if (typeof mod?.useNestableScrollContainerContext === "function") {
      return mod.useNestableScrollContainerContext;
    }
  } catch {
    // fall through to the module build
  }
  try {
    const mod = require("react-native-draggable-flatlist/lib/module/context/nestableScrollContainerContext");
    if (typeof mod?.useNestableScrollContainerContext === "function") {
      return mod.useNestableScrollContainerContext;
    }
  } catch {
    // library layout changed — degrade to "no nestable container"
  }
  /* eslint-enable @typescript-eslint/no-var-requires */
  return noopHook;
}

// Resolved once at module load; stable across renders so calling it inside
// components does not violate the rules of hooks.
export const useNestableScrollContainerContext: ContextHook = resolveHook();
