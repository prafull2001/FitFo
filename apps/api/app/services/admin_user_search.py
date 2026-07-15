"""Admin user search — tokenized matching, broad profile fields, relevance ranking."""

from __future__ import annotations

import re
from typing import Any, Callable, Iterable, Mapping, Optional, Sequence

# Text columns queried with PostgREST ilike for candidate discovery.
# UUID `id` is matched via exact eq lookup — ilike on uuid errors in Postgres.
SEARCHABLE_TEXT_COLUMNS: tuple[str, ...] = (
    "full_name",
    "username",
    "phone",
    "email",
    "instagram_handle",
    "apple_user_id",
    "google_user_id",
    "referral_code",
    "creator_pass_code",
    "creator_code_trial_code",
)

# Included when building the in-memory search blob (substring match in Python).
SEARCHABLE_PROFILE_COLUMNS: tuple[str, ...] = ("id", *SEARCHABLE_TEXT_COLUMNS)

_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)

# Keep full emails intact — splitting on ``@`` turned ``foo@gmail.com`` into
# ``gmail.com`` and matched nearly every user in candidate discovery.
_EMAIL_RE = re.compile(r"[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}", re.I)
_TOKEN_RE = re.compile(r"[@\s,;|/\\]+")
_MIN_TOKEN_LEN = 2
# Domains alone are useless search terms (match half the user base).
_EMAIL_DOMAIN_RE = re.compile(
    r"^(?:gmail|googlemail|yahoo|hotmail|outlook|icloud|me|aol|proton|protonmail|"
    r"live|msn|mail|email|ymail|qq|163)\.(?:com|net|org|co\.uk|io)$",
    re.I,
)


def normalize_admin_user_search(raw: str) -> str:
    return (raw or "").strip().lower()


def _is_broad_email_domain(token: str) -> bool:
    clean = (token or "").strip().lower().lstrip("@")
    if not clean:
        return False
    if _EMAIL_DOMAIN_RE.fullmatch(clean):
        return True
    # Any bare ``something.com`` / ``something.co.uk`` domain fragment.
    return bool(re.fullmatch(r"[a-z0-9\-]+(?:\.[a-z0-9\-]+)+", clean)) and "@" not in clean


def search_tokens(needle: str) -> list[str]:
    """Split a query into lowercase tokens (handles @handles and punctuation).

    Email addresses are kept as a single token so domain fragments never become
    standalone OR-match terms.
    """
    if not needle:
        return []

    tokens: list[str] = []
    emails = [m.group(0).lower() for m in _EMAIL_RE.finditer(needle)]
    tokens.extend(emails)

    remainder = _EMAIL_RE.sub(" ", needle)
    for part in _TOKEN_RE.split(remainder):
        clean = part.strip().lower().lstrip("@").rstrip(".")
        if not clean or _is_broad_email_domain(clean):
            continue
        if len(clean) >= _MIN_TOKEN_LEN or clean.isdigit():
            tokens.append(clean)
    return list(dict.fromkeys(tokens))


def search_terms(needle: str) -> list[str]:
    """Unique terms to query: full phrase plus individual tokens.

    For an email query, only the full address (+ local-part) are sent to the DB
    so ``gmail.com`` never floods candidate discovery.
    """
    if not needle:
        return []

    email_match = _EMAIL_RE.fullmatch(needle.strip())
    if email_match:
        email = email_match.group(0).lower()
        local = email.split("@", 1)[0]
        return list(dict.fromkeys(t for t in (email, local) if t))

    tokens = search_tokens(needle)
    ordered = [needle, *tokens]
    return list(dict.fromkeys(t for t in ordered if t and not _is_broad_email_domain(t)))


def postgrest_ilike_pattern(term: str) -> str:
    """Quote ilike values so PostgREST parses spaces and punctuation correctly."""
    escaped = (term or "").replace("\\", "\\\\").replace('"', '""')
    return f'"%{escaped}%"'


def is_uuid_like(term: str) -> bool:
    return bool(_UUID_RE.fullmatch((term or "").strip().lower()))


def build_profile_search_or_clause(term: str) -> str:
    pattern = postgrest_ilike_pattern(term)
    return ",".join(f"{col}.ilike.{pattern}" for col in SEARCHABLE_TEXT_COLUMNS)


