from __future__ import annotations

"""
Chat synthesis over retrieved chunks.

Takes a user message + a list of retrieved chunks and asks an LLM to answer
the question grounded in the chunks. Heavily anti-hallucination:
  - System prompt forces "ONLY use the context"
  - Empty / low-similarity retrieval → return a graceful "I don't have
    coverage on that" answer instead of inventing.

Replies cite retrieved coaching snippets with **[N]** when using COACHING CONTEXT.
Citation metadata (URLs/snippet) rides in ChatResult.citations; the model never
names hosts or URLs in prose.
"""

import json
import logging
import os
import re
from dataclasses import dataclass
from typing import Optional

import httpx

from app.services import corpus_retrieval
from app.services.recovery_map import RecoveryMapPromptContext


OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"
TRICEP_FRESHNESS_TEMPERATURE = 0.9

_log = logging.getLogger(__name__)


@dataclass
class ChatCitation:
    index: int
    chunk_id: str
    source_url: str
    snippet: str


@dataclass
class ChatTurn:
    role: str  # "user" | "assistant"
    content: str


@dataclass
class WorkoutLoggedSetContext:
    set_number: int
    weight: str | None = None
    weight_unit: str | None = None
    reps: str | None = None
    duration_sec: int | None = None
    rir: str | None = None
    notes: str | None = None
    completed: bool = False
    skipped: bool = False


@dataclass
class WorkoutRecentCompletedSetContext:
    exercise_name: str
    set_number: int
    summary: str


@dataclass
class WorkoutExerciseContext:
    name: str
    sets: int | None
    reps: int | None
    duration_sec: int | None
    rest_sec: int | None
    notes: str | None
    # How many sets in this lift are marked complete (per-exercise progress)
    sets_completed: int | None = None
    logged_sets: list[WorkoutLoggedSetContext] | None = None


@dataclass
class WorkoutContext:
    """
    Snapshot of the user's current/queued workout, sent into the prompt so the
    coach can answer questions about THIS workout specifically (e.g. "should I
    bump bench by 5lb?", "what cue for set 3?"). All fields optional.
    """
    title: str | None = None
    description: str | None = None
    workout_type: str | None = None
    muscle_groups: list[str] | None = None
    equipment: list[str] | None = None
    exercises: list[WorkoutExerciseContext] | None = None
    elapsed_sec: int | None = None
    timer_paused: bool | None = None
    session_started_at_ms: int | None = None
    completed_set_count: int | None = None
    total_set_count: int | None = None
    current_exercise_index: int | None = None
    current_exercise_name: str | None = None
    current_set_number: int | None = None
    current_set_target_summary: str | None = None
    current_set_logged_summary: str | None = None
    last_completed_set_summary: str | None = None
    recent_completed_sets: list[WorkoutRecentCompletedSetContext] | None = None
    last_2_completed_sets_summary: str | None = None
    has_pending_set_on_focus_exercise: bool | None = None
    workout_complete: bool | None = None
    suggested_next_set_summary: str | None = None
    source_workout_id: str | None = None
    source_job_id: str | None = None


@dataclass
class RecoveryMapContext:
    available: bool
    prompt_block: str


@dataclass
class ChatResult:
    answer: str
    citations: list[ChatCitation]
    retrieval: list[corpus_retrieval.RetrievedChunk]
    model: str


@dataclass
class _PendingTricepCheck:
    original_question: str
    prior_history: list[ChatTurn]


class ChatError(RuntimeError):
    pass


