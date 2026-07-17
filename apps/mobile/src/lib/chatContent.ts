/**
 * Chat content helpers.
 *
 * iOS Genmoji / stickers / rich paste and some Android emoji spans land in
 * TextInput as U+FFFC (OBJECT REPLACEMENT CHARACTER). That shows up as [OBJ]
 * in web/chat UIs once stored. Strip it before send and when rendering.
 */

const OBJECT_REPLACEMENT = /\uFFFC/g;

/** Remove object-replacement placeholders left by unsupported emoji/stickers. */
export function stripObjectReplacementChars(value: string): string {
  return (value || "").replace(OBJECT_REPLACEMENT, "");
}

/** Normalize draft text before POST — strip FFFC and trim. */
export function prepareChatContent(raw: string): string {
  return stripObjectReplacementChars(raw).trim();
}
