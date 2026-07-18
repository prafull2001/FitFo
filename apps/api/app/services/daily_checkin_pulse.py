"""Daily coaching pulse — rotating 1–5 questions, built for fast tap-through.

Each day a client sees:
  • Workout × 2
  • Nutrition × 2
  • Cardio × 2
  • Overall × 1

Questions are drawn from a fixed bank with a date-stable shuffle so the set
changes day to day without needing per-client state.
"""

from __future__ import annotations

import hashlib
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional, Sequence

SECTION_WORKOUT = "workout"
SECTION_NUTRITION = "nutrition"
SECTION_CARDIO = "cardio"
SECTION_OVERALL = "overall"
SECTIONS = (SECTION_WORKOUT, SECTION_NUTRITION, SECTION_CARDIO, SECTION_OVERALL)

# Two taps per section, then one overall closer.
PER_SECTION = {
    SECTION_WORKOUT: 2,
    SECTION_NUTRITION: 2,
    SECTION_CARDIO: 2,
    SECTION_OVERALL: 1,
}


def _q(
    qid: str,
    section: str,
    prompt: str,
    *,
    low: str = "1",
    high: str = "5",
) -> Dict[str, str]:
    return {
        "id": qid,
        "section": section,
        "prompt": prompt,
        "low_label": low,
        "high_label": high,
    }


# Big bank — short prompts so clients can smash through on 1–5 taps.
QUESTION_BANK: Dict[str, List[Dict[str, str]]] = {
    SECTION_WORKOUT: [
        _q("w_hard", SECTION_WORKOUT, "How hard was today's workout?", low="Easy", high="Brutal"),
        _q("w_soreness", SECTION_WORKOUT, "How sore are you?", low="None", high="Very sore"),
        _q("w_energy", SECTION_WORKOUT, "Energy in the gym today?", low="Drained", high="Dialed"),
        _q("w_focus", SECTION_WORKOUT, "How focused were you training?", low="Checked out", high="Locked in"),
        _q("w_pump", SECTION_WORKOUT, "How was the pump / session feel?", low="Meh", high="Elite"),
        _q("w_strength", SECTION_WORKOUT, "Strength felt…", low="Weak", high="Strong"),
        _q("w_form", SECTION_WORKOUT, "How solid was your form?", low="Sloppy", high="Crisp"),
        _q("w_motivation", SECTION_WORKOUT, "Motivation to train today?", low="Forced it", high="Couldn't wait"),
        _q("w_recovery", SECTION_WORKOUT, "Recovered enough to train hard?", low="Not really", high="Fully ready"),
        _q("w_volume", SECTION_WORKOUT, "Was the volume right?", low="Too little", high="Too much"),
        _q("w_enjoy", SECTION_WORKOUT, "Did you enjoy the session?", low="Hated it", high="Loved it"),
        _q("w_progress", SECTION_WORKOUT, "Felt like you progressed?", low="Stuck", high="Moving"),
        _q("w_warmup", SECTION_WORKOUT, "Warm-up quality?", low="Rushed", high="Dialed"),
        _q("w_finish", SECTION_WORKOUT, "Finished strong?", low="Gassed early", high="Closed hard"),
        _q("w_mindmuscle", SECTION_WORKOUT, "Mind-muscle connection?", low="None", high="On point"),
        _q("w_technique", SECTION_WORKOUT, "Technique under fatigue?", low="Fell apart", high="Held it"),
    ],
    SECTION_NUTRITION: [
        _q("n_plan", SECTION_NUTRITION, "Stuck to the meal plan?", low="Off plan", high="On plan"),
        _q("n_hunger", SECTION_NUTRITION, "How hungry are you?", low="Not at all", high="Starving"),
        _q("n_cravings", SECTION_NUTRITION, "Cravings today?", low="None", high="Out of control"),
        _q("n_protein", SECTION_NUTRITION, "Hit your protein?", low="Missed", high="Nailed it"),
        _q("n_calories", SECTION_NUTRITION, "Calories felt…", low="Way under", high="Way over"),
        _q("n_energy_food", SECTION_NUTRITION, "Food energy levels?", low="Crashy", high="Stable"),
        _q("n_hydration", SECTION_NUTRITION, "Hydration today?", low="Dry", high="On it"),
        _q("n_meals", SECTION_NUTRITION, "Meal timing felt good?", low="Off", high="Perfect"),
        _q("n_bloating", SECTION_NUTRITION, "Bloating / digestion?", low="Rough", high="Clean"),
        _q("n_satiety", SECTION_NUTRITION, "Felt full enough?", low="Starving", high="Satisfied"),
        _q("n_prep", SECTION_NUTRITION, "Food prep / readiness?", low="Winged it", high="Locked"),
        _q("n_junk", SECTION_NUTRITION, "Junk / off-plan hits?", low="None", high="A lot"),
        _q("n_alcohol", SECTION_NUTRITION, "Alcohol impact today?", low="None", high="Heavy"),
        _q("n_sugar", SECTION_NUTRITION, "Sugar pull today?", low="None", high="Strong"),
        _q("n_ease", SECTION_NUTRITION, "How easy was eating on plan?", low="Hard", high="Easy"),
        _q("n_evening", SECTION_NUTRITION, "Night eating under control?", low="Blew it", high="Clean"),
    ],
    SECTION_CARDIO: [
        _q("c_done", SECTION_CARDIO, "Got your cardio in?", low="Skipped", high="Done"),
        _q("c_hard", SECTION_CARDIO, "How hard was cardio?", low="Easy", high="Maxed"),
        _q("c_breath", SECTION_CARDIO, "Breathing / conditioning feel?", low="Gassed", high="Easy"),
        _q("c_duration", SECTION_CARDIO, "Cardio length felt right?", low="Too short", high="Too long"),
        _q("c_motivation", SECTION_CARDIO, "Wanted to do cardio?", low="Dreaded it", high="Down for it"),
        _q("c_recovery", SECTION_CARDIO, "Cardio recovery after?", low="Wrecked", high="Fine"),
        _q("c_steps", SECTION_CARDIO, "Steps / daily movement?", low="Low", high="High"),
        _q("c_zone", SECTION_CARDIO, "Stayed in the right zone?", low="All over", high="Dialed"),
        _q("c_enjoy", SECTION_CARDIO, "Enjoyed the cardio?", low="Hated it", high="Solid"),
        _q("c_consistency", SECTION_CARDIO, "Cardio streak feeling?", low="Falling off", high="Consistent"),
        _q("c_impact", SECTION_CARDIO, "Joints / impact feel?", low="Beat up", high="Good"),
        _q("c_energy", SECTION_CARDIO, "Energy during cardio?", low="Dead", high="Strong"),
        _q("c_sweat", SECTION_CARDIO, "Got a real sweat?", low="Barely", high="Soaked"),
        _q("c_finish", SECTION_CARDIO, "Finished the planned cardio?", low="Quit early", high="Full set"),
        _q("c_boredom", SECTION_CARDIO, "Cardio boredom?", low="Engaged", high="Bored as hell"),
        _q("c_pace", SECTION_CARDIO, "Pace control?", low="Sloppy", high="Controlled"),
    ],
    SECTION_OVERALL: [
        _q("o_day", SECTION_OVERALL, "Overall, how was today?", low="Rough", high="Great"),
        _q("o_mood", SECTION_OVERALL, "Mood right now?", low="Low", high="High"),
        _q("o_stress", SECTION_OVERALL, "Stress level?", low="Calm", high="Maxed"),
        _q("o_sleep", SECTION_OVERALL, "Sleep last night?", low="Terrible", high="Elite"),
        _q("o_bored", SECTION_OVERALL, "Getting bored with the plan?", low="Engaged", high="Bored"),
        _q("o_confidence", SECTION_OVERALL, "Confidence in the process?", low="Shaky", high="All in"),
        _q("o_soreness_day", SECTION_OVERALL, "Body feel overall?", low="Beat up", high="Fresh"),
        _q("o_adherence", SECTION_OVERALL, "How on-plan was the whole day?", low="Off", high="Locked"),
        _q("o_support", SECTION_OVERALL, "Feel supported / clear on next steps?", low="Lost", high="Clear"),
        _q("o_tomorrow", SECTION_OVERALL, "Ready for tomorrow?", low="Not really", high="Locked in"),
        _q("o_life", SECTION_OVERALL, "Life stress outside training?", low="Chill", high="Heavy"),
        _q("o_win", SECTION_OVERALL, "Win of the day feeling?", low="Nothing", high="Big W"),
    ],
}


