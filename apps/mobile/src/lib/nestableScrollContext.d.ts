declare module "react-native-draggable-flatlist/lib/module/context/nestableScrollContainerContext" {
  import type React from "react";
  import type { ScrollView } from "react-native-gesture-handler";
  import type { SharedValue } from "react-native-reanimated";

  export function useNestableScrollContainerContext():
    | {
        outerScrollEnabled: boolean;
        setOuterScrollEnabled: React.Dispatch<React.SetStateAction<boolean>>;
        outerScrollOffset: SharedValue<number>;
        scrollViewSize: SharedValue<number>;
        scrollableRef: React.RefObject<ScrollView>;
        containerSize: SharedValue<number>;
      }
    | undefined;
}
