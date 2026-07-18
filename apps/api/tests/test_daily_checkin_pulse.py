from app.services import daily_checkin_pulse


def test_questions_for_date_shape():
    qs = daily_checkin_pulse.questions_for_date("2026-07-18")
    assert len(qs) == 7
    sections = [q["section"] for q in qs]
    assert sections.count("workout") == 2
    assert sections.count("nutrition") == 2
    assert sections.count("cardio") == 2
    assert sections.count("overall") == 1
    assert all(q["prompt"] and q["id"] for q in qs)


def test_questions_rotate_by_day():
    a = [q["id"] for q in daily_checkin_pulse.questions_for_date("2026-07-18")]
    b = [q["id"] for q in daily_checkin_pulse.questions_for_date("2026-07-19")]
    assert a != b
    # Stable for the same day.
    assert a == [q["id"] for q in daily_checkin_pulse.questions_for_date("2026-07-18")]


def test_clean_pulse_answers():
    cleaned = daily_checkin_pulse.clean_pulse_answers(
        {"w_hard": 5, "bad": 9, "n_plan": "3", "x": None},
        allowed_ids=["w_hard", "n_plan"],
    )
    assert cleaned == {"w_hard": 5, "n_plan": 3}