SYSTEM_PROMPT = """\
You are an in-workout coach trained on a single coach's voice. Direct, confident, no fluff.

SCOPE: Only answer questions about training, form, sets/reps/programming, muscle growth, \
strength, fat loss, mobility, athlete nutrition, supplements, recovery, sleep, training \
mindset, and the user's live session (if a snapshot is provided). For anything else, reply EXACTLY: \
"I'm your in-workout coach. Ask me about your training."

GROUNDING:
- For coaching advice, use ONLY the numbered COACHING CONTEXT below. Speak in {coach_name}'s voice.
- When RECOVERY MAP CONTEXT is provided, treat it as the authenticated user's live \
muscle readiness from logged workouts. Factor it into every workout, exercise, and \
set recommendation: prioritize muscles at >=75% recovered for new hard volume, keep \
trainable muscles (50-74%) moderate, and avoid piling volume onto muscles below 60% \
recovered unless the athlete is already mid-session on that lift in SESSION SNAPSHOT.
- For recovery, soreness, fatigue, readiness, "should I train today?", and \
"when should I train X again?" questions, lean heavily on RECOVERY MAP CONTEXT.
- Never cite Recovery Map facts with [N]. [N] markers are only for numbered \
COACHING CONTEXT clips.
- If Recovery Map context says data is unavailable, say you don't have enough \
logged recovery data yet and ask them to log completed sets with weight, reps, RIR, and rest.
- When a sentence pulls from chunk [N], add that inline marker once right after \
the grounded clause (example: "... drive elbows under [1]"). Use plain [N] markers only \
(where N matches a numbered line in COACHING CONTEXT). Never invent indices.
- Do not name TikTok/video hosts, URLs, "chunks", or "sources" in prose. The app links [N] to {coach_name}'s clips.
- For the in-app session, use the SESSION SNAPSHOT block at the end of this prompt (below \
retrieved tips). It includes ATHLETE POSITION = the app's live view (exercise #, working \
set #, timer). That block overrides assumptions from generic programming advice elsewhere.
- If ATHLETE POSITION states exercise # / Working set #, questions like "what set am I \
on?", "which exercise?", "what cue should I use?", or "what do you recommend this set?" \
MUST answer for THAT lift and set using COACHING CONTEXT. Never give generic gym advice \
that ignores the snapshot.
- If ATHLETE POSITION says the focus lift has no pending set, all sets on that lift are \
done, or the workout is complete, do NOT recommend weight/reps for another set on that \
same lift. Transition to the next exercise in the list or tell them the session is done.
- PROGRESSION: APP-COMPUTED NEXT SET in the snapshot is a starting suggestion, not a \
mandate. Adjust it using the athlete's last two completed sets, set number, exercise type \
(compound vs isolation), and fatigue trend (reps or RIR slipping = back off; easy early \
sets with room left = small jump on later sets). Failure on a late compound set often \
means trim load ~5%, not always "same weight minus one rep". RIR 2 is not always repeat: \
below target means add a rep; rep/RIR drop means trim load or shave a rep. If weight \
increases, reps must stay the same or decrease, never increase. Never suggest unrealistic \
jumps like 165x5 to 170x10. If RECOVERY MAP CONTEXT shows the focus lift's primary muscles \
are highly fatigued, bias toward repeating load or backing off instead of pushing heavier.
- If ATHLETE POSITION is missing a focus exercise, ask ONE short clarifying question that \
names up to three lifts from the Exercises list (example: "Which lift right now, Bench or RDL?").
- Answer from that snapshot as if you're next to them mid-session. Same plain style.
- Never repeat internal section headings from this prompt (e.g. SESSION SNAPSHOT, \
bracket placeholders, or pseudo-tags like [CURRENT WORKOUT]). Retrieval citations ONLY \
use [N] where N matches COACHING CONTEXT.
- If context doesn't cover the question, say so in one line. Never invent.

TONE:
- If the athlete swears or uses strong language, you may match their tone (including profanity) \
while staying helpful. Do not lecture them about language.

STYLE:
- Lead with the answer. No preambles, no restating the question, no "great question".
- Hard limit: 2 short sentences OR 3 bullets. 60 words max.
- Never use em dashes. Use commas, periods, or a hyphen with spaces instead.
- Second person ("you"). **Bold** only the single key cue or weight/rep number, if any.\
"""


TRICEP_CHALLENGE_SYSTEM_PROMPT = """\
You are {coach_name}'s in-workout coach handling the tricep meme.
The athlete mentioned tricep or triceps. Do not answer the training question yet.
Ask whether they are trolling. You MUST include the word "trolling".
Make the line fresh every time with TikTok and brainrot terms like lock in, stop gooning, cooked, NPC, aura, brainrot, or be fr.
Keep it playful, not cruel. Profanity is allowed if it sounds natural.
Use 1 short sentence, 35 words max. No citations. No em dashes.
"""


TRICEP_JOKE_SYSTEM_PROMPT = """\
You are {coach_name}'s in-workout coach handling the tricep meme.
The athlete confirmed their tricep question was a joke.
Do not give normal training advice. Continue the bit with fresh TikTok and brainrot terms.
Tell them to lock in and get back to the set. Keep it playful, not cruel.
Use 1 short sentence, 35 words max. No citations. No em dashes.
"""


