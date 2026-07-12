"""Live-chat profanity censoring.

Server-side masking so every polling client (mobile, web, public) sees clean
text and a modified client can't bypass it. ``censor`` masks banned words to
their first letter followed by ``*`` (``fuck`` -> ``f***``) while leaving the
rest of the message intact. Whole-word matching only, tolerant of common
obfuscation (interior separators like ``f u c k`` and basic leet substitutions
like ``sh1t`` / ``@ss``).
"""

from __future__ import annotations

import re
from typing import Dict, List

# Curated built-in list of strong English profanity and slurs. Whole-word
# matching keeps innocuous words safe (e.g. "class" is never censored for
# containing "ass"). Add compound forms explicitly rather than relying on
# substring matches.
_BANNED_WORDS: List[str] = [
    "anus",
    "arse",
    "arsehole",
    "ass",
    "asshole",
    "asshat",
    "bastard",
    "bitch",
    "bitches",
    "bollocks",
    "boner",
    "bullshit",
    "chink",
    "cock",
    "coon",
    "cunt",
    "damn",
    "dick",
    "dickhead",
    "dildo",
    "douche",
    "douchebag",
    "dyke",
    "fag",
    "faggot",
    "fuck",
    "fucked",
    "fucker",
    "fuckface",
    "fuckhead",
    "fucking",
    "goddamn",
    "handjob",
    "hoe",
    "jackass",
    "jerkoff",
    "jizz",
    "kike",
    "motherfucker",
    "nigga",
    "nigger",
    "prick",
    "pussy",
    "retard",
    "retarded",
    "shit",
    "shithead",
    "shitty",
    "slut",
    "spic",
    "twat",
    "wank",
    "wanker",
    "whore",
]

# Character classes covering common leetspeak / symbol substitutions.
_LEET: Dict[str, str] = {
    "a": "a@4",
    "b": "b8",
    "e": "e3",
    "g": "g9",
    "i": "i1!",
    "l": "l1",
    "o": "o0",
    "s": "s$5",
    "t": "t7",
    "u": "uv",
}

# Zero-or-one separator between letters catches "f u c k" / "s-h-i-t" without
# spanning across unrelated words.
_SEP = r"[\s._\-*]?"


def _word_pattern(word: str) -> str:
    parts = []
    for ch in word:
        cls = _LEET.get(ch)
        parts.append(f"[{re.escape(cls)}]" if cls else re.escape(ch))
    return _SEP.join(parts)


def _build_regex() -> "re.Pattern[str]":
    # Longest words first so "motherfucker" wins over "fuck".
    ordered = sorted(set(_BANNED_WORDS), key=len, reverse=True)
    body = "|".join(_word_pattern(w) for w in ordered)
    return re.compile(rf"(?<![\w@$!*])(?:{body})(?![\w@$!*])", re.IGNORECASE)


_PATTERN = _build_regex()


def _mask(match: "re.Match[str]") -> str:
    text = match.group(0)
    first = text[0]
    return first + ("*" * (len(text) - 1)) if len(text) > 1 else "*"


def censor(text: str) -> str:
    """Return ``text`` with banned words masked. Best-effort; never raises."""
    if not text:
        return text
    try:
        return _PATTERN.sub(_mask, text)
    except Exception:
        return text


def contains_profanity(text: str) -> bool:
    return bool(text) and bool(_PATTERN.search(text))