def profile_search_blob(
    profile: Mapping[str, Any],
    *,
    username_aliases: Optional[Sequence[str]] = None,
) -> str:
    """Flatten every searchable profile field into one lowercase string."""
    parts: list[str] = []
    for col in SEARCHABLE_PROFILE_COLUMNS:
        value = profile.get(col)
        if value is None:
            continue
        text = str(value).strip().lower()
        if text:
            parts.append(text)

    for alias in username_aliases or ():
        clean = str(alias).strip().lower().lstrip("@")
        if clean:
            parts.append(clean)

    phone = str(profile.get("phone") or "")
    digits = re.sub(r"\D", "", phone)
    if digits:
        parts.append(digits)
        if len(digits) == 11 and digits.startswith("1"):
            parts.append(digits[1:])

    return " ".join(parts)


def profile_matches_search(
    profile: Mapping[str, Any],
    *,
    needle: str,
    tokens: Sequence[str],
    username_aliases: Optional[Sequence[str]] = None,
) -> bool:
    if not needle and not tokens:
        return True

    blob = profile_search_blob(profile, username_aliases=username_aliases)
    if not blob:
        return False

    if needle and needle in blob:
        return True

    meaningful = [t for t in tokens if t and not _is_broad_email_domain(t)]
    if meaningful and any(token in blob for token in meaningful):
        return True

    return False


def profile_search_relevance(
    profile: Mapping[str, Any],
    *,
    needle: str,
    tokens: Sequence[str],
    username_aliases: Optional[Sequence[str]] = None,
) -> int:
    """Higher = more relevant. Returns -1 when the profile should be excluded."""
    if not profile_matches_search(
        profile,
        needle=needle,
        tokens=tokens,
        username_aliases=username_aliases,
    ):
        return -1

    blob = profile_search_blob(profile, username_aliases=username_aliases)
    name = str(profile.get("full_name") or "").strip().lower()
    username = str(profile.get("username") or "").strip().lower()
    email = str(profile.get("email") or "").strip().lower()
    ig = str(profile.get("instagram_handle") or "").strip().lower().lstrip("@")
    phone_digits = re.sub(r"\D", "", str(profile.get("phone") or ""))
    user_id = str(profile.get("id") or "").lower()

    score = 0

    # Exact identity matches
    if needle and needle == name:
        score += 10_000
    if needle and needle == username:
        score += 9_500
    if needle and needle == email:
        score += 9_000
    if needle and needle.lstrip("@") == ig:
        score += 8_500
    if needle and needle == user_id:
        score += 8_000

    # Full phrase substring
    if needle and needle in name:
        score += 5_000
    if needle and needle in username:
        score += 4_500
    if needle and needle in email:
        score += 4_000
    if needle and needle in ig:
        score += 3_500
    if needle and needle in blob:
        score += 2_000

    # Token coverage — more tokens matched = higher rank (OR discovery, AND weighted)
    if tokens:
        token_hits = sum(1 for token in tokens if token in blob)
        name_hits = sum(1 for token in tokens if token in name)
        username_hits = sum(1 for token in tokens if token in username)
        email_hits = sum(1 for token in tokens if token in email)
        ig_hits = sum(1 for token in tokens if token in ig)

        score += token_hits * 900
        score += name_hits * 900
        score += username_hits * 800
        score += email_hits * 700
        score += ig_hits * 650

        if token_hits == len(tokens):
            score += 3_000
        if name_hits == len(tokens):
            score += 2_500
        elif username_hits == len(tokens):
            score += 2_000

        for alias in username_aliases or ():
            clean = str(alias).strip().lower()
            if not clean:
                continue
            alias_hits = sum(1 for token in tokens if token in clean)
            score += alias_hits * 500
            if alias_hits == len(tokens):
                score += 1_500

    # Prefix / starts-with boosts
    if needle and name.startswith(needle):
        score += 800
    if needle and username.startswith(needle):
        score += 700
    if needle and email.startswith(needle):
        score += 600

    # Phone digit search
    if needle:
        needle_digits = re.sub(r"\D", "", needle)
        if needle_digits and len(needle_digits) >= 4 and needle_digits in phone_digits:
            score += 1_200

    return score


def sort_profiles_by_relevance(
    profiles: list[dict[str, Any]],
    *,
    needle: str,
    alias_map: Mapping[str, Sequence[str]],
) -> list[dict[str, Any]]:
    if not needle:
        return profiles

    tokens = search_tokens(needle)

    def sort_key(profile: Mapping[str, Any]) -> tuple[int, str]:
        pid = str(profile.get("id") or "")
        aliases = alias_map.get(pid, ())
        relevance = profile_search_relevance(
            profile,
            needle=needle,
            tokens=tokens,
            username_aliases=aliases,
        )
        return (relevance, pid)

    ranked = [
        profile
        for profile in profiles
        if profile_search_relevance(
            profile,
            needle=needle,
            tokens=tokens,
            username_aliases=alias_map.get(str(profile.get("id") or ""), ()),
        ) >= 0
    ]
    ranked.sort(key=sort_key, reverse=True)
    return ranked