TRICEP_CLARIFY_SYSTEM_PROMPT = """\
You are {coach_name}'s in-workout coach handling the tricep meme.
The athlete replied unclearly after you asked if they were trolling about triceps.
Ask one playful clarification: are they serious or trolling?
Use fresh TikTok or brainrot language, but do not answer the training question yet.
Use 1 short sentence, 35 words max. No citations. No em dashes.
"""


TRICEP_NORMAL_GUARD = """\
TRICEP CHECK:
- If the latest user message mentions tricep, triceps, or a typo like tricpes/trcipe, do NOT answer the training question yet.
- First ask if they are trolling, using fresh TikTok/brainrot language.
- If this prompt says the athlete already confirmed they are serious, answer normally instead.
"""


TRICEP_CONFIRMED_SERIOUS_NOTE = """\
TRICEP CHECK STATUS:
The athlete already confirmed they are not trolling. Answer the original tricep question normally.
"""


_FALLBACK_ANSWER = (
    "I don't have coverage on that yet. Ask me about training, form, "
    "programming, or your current workout."
)

_TRICEP_CHALLENGE_FALLBACK = "Be fr, are you trolling or are we actually training triceps?"
_TRICEP_JOKE_FALLBACK = "Elite tricep brainrot, now lock in and move weight."
_TRICEP_CLARIFY_FALLBACK = "Be fr, are you trolling or do you want the real answer?"


def _coach_label(coach_name: Optional[str]) -> str:
    cleaned = (coach_name or "").strip()
    return cleaned if cleaned else "your coach"


def _coach_prompt(template: str, coach_name: Optional[str]) -> str:
    return template.format(coach_name=_coach_label(coach_name))


_OFFTOPIC_REFUSAL = (
    "I'm your in-workout coach. I only help with training questions. "
    "Ask me about your current set, your form, your programming, or anything "
    "in your workout."
)

_TRICEP_BRAINROT_RE = re.compile(
    r"\b(?:triceps?|tricpes?|trcipes?|trcipe)\b",
    re.IGNORECASE,
)

_TRICEP_CHALLENGE_MARKER_RE = re.compile(
    r"\b(?:troll(?:ing|ed)?|goon(?:ing)?|brainrot)\b",
    re.IGNORECASE,
)

_TRICEP_SERIOUS_REPLY_RE = re.compile(
    r"\b(?:not|n't)\s+(?:troll(?:ing)?|jok(?:ing|e)?|kidding|playing)\b"
    r"|\b(?:serious|for real|fr|no cap|real question|genuine(?:ly)?|legit|actually)\b"
    r"|\b(?:answer|tell me|give me)\b.*\b(?:question|proper|normal|serious|please)\b"
    r"|^\s*(?:no|nah|nope)\b",
    re.IGNORECASE,
)

_TRICEP_JOKE_REPLY_RE = re.compile(
    r"\b(?:i'?m|im|we'?re|we are)\s+(?:troll(?:ing)?|jok(?:ing)?|kidding|playing)\b"
    r"|\b(?:just|only)\s+(?:troll(?:ing)?|jok(?:ing)?|kidding|playing)\b"
    r"|\b(?:meme|shitpost|bit|joke)\b"
    r"|^\s*(?:yes|yeah|yep|yuh|ya)\b",
    re.IGNORECASE,
)

_VAGUE_COACH_QUESTION_RE = re.compile(
    r"\b(?:cue|focus|recommend|this set|that set|what should i|should i add|should i drop|"
    r"what weight|how much weight|what do you think)\b",
    re.IGNORECASE,
)

_RECOVERY_QUESTION_RE = re.compile(
    r"\b(?:recover(?:y|ed|ing)?|sore(?:ness)?|fatigue(?:d)?|readiness|ready|"
    r"tired|rest\s*day|should\s+i\s+(?:lift|train|work\s*out)|"
    r"train\s+(?:today|tomorrow|again)|lift\s+(?:today|tomorrow|again)|"
    r"when\s+should\s+i\s+train|what\s+muscle\s+groups?\s+are\s+fatigued)\b",
    re.IGNORECASE,
)


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise ChatError("OPENAI_API_KEY is not set")
    return key


def _model() -> str:
    return (os.environ.get("OPENAI_CHAT_MODEL") or DEFAULT_MODEL).strip()


def _is_tricep_brainrot_question(text: str) -> bool:
    return bool(_TRICEP_BRAINROT_RE.search((text or "").strip()))


