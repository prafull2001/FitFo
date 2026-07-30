import {
  Fragment,
  forwardRef,
  isValidElement,
  useEffect,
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
import { replaceEmDashes } from "../lib/replaceEmDashes";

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
  return preserveOuterWhitespace(
    source,
    replaceEmDashes(translateString(core)),
  );
}

/** Scrub em/en dashes from any string node shown in the UI. */
function scrubNode(node: ReactNode): ReactNode {
  if (typeof node === "string") {
    return replaceEmDashes(node);
  }
  if (typeof node === "number" || node == null || typeof node === "boolean") {
    return node;
  }
  if (Array.isArray(node)) {
    if (node.every(isPrimitiveTextNode)) {
      return replaceEmDashes(node.map((part) => String(part)).join(""));
    }
    return node.map((child, index) => {
      if (isValidElement(child)) {
        return child;
      }
      return <Fragment key={index}>{scrubNode(child)}</Fragment>;
    });
  }
  return node;
}

function isPrimitiveTextNode(node: ReactNode): node is string | number {
  return typeof node === "string" || typeof node === "number";
}

function collectTranslatableCores(node: ReactNode, out: Set<string>) {
  if (typeof node === "string") {
    const core = node.trim();
    if (core) {
      out.add(core);
    }
    return;
  }
  if (typeof node === "number") {
    out.add(String(node));
    return;
  }
  if (node == null || typeof node === "boolean") {
    return;
  }
  if (Array.isArray(node)) {
    if (node.every(isPrimitiveTextNode)) {
      const core = node.map((part) => String(part)).join("").trim();
      if (core) {
        out.add(core);
      }
      return;
    }
    for (const child of node) {
      if (isValidElement(child)) {
        continue;
      }
      collectTranslatableCores(child, out);
    }
    return;
  }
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
  return resolveTextFontStyle(style);
}

export function Text({
  children,
  translate = true,
  style,
  ...props
}: LocalizedTextProps) {
  const { translateString, queueTranslation } = useLocalization();

  useEffect(() => {
    if (!translate) {
      return;
    }
    const pending = new Set<string>();
    collectTranslatableCores(children, pending);
    for (const source of pending) {
      queueTranslation(source);
    }
  }, [children, queueTranslation, translate]);

  return (
    <NativeText {...props} style={mergeSatoshiFontStyle(style)}>
      {translate
        ? localizeNode(children, translateString)
        : scrubNode(children)}
    </NativeText>
  );
}

export type TextInput = NativeTextInputRef;

export const TextInput = forwardRef<NativeTextInputRef, LocalizedTextInputProps>(
  function TextInput(
    { placeholder, translatePlaceholder = true, systemFont = false, style, ...props },
    ref,
  ) {
    const { translateString, queueTranslation } = useLocalization();
    const localizedPlaceholder =
      typeof placeholder === "string"
        ? translatePlaceholder
          ? localizeString(placeholder, translateString)
          : replaceEmDashes(placeholder)
        : placeholder;

    useEffect(() => {
      if (!translatePlaceholder || typeof placeholder !== "string") {
        return;
      }
      const core = placeholder.trim();
      if (core) {
        queueTranslation(core);
      }
    }, [placeholder, queueTranslation, translatePlaceholder]);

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
