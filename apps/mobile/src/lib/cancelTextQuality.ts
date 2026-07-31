/**
 * Client-side friction for cancel free-text. Mirrors
 * apps/api/app/services/cancel_text_quality.py (server still enforces).
 */

const FILLER =
  /^(n\/?a|na|none|nothing|idk|i\s*don'?t\s*know|nope|no|yes|asdf+|qwer+|zxcv+|test|testing|blah|meh|ok|okay|fine|whatever|same|see\s*above|dunno|not\s*sure|no\s*comment|skip|pass)[.!?\s]*$/i;
const REPEATED_CHAR = /(.)\1{5,}/;
const REPEATED_WORD = /\b(\w+)(?:\s+\1){3,}\b/i;
const KEYBOARD_RUN =
  /(asdf|qwer|zxcv|hjkl|poiuy|fghjk|12345|aaaaa|bbbbb)/i;
const WORD_RE = /[a-zA-Z']{2,}/g;
const VOWELS = new Set("aeiouy");

export function cleanCancelText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Count of 2+ letter alphabetic tokens (same rule as quality checks). */
export function countCancelWords(value: string): number {
  return cleanCancelText(value).match(/[a-zA-Z']{2,}/g)?.length ?? 0;
}

export function cancelTextQualityIssue(
  text: string,
  opts: {
    minChars: number;
    minWords?: number;
    minUniqueWords?: number;
    prompt?: string;
  },
): string | null {
  const cleaned = cleanCancelText(text);
  const minChars = opts.minChars;
  const minWords = opts.minWords ?? 10;
  const minUniqueWords = opts.minUniqueWords ?? 7;
  const prompt = opts.prompt ?? "";

  if (cleaned.length < minChars) {
    return `Write at least ${minChars} characters (${cleaned.length} so far).`;
  }
  if (FILLER.test(cleaned)) {
    return "Please give a real answer, not a short filler.";
  }
  if (REPEATED_CHAR.test(cleaned) || REPEATED_WORD.test(cleaned)) {
    return "That looks like filler. Write a real answer in your own words.";
  }
  if (KEYBOARD_RUN.test(cleaned)) {
    return "That doesn't look like real words. Please write a normal answer.";
  }

  const words = cleaned.match(WORD_RE) ?? [];
  if (words.length < minWords) {
    return `Use at least ${minWords} real words so we can understand (${words.length} so far).`;
  }
  const unique = new Set(words.map((w) => w.toLowerCase()));
  if (unique.size < minUniqueWords) {
    return "Use more specific wording — don't repeat the same few words.";
  }

  const letters = cleaned.toLowerCase().replace(/[^a-z]/g, "");
  if (letters.length > 0) {
    let vowels = 0;
    for (const c of letters) {
      if (VOWELS.has(c)) vowels += 1;
    }
    const ratio = vowels / letters.length;
    if (ratio < 0.18 || ratio > 0.72) {
      return "That doesn't look like real words. Please write a normal answer.";
    }
  }

  let noVowelWords = 0;
  for (const w of words) {
    const lettersW = w.toLowerCase().replace(/[^a-z]/g, "");
    if (lettersW && ![...lettersW].some((c) => VOWELS.has(c))) {
      noVowelWords += 1;
    }
  }
  if (words.length > 0 && noVowelWords / words.length > 0.35) {
    return "That doesn't look like real words. Please write a normal answer.";
  }

  if (prompt) {
    const promptWords = new Set(
      (prompt.match(WORD_RE) ?? [])
        .filter((w) => w.length >= 3)
        .map((w) => w.toLowerCase()),
    );
    let overlap = 0;
    for (const w of unique) {
      if (promptWords.has(w)) overlap += 1;
    }
    if (promptWords.size > 0 && overlap >= Math.max(6, Math.floor(unique.size * 0.7))) {
      return "Don't paste the question back. Answer in your own words.";
    }
  }

  return null;
}