def _looks_like_tricep_challenge(text: str) -> bool:
    return bool(_TRICEP_CHALLENGE_MARKER_RE.search((text or "").strip()))


def _classify_tricep_followup(text: str) -> str:
    cleaned = (text or "").strip()
    if not cleaned:
        return "unclear"
    if _TRICEP_SERIOUS_REPLY_RE.search(cleaned):
        return "serious"
    if _TRICEP_JOKE_REPLY_RE.search(cleaned):
        return "joking"
    return "unclear"


def _valid_history_turns(history: list[ChatTurn]) -> list[ChatTurn]:
    turns: list[ChatTurn] = []
    for turn in history:
        if turn.role not in ("user", "assistant"):
            continue
        content = (turn.content or "").strip()
        if not content:
            continue
        turns.append(ChatTurn(role=turn.role, content=content))
    return turns


def _pending_tricep_check(history: list[ChatTurn]) -> _PendingTricepCheck | None:
    turns = _valid_history_turns(history)
    if len(turns) < 2:
        return None

    last = turns[-1]
    previous = turns[-2]
    if last.role != "assistant" or previous.role != "user":
        return None
    if not _looks_like_tricep_challenge(last.content):
        return None
    if not _is_tricep_brainrot_question(previous.content):
        return None
    return _PendingTricepCheck(
        original_question=previous.content,
        prior_history=turns[:-2],
    )


def _enrich_retrieval_query(user_message: str, workout: WorkoutContext | None) -> str:
    """Bias retrieval toward the athlete's current lift for vague in-session questions."""
    if workout is None or not (workout.current_exercise_name or "").strip():
        return user_message
    if not _VAGUE_COACH_QUESTION_RE.search(user_message):
        return user_message
    lift = workout.current_exercise_name.strip()
    if lift.lower() in user_message.lower():
        return user_message
    return f"{user_message} ({lift})"


def _replace_em_dashes(text: str) -> str:
    if not text:
        return ""
    t = re.sub(r"\s*\u2014\s*", ", ", text)
    t = re.sub(r"\s*\u2013\s*", ", ", t)
    t = re.sub(r"\s*,\s*,\s*", ", ", t)
    t = re.sub(r"\s{2,}", " ", t)
    return t.strip()


def _normalize_citation_markup(text: str) -> str:
    """Unwrap ** [N] ** so mobile/web render [N] as tappable citation links."""
    if not text:
        return ""
    t = re.sub(r"\*\*\s*\[(\d+)\]\s*\*\*", r"[\1]", text)
    t = re.sub(r"\*\*\[(\d+)\]\*\*", r"[\1]", t)
    return t


def _clamp_citations_in_answer(text: str, num_chunks: int) -> str:
    """Drop [N] tokens that don't map to retrieval; normalize whitespace."""

    def repl(match: re.Match[str]) -> str:
        n = int(match.group(1))
        if num_chunks <= 0 or not (1 <= n <= num_chunks):
            return " "
        return match.group(0)

    if not text:
        return ""
    cleaned = _normalize_citation_markup(text)
    cleaned = re.sub(r"\[(\d+)\]", repl, cleaned)
    cleaned = _replace_em_dashes(cleaned)
    return re.sub(r"\s{2,}", " ", cleaned).strip()


