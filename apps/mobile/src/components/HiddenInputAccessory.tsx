import { InputAccessoryView, Platform, View } from "react-native";

export const HIDDEN_INPUT_ACCESSORY_ID = "fitfo-hidden-input-accessory";

/** Replaces iOS multiline TextInput Done/chevron toolbar with an empty strip. */
export function HiddenInputAccessory() {
  if (Platform.OS !== "ios") return null;
  return (
    <InputAccessoryView nativeID={HIDDEN_INPUT_ACCESSORY_ID}>
      <View style={{ height: 0 }} />
    </InputAccessoryView>
  );
}

export function hiddenInputAccessoryProps(): { inputAccessoryViewID?: string } {
  return Platform.OS === "ios" ? { inputAccessoryViewID: HIDDEN_INPUT_ACCESSORY_ID } : {};
}
