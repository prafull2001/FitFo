/** Match corpus_chat._replace_em_dashes — keep UI copy free of em/en dashes. */
export function replaceEmDashes(text: string): string {
  if (!text) return "";
  const trimmed = text.trim();
  // Empty-state / placeholder that is only a dash → ASCII hyphen.
  if (/^[\u2014\u2013]+$/.test(trimmed)) {
    return "-";
  }
  let cleaned = text.replace(/\s*\u2014\s*/g, ", ");
  cleaned = cleaned.replace(/\s*\u2013\s*/g, ", ");
  cleaned = cleaned.replace(/\s*,\s*,\s*/g, ", ");
  cleaned = cleaned.replace(/\s{2,}/g, " ");
  return cleaned.trim();
}