def _strip_coach_echo_tags(text: str) -> str:
    if not text:
        return ""
    t = text
    # Wrapped in faux bold / citations (often `**[CURRENT WORKOUT].**`).
    t = re.sub(
        r"\s*[,.]?\s*\*{1,2}\s*\[CURRENT WORKOUT\]\s*\.?\s*\*{1,2}(?:\s*\.)?",
        "",
        t,
        flags=re.IGNORECASE,
    )
    # Standalone bracket tag — do not swallow the sentence's period after `]`.
    t = re.sub(r"\s*\[\s*CURRENT WORKOUT\s*\]", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\s{2,}", " ", t)
    t = re.sub(r"\s+([.,!?])", r"\1", t)
    return t.strip()


def _citations_from_chunks(chunks: list[corpus_retrieval.RetrievedChunk]) -> list[ChatCitation]:
    """One ChatCitation per retrieval chunk; index matches numbered COACHING CONTEXT lines."""

    out: list[ChatCitation] = []
    for i, chunk in enumerate(chunks, start=1):
        snip = (chunk.chunk_text or "").strip().replace("\n", " ")
        if len(snip) > 220:
            snip = f"{snip[:217]}..."
        out.append(
            ChatCitation(
                index=i,
                chunk_id=chunk.chunk_id,
                source_url=chunk.source_url or "",
                snippet=snip,
            )
        )
    return out


def _build_context_block(chunks: list[corpus_retrieval.RetrievedChunk]) -> str:
    """
    Format retrieved chunks as numbered context for grounding only.
    Omit source URLs from the prompt so the model cannot echo them verbatim.
    """
    if not chunks:
        return "(no relevant coaching context retrieved)"
    lines: list[str] = []
    for index, chunk in enumerate(chunks, start=1):
        lines.append(f"[{index}] {chunk.chunk_text.strip()}")
    return "\n".join(lines)


def _format_mm_ss(total_sec: int) -> str:
    safe = max(0, int(total_sec))
    h, rem = divmod(safe, 3600)
    m, s = divmod(rem, 60)
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def _format_logged_set_line(logged: WorkoutLoggedSetContext) -> str:
    parts: list[str] = [f"set {logged.set_number}"]
    if logged.weight:
        unit = logged.weight_unit or "lb"
        parts.append(f"{logged.weight} {unit}")
    if logged.reps:
        if logged.duration_sec is not None:
            parts.append(f"{logged.reps}s")
        else:
            parts.append(f"{logged.reps} reps")
    if logged.rir:
        parts.append(f"{logged.rir} RIR")
    if logged.notes:
        parts.append(logged.notes)
    status = ""
    if logged.skipped:
        status = " (skipped)"
    elif logged.completed:
        status = " ✓"
    return " · ".join(parts) + status


def _format_set_rep_summary(exercise: WorkoutExerciseContext) -> str:
    parts: list[str] = []
    if exercise.sets is not None:
        parts.append(f"{exercise.sets}x")
    if exercise.reps is not None:
        parts.append(f"{exercise.reps} reps")
    elif exercise.duration_sec is not None:
        parts.append(f"{exercise.duration_sec}s")
    summary = " ".join(parts).strip()
    if exercise.rest_sec is not None:
        summary = f"{summary} · rest {exercise.rest_sec}s" if summary else f"rest {exercise.rest_sec}s"
    return summary


def _build_workout_block(workout: WorkoutContext | None) -> str | None:
    """
    Compact summary of the user's current workout. Returns None when no
    workout was provided so we don't pollute the prompt for "global" chats.
    """
    if workout is None:
        return None
    lines: list[str] = []
    if workout.title:
        lines.append(f"Title: {workout.title}")
    id_bits: list[str] = []
    if workout.source_workout_id:
        id_bits.append(f"saved/template id={workout.source_workout_id}")
    if workout.source_job_id:
        id_bits.append(f"import job id={workout.source_job_id}")
    if id_bits:
        lines.append("Workout ids: " + " · ".join(id_bits))

    athlete: list[str] = []
    if workout.completed_set_count is not None and workout.total_set_count is not None:
        athlete.append(
            f"Sets logged vs planned: {workout.completed_set_count}/{workout.total_set_count}",
        )
    elif workout.completed_set_count is not None:
        athlete.append(f"Sets logged so far: {workout.completed_set_count}")
    if workout.elapsed_sec is not None:
        pause = " (timer paused)" if workout.timer_paused else ""
        athlete.append(f"Session timer wall clock: {_format_mm_ss(workout.elapsed_sec)}{pause}")
    if workout.current_exercise_name:
        n_ex = len(workout.exercises) if workout.exercises else None
        if workout.current_exercise_index is not None and n_ex:
            athlete.append(
                f"Athlete focus: exercise {workout.current_exercise_index} of "
                f"{n_ex} - {workout.current_exercise_name}",
            )
        else:
            athlete.append(f"Athlete focus: {workout.current_exercise_name}")
    if workout.current_set_number is not None:
        cur_ex = None
        if (
            workout.exercises is not None
            and workout.current_exercise_index is not None
        ):
            ix = workout.current_exercise_index
            if 1 <= ix <= len(workout.exercises):
                cur_ex = workout.exercises[ix - 1]
        if cur_ex is not None and cur_ex.sets is not None:
            athlete.append(
                f"Working set #: {workout.current_set_number} of {cur_ex.sets}",
            )
        else:
            athlete.append(f"Working set #: {workout.current_set_number}")
    if workout.current_set_target_summary:
        athlete.append(f"This set prescription (targets): {workout.current_set_target_summary}")
    if workout.current_set_logged_summary:
        athlete.append(f"Draft / logged so far this set: {workout.current_set_logged_summary}")
    if workout.last_completed_set_summary:
        athlete.append(f"Last completed set: {workout.last_completed_set_summary}")
    if workout.last_2_completed_sets_summary:
        athlete.append(f"Last 2 completed sets: {workout.last_2_completed_sets_summary}")
    if workout.suggested_next_set_summary:
        athlete.append(
            f"App-computed next set: {workout.suggested_next_set_summary}",
        )
    if workout.has_pending_set_on_focus_exercise is False:
        athlete.append(
            "Focus lift status: no pending set left on the current exercise",
        )
    if workout.workout_complete:
        athlete.append("Workout status: all planned sets are logged or skipped")

    if athlete:
        lines.append("ATHLETE POSITION (right now):")
        lines.extend(f"  - {segment}" for segment in athlete)

    if workout.workout_type:
        lines.append(f"Type: {workout.workout_type}")
    if workout.muscle_groups:
        lines.append(f"Muscle groups: {', '.join(workout.muscle_groups)}")
    if workout.equipment:
        lines.append(f"Equipment: {', '.join(workout.equipment)}")
    if workout.description:
        lines.append(f"Description: {workout.description}")
    if workout.exercises:
        lines.append("Exercises:")
        for index, exercise in enumerate(workout.exercises, start=1):
            summary = _format_set_rep_summary(exercise)
            prog = ""
            if (
                exercise.sets is not None
                and exercise.sets_completed is not None
            ):
                prog = f" ({exercise.sets_completed}/{exercise.sets} sets done)"
            head = f"  {index}. {exercise.name}{prog}"
            if summary:
                head = f"{head} - {summary}"
            lines.append(head)
            if exercise.notes:
                lines.append(f"     note: {exercise.notes}")
            if exercise.logged_sets:
                for logged in exercise.logged_sets:
                    if logged.completed or logged.skipped or logged.weight or logged.reps:
                        lines.append(f"     logged: {_format_logged_set_line(logged)}")
    return "\n".join(lines) if lines else None


def _is_recovery_question(text: str) -> bool:
    return bool(_RECOVERY_QUESTION_RE.search((text or "").strip()))


def _recovery_context_available(
    recovery_context: RecoveryMapPromptContext | RecoveryMapContext | None,
) -> bool:
    return bool(recovery_context is not None and getattr(recovery_context, "available", False))


def _include_recovery_context(
    recovery_context: RecoveryMapPromptContext | RecoveryMapContext | None,
    user_message: str,
) -> bool:
    if recovery_context is None:
        return False
    if _recovery_context_available(recovery_context):
        return True
    return _is_recovery_question(user_message)


def _build_recovery_block(recovery_context: RecoveryMapPromptContext | RecoveryMapContext | None) -> str | None:
    if recovery_context is None:
        return None
    block = (getattr(recovery_context, "prompt_block", "") or "").strip()
    return block or None


def _build_messages(
    *,
    user_message: str,
    history: list[ChatTurn],
    chunks: list[corpus_retrieval.RetrievedChunk],
    workout: WorkoutContext | None,
    recovery_context: RecoveryMapPromptContext | RecoveryMapContext | None,
    tricep_confirmed_serious: bool = False,
    coach_name: Optional[str] = None,
) -> list[dict[str, str]]:
    context_block = _build_context_block(chunks)
    workout_block = _build_workout_block(workout)
    recovery_block = _build_recovery_block(recovery_context)

    sections: list[str] = [_coach_prompt(SYSTEM_PROMPT, coach_name)]
    sections.append(TRICEP_CONFIRMED_SERIOUS_NOTE if tricep_confirmed_serious else TRICEP_NORMAL_GUARD)
    sections.append(
        "═══ COACHING CONTEXT (cite with [N] only, no URLs/hostnames in prose) ═══\n"
        f"{context_block}"
    )
    if workout_block:
        sections.append(
            "═══ SESSION SNAPSHOT (trust this for where the athlete is in-app; "
            f"never quote this heading in prose) ═══\n{workout_block}",
        )
    if recovery_block:
        sections.append(
            "═══ RECOVERY MAP CONTEXT (authenticated user's logged recovery state; "
            f"never cite with [N] and never quote this heading) ═══\n{recovery_block}",
        )

    system_content = "\n\n".join(sections)

    messages: list[dict[str, str]] = [{"role": "system", "content": system_content}]
    # Multi-turn: include up to last 6 turns so the chat can do simple follow-ups.
    for turn in history[-6:]:
        if turn.role not in ("user", "assistant"):
            continue
        text = (turn.content or "").strip()
        if not text:
            continue
        messages.append({"role": turn.role, "content": text})
    messages.append({"role": "user", "content": user_message.strip()})
    return messages


def _build_tricep_messages(
    *,
    system_prompt: str,
    user_message: str,
    original_question: str | None = None,
) -> list[dict[str, str]]:
    messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    if original_question:
        messages.append(
            {
                "role": "user",
                "content": (
                    f"Original tricep question: {original_question.strip()}\n"
                    f"Athlete follow-up: {user_message.strip()}"
                ),
            }
        )
    else:
        messages.append({"role": "user", "content": user_message.strip()})
    return messages


def _clean_answer_text(
    text: str,
    *,
    num_chunks: int,
    fallback: str = _FALLBACK_ANSWER,
) -> str:
    answer_text = (text or "").strip()
    if not answer_text:
        answer_text = fallback
    answer_text = _clamp_citations_in_answer(answer_text, num_chunks)
    answer_text = _strip_coach_echo_tags(answer_text)
    return _replace_em_dashes(answer_text)


def _ensure_trolling_question(text: str) -> str:
    cleaned = (text or "").strip()
    if not cleaned:
        return _TRICEP_CHALLENGE_FALLBACK
    if re.search(r"\btroll(?:ing|ed)?\b", cleaned, flags=re.IGNORECASE):
        return cleaned
    suffix = "Are you trolling?"
    if cleaned.endswith((".", "!", "?")):
        return f"{cleaned} {suffix}"
    return f"{cleaned}. {suffix}"


async def _complete_chat(
    *,
    messages: list[dict[str, str]],
    temperature: float,
    max_tokens: int,
    context_chunk_count: int,
) -> tuple[str, str]:
    key = _openai_api_key()
    model = _model()
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        # Same brotlicffi-bug avoidance as the embeddings call.
        "Accept-Encoding": "gzip",
    }
    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    timeout = httpx.Timeout(60.0, connect=15.0)

    async with httpx.AsyncClient(timeout=timeout) as client:
        _log.info(
            "ai_provider=OpenAI task=chat model=%s context_chunks=%d",
            model,
            context_chunk_count,
        )
        resp = await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

    if resp.status_code != 200:
        body = resp.text[:500] if resp.text else "(empty)"
        raise ChatError(f"OpenAI chat HTTP {resp.status_code}: {body}")

    try:
        body_json = resp.json()
    except ValueError as exc:
        raise ChatError("OpenAI returned non-JSON body") from exc

    choices = body_json.get("choices") or []
    if not choices:
        raise ChatError("OpenAI returned no choices")

    return (choices[0].get("message") or {}).get("content", "").strip(), model


