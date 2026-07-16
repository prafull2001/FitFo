import {
  Fragment,
  forwardRef,
  isValidElement,
  type ElementRef,
  type ReactNode,
} from "react";
import {
  Text as NativeText,
  TextInput as NativeTextInput,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
} from "react-native";

import { resolveTextFontStyle } from "../lib/fonts";
import { useLocalization } from "../lib/localization";

type NativeTextInputRef = ElementRef<typeof NativeTextInput>;

interface LocalizedTextProps extends TextProps {
  translate?: boolean;
}

interface LocalizedTextInputProps extends TextInputProps {
  translatePlaceholder?: boolean;
  /**
   * Skip Satoshi so the system font can render emoji / Genmoji fallbacks.
   * Use on chat composers — custom fonts often turn stickers into U+FFFC.
   */
  systemFont?: boolean;
}

function preserveOuterWhitespace(source: string, translated: string): string {
  const leading = source.match(/^\s*/)?.[0] ?? "";
  const trailing = source.match(/\s*$/)?.[0] ?? "";
  return `${leading}${translated.trim()}${trailing}`;
}

function localizeString(source: string, translateString: (value: string) => string): string {
  const core = source.trim();
  if (!core) {
    return source;
  }
  return preserveOuterWhitespace(source, translateString(core));
}

function isPrimitiveTextNode(node: ReactNode): node is string | number {
  return typeof node === "string" || typeof node === "number";
}

function localizeNode(
  node: ReactNode,
  translateString: (value: string) => string,
): ReactNode {
  if (typeof node === "string") {
    return localizeString(node, translateString);
  }
  if (typeof node === "number" || node == null || typeof node === "boolean") {
    return node;
  }
  if (Array.isArray(node)) {
    if (node.every(isPrimitiveTextNode)) {
      return localizeString(node.map((part) => String(part)).join(""), translateString);
    }
    return node.map((child, index) => {
      if (isValidElement(child)) {
        return child;
      }
      return (
        <Fragment key={index}>
          {localizeNode(child, translateString)}
        </Fragment>
      );
    });
  }
  return node;
}

function mergeSatoshiFontStyle(style: StyleProp<TextStyle>) {
  const fontStyle = resolveTextFontStyle(style);
  return fontStyle ? [fontStyle, style] : style;
}

export function Text({
  children,
  translate = true,
  style,
  ...props
}: LocalizedTextProps) {
  const { translateString } = useLocalization();
  return (
    <NativeText {...props} style={mergeSatoshiFontStyle(style)}>
      {translate ? localizeNode(children, translateString) : children}
    </NativeText>
  );
}

export type TextInput = NativeTextInputRef;

export const TextInput = forwardRef<NativeTextInputRef, LocalizedTextInputProps>(
  function TextInput(
    { placeholder, translatePlaceholder = true, systemFont = false, style, ...props },
    ref,
  ) {
    const { translateString } = useLocalization();
    const localizedPlaceholder =
      translatePlaceholder && typeof placeholder === "string"
        ? localizeString(placeholder, translateString)
        : placeholder;

    return (
      <NativeTextInput
        {...props}
        ref={ref}
        style={systemFont ? style : mergeSatoshiFontStyle(style)}
        placeholder={localizedPlaceholder}
      />
    );
  },
);
