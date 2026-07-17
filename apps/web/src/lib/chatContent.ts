/** Strip U+FFFC left by Genmoji/stickers when pasted into chat. */
export function prepareChatContent(raw: string): string {
  return (raw || "").replace(/\uFFFC/g, "").trim();
}