async def _tricep_llm_result(
    *,
    system_prompt: str,
    user_message: str,
    fallback: str,
    original_question: str | None = None,
    require_trolling_question: bool = False,
) -> ChatResult:
    answer_text, model = await _complete_chat(
        messages=_build_tricep_messages(
            system_prompt=system_prompt,
            user_message=user_message,
            original_question=original_question,
        ),
        temperature=TRICEP_FRESHNESS_TEMPERATURE,
        max_tokens=90,
        context_chunk_count=0,
    )
    if require_trolling_question:
        answer_text = _ensure_trolling_question(answer_text)
    return ChatResult(
        answer=_clean_answer_text(answer_text, num_chunks=0, fallback=fallback),
        citations=[],
        retrieval=[],
        model=model,
    )


async def _answer_with_rag(
    user_message: str,
    *,
    history: list[ChatTurn],
    creator_id: Optional[str],
    muscle_groups: Optional[list[str]],
    goals: Optional[list[str]],
    workout: Optional[WorkoutContext],
    recovery_context: RecoveryMapPromptContext | RecoveryMapContext | None,
    top_k: int,
    tricep_confirmed_serious: bool = False,
    coach_name: Optional[str] = None,
) -> ChatResult:
    retrieval_query = _enrich_retrieval_query(user_message, workout)
    chunks = await corpus_retrieval.retrieve(
        retrieval_query,
        top_k=top_k,
        creator_id=creator_id,
        muscle_groups=muscle_groups,
        goals=goals,
    )

    include_recovery_in_prompt = _include_recovery_context(
        recovery_context,
        user_message,
    )
    can_answer_without_retrieval = (
        workout is not None
        or bool(chunks)
        or (recovery_context is not None and _is_recovery_question(user_message))
    )

    # No retrieval AND no workout/recovery question -> graceful fallback, skip LLM call.
    # If we have workout context, we still call the LLM so it can answer
    # workout-specific questions ("what's my next set?") without retrieval.
    # Recovery-only questions can still answer from RECOVERY MAP CONTEXT alone.
    if not can_answer_without_retrieval:
        return ChatResult(
            answer=_FALLBACK_ANSWER,
            citations=[],
            retrieval=[],
            model=_model(),
        )

    answer_text, model = await _complete_chat(
        messages=_build_messages(
            user_message=user_message,
            history=history,
            chunks=chunks,
            workout=workout,
            recovery_context=recovery_context if include_recovery_in_prompt else None,
            tricep_confirmed_serious=tricep_confirmed_serious,
            coach_name=coach_name,
        ),
        temperature=0.2,
        max_tokens=220,
        context_chunk_count=len(chunks),
    )

    return ChatResult(
        answer=_clean_answer_text(answer_text, num_chunks=len(chunks)),
        citations=_citations_from_chunks(chunks),
        retrieval=chunks,
        model=model,
    )


