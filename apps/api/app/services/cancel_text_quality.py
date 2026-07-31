"""Lightweight friction checks for cancellation free-text answers.

Keeps the bar low enough for imperfect English, but rejects keyboard smash,
filler, and copy-paste of the question. Used by coaching exit surveys and
FitFo Pro cancel feedback.
"""

from __future__ import annotations

import re
from typing import Optional

_FILLER = re.compile(
    r"^(n/?a|na|none|nothing|idk|i\s*don'?t\s*know|nope|no|yes|asdf+|qwer+|zxcv+|"
    r"test|testing|blah|meh|ok|okay|fine|whatever|same|see\s*above|dunno|"
    r"not\s*sure|no\s*comment|skip|pass)[.!?\s]*$",
    re.I,
)
_REPEATED_CHAR = re.compile(r"(.)\1{5,}")
_REPEATED_WORD = re.compile(r"\b(\w+)(?:\s+\1){3,}\b", re.I)
_KEYBOARD_RUN = re.compile(
    r"(asdf|qwer|zxcv|hjkl|poiuy|fghjk|12345|aaaaa|bbbbb)",
    re.I,
)
_WORD_RE = re.compile(r"[a-zA-Z']{2,}")
_VOWELS = set("aeiouy")


def clean_text(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip())


def text_quality_issue(
    text: str,
    *,
    min_chars: int,
    min_words: int = 10,
    min_unique_words: int = 7,
    prompt: str = "",
) -> Optional[str]:
    """Return a short user-facing error, or None when the answer looks real."""
    cleaned = clean_text(text)
    if len(cleaned) < min_chars:
        return f"Write at least {min_chars} characters ({len(cleaned)} so far)."
    if _FILLER.match(cleaned):
        return "Please give a real answer, not a short filler."
    if _REPEATED_CHAR.search(cleaned) or _REPEATED_WORD.search(cleaned):
        return "That looks like filler. Write a real answer in your own words."
    if _KEYBOARD_RUN.search(cleaned):
        return "That doesn't look like real words. Please write a normal answer."

    words = _WORD_RE.findall(cleaned)
    if len(words) < min_words:
        return (
            f"Use at least {min_words} real words so we can understand "
            f"({len(words)} so far)."
        )
    unique = {w.lower() for w in words}
    if len(unique) < min_unique_words:
        return "Use more specific wording — don't repeat the same few words."

    # Reject consonant soup / random letter spam (needs enough vowels for English).
    letters = [c.lower() for c in cleaned if c.isalpha()]
    if letters:
        vowel_count = sum(1 for c in letters if c in _VOWELS)
        vowel_ratio = vowel_count / len(letters)
        if vowel_ratio < 0.18 or vowel_ratio > 0.72:
            return "That doesn't look like real words. Please write a normal answer."

    words_without_vowels = 0
    for w in words:
        letters_w = [c for c in w.lower() if c.isalpha()]
        if letters_w and not any(c in _VOWELS for c in letters_w):
            words_without_vowels += 1
    if words and words_without_vowels / len(words) > 0.35:
        return "That doesn't look like real words. Please write a normal answer."

    if prompt:
        prompt_words = {w.lower() for w in _WORD_RE.findall(prompt) if len(w) >= 3}
        overlap = sum(1 for w in unique if w in prompt_words)
        if prompt_words and overlap >= max(6, int(len(unique) * 0.7)):
            return "Don't paste the question back. Answer in your own words."

    return None