def fetch_alias_map_for_profiles(
    supa: Any,
    profile_ids: Sequence[str],
    *,
    execute_rows: Callable[[Any], list[dict[str, Any]]],
    chunk_size: int = 200,
) -> dict[str, list[str]]:
    if not profile_ids:
        return {}

    by_profile: dict[str, list[str]] = {}
    for start in range(0, len(profile_ids), chunk_size):
        chunk = list(profile_ids[start : start + chunk_size])
        try:
            rows = execute_rows(
                supa.table("profile_username_aliases")
                .select("profile_id, alias")
                .in_("profile_id", chunk)
            )
        except Exception:
            rows = []
        for row in rows:
            pid = str(row.get("profile_id") or "")
            alias = str(row.get("alias") or "").strip().lower()
            if pid and alias:
                by_profile.setdefault(pid, []).append(alias)
    return by_profile


def fetch_alias_profile_ids_for_terms(
    supa: Any,
    terms: Sequence[str],
    *,
    execute_rows: Callable[[Any], list[dict[str, Any]]],
) -> set[str]:
    ids: set[str] = set()
    for term in terms:
        clean = term.strip().lower().lstrip("@")
        if not clean:
            continue
        try:
            exact_rows = execute_rows(
                supa.table("profile_username_aliases")
                .select("profile_id")
                .eq("alias", clean)
            )
        except Exception:
            exact_rows = []
        for row in exact_rows:
            pid = str(row.get("profile_id") or "")
            if pid:
                ids.add(pid)

        try:
            partial_rows = execute_rows(
                supa.table("profile_username_aliases")
                .select("profile_id")
                .ilike("alias", f"%{clean}%")
                .limit(500)
            )
        except Exception:
            partial_rows = []
        for row in partial_rows:
            pid = str(row.get("profile_id") or "")
            if pid:
                ids.add(pid)
    return ids


def fetch_profile_ids_for_term(
    supa: Any,
    term: str,
    *,
    execute_rows: Callable[[Any], list[dict[str, Any]]],
    page_size: int = 1000,
    fetch_cap: int = 100_000,
) -> set[str]:
    ids: set[str] = set()
    clean = (term or "").strip().lower()

    if is_uuid_like(clean):
        try:
            exact_rows = execute_rows(
                supa.table("profiles").select("id").eq("id", clean).limit(1)
            )
        except Exception:
            exact_rows = []
        for row in exact_rows:
            pid = str(row.get("id") or "")
            if pid:
                ids.add(pid)

    # Exact username / email hits first — reliable for handles with underscores
    # (``nwest_01``) that LIKE wildcards can mishandle.
    if clean and not is_uuid_like(clean):
        for col in ("username", "email"):
            try:
                exact_rows = execute_rows(
                    supa.table("profiles").select("id").eq(col, clean).limit(20)
                )
            except Exception:
                exact_rows = []
            for row in exact_rows:
                pid = str(row.get("id") or "")
                if pid:
                    ids.add(pid)

    clause = build_profile_search_or_clause(term)
    offset = 0
    while offset < fetch_cap:
        try:
            rows = execute_rows(
                supa.table("profiles")
                .select("id")
                .or_(clause)
                .range(offset, offset + page_size - 1)
            )
        except Exception:
            break
        if not rows:
            break
        for row in rows:
            pid = str(row.get("id") or "")
            if pid:
                ids.add(pid)
        if len(rows) < page_size:
            break
        offset += page_size
    return ids


def fetch_search_candidate_ids(
    supa: Any,
    needle: str,
    *,
    execute_rows: Callable[[Any], list[dict[str, Any]]],
) -> set[str]:
    """Profiles matching any query term — unioned, then ranked by relevance."""
    if not needle:
        return set()

    candidate_ids: set[str] = set()
    for term in search_terms(needle):
        candidate_ids |= fetch_profile_ids_for_term(
            supa, term, execute_rows=execute_rows
        )

    candidate_ids |= fetch_alias_profile_ids_for_terms(
        supa, search_terms(needle), execute_rows=execute_rows
    )
    return candidate_ids