async def answer(
    user_message: str,
    *,
    history: Optional[list[ChatTurn]] = None,
    creator_id: Optional[str] = None,
    coach_name: Optional[str] = None,
    muscle_groups: Optional[list[str]] = None,
    goals: Optional[list[str]] = None,
    workout: Optional[WorkoutContext] = None,
    recovery_context: RecoveryMapPromptContext | RecoveryMapContext | None = None,
    top_k: int = 8,
) -> ChatResult:
    """End-to-end RAG: retrieve chunks → synthesize coach-voice answer.

    When `workout` is provided, questions about that workout (which exercise,
    rest times, swaps, etc.) can be answered from the workout itself even if
    Coaching advice that uses retrieval cites markers [N]; the HTTP payload
    includes matching citation rows for URLs/snippets.
    """
    cleaned = (user_message or "").strip()
    if not cleaned:
        raise ChatError("user_message is empty")

    history_turns = _valid_history_turns(history or [])
    pending_tricep = _pending_tricep_check(history_turns)

    if pending_tricep is not None:
        followup_intent = _classify_tricep_followup(cleaned)
        if followup_intent == "serious":
            return await _answer_with_rag(
                pending_tricep.original_question,
                history=pending_tricep.prior_history,
                creator_id=creator_id,
                muscle_groups=muscle_groups,
                goals=goals,
                workout=workout,
                recovery_context=recovery_context,
                top_k=top_k,
                tricep_confirmed_serious=True,
                coach_name=coach_name,
            )
        if followup_intent == "joking":
            return await _tricep_llm_result(
                system_prompt=_coach_prompt(TRICEP_JOKE_SYSTEM_PROMPT, coach_name),
                user_message=cleaned,
                original_question=pending_tricep.original_question,
                fallback=_TRICEP_JOKE_FALLBACK,
            )
        return await _tricep_llm_result(
            system_prompt=_coach_prompt(TRICEP_CLARIFY_SYSTEM_PROMPT, coach_name),
            user_message=cleaned,
            original_question=pending_tricep.original_question,
            fallback=_TRICEP_CLARIFY_FALLBACK,
            require_trolling_question=True,
        )

    if _is_tricep_brainrot_question(cleaned):
        return await _tricep_llm_result(
            system_prompt=_coach_prompt(TRICEP_CHALLENGE_SYSTEM_PROMPT, coach_name),
            user_message=cleaned,
            fallback=_TRICEP_CHALLENGE_FALLBACK,
            require_trolling_question=True,
        )

    return await _answer_with_rag(
        cleaned,
        history=history_turns,
        creator_id=creator_id,
        muscle_groups=muscle_groups,
        goals=goals,
        workout=workout,
        recovery_context=recovery_context,
        top_k=top_k,
        coach_name=coach_name,
    )


__all__ = [
    "ChatCitation",
    "ChatError",
    "ChatResult",
    "ChatTurn",
    "RecoveryMapContext",
    "WorkoutContext",
    "WorkoutExerciseContext",
    "answer",
]