def _day_seed(on_date: str, salt: str = "") -> int:
    raw = f"{on_date}:{salt}".encode("utf-8")
    return int(hashlib.sha256(raw).hexdigest()[:12], 16)


def _pick(bank: Sequence[Dict[str, str]], count: int, seed: int) -> List[Dict[str, str]]:
    if not bank or count <= 0:
        return []
    items = [dict(q) for q in bank]
    # Deterministic Fisher–Yates so consecutive days rotate through the bank.
    state = (seed % 2_147_483_647) or 1
    for i in range(len(items) - 1, 0, -1):
        state = (1_103_515_245 * state + 12_345) & 0x7FFFFFFF
        j = state % (i + 1)
        items[i], items[j] = items[j], items[i]
    return items[: min(count, len(items))]


def questions_for_date(on_date: Optional[str] = None, *, salt: str = "") -> List[Dict[str, str]]:
    """Return today's ordered pulse questions (workout → nutrition → cardio → overall)."""
    day = (on_date or "").strip() or date.today().isoformat()
    seed = _day_seed(day, salt)
    out: List[Dict[str, str]] = []
    for idx, section in enumerate(SECTIONS):
        bank = QUESTION_BANK.get(section) or []
        out.extend(_pick(bank, PER_SECTION.get(section, 0), seed + idx * 17))
    return out


def section_label(section: str) -> str:
    return {
        SECTION_WORKOUT: "Workout",
        SECTION_NUTRITION: "Nutrition",
        SECTION_CARDIO: "Cardio",
        SECTION_OVERALL: "Overall",
    }.get(section, section.title())


def clean_pulse_answers(
    answers: Any,
    *,
    allowed_ids: Optional[Sequence[str]] = None,
) -> Dict[str, int]:
    """Validate {question_id: 1..5}. Drops unknowns / bad scores."""
    if not isinstance(answers, dict):
        return {}
    allow = set(allowed_ids) if allowed_ids is not None else None
    cleaned: Dict[str, int] = {}
    for raw_key, raw_val in answers.items():
        key = str(raw_key).strip()
        if not key:
            continue
        if allow is not None and key not in allow:
            continue
        try:
            n = int(raw_val)
        except (TypeError, ValueError):
            continue
        if 1 <= n <= 5:
            cleaned[key] = n
    return cleaned


def build_pulse_payload(
    *,
    on_date: str,
    questions: Sequence[Dict[str, str]],
    answers: Dict[str, int],
) -> Dict[str, Any]:
    return {
        "date": on_date,
        "questions": list(questions),
        "answers": answers,
        "submitted_at": datetime.now(timezone.utc).isoformat(),
    }
