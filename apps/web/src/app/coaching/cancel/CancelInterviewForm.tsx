"use client";

import { useMemo, useState } from "react";

import { trackCancelRefundRequest } from "@/lib/analytics";
import { cancelTextQualityIssue } from "@/lib/cancelTextQuality";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

type Choice = { id: string; label: string };

const PRIMARY_REASONS: Choice[] = [
  { id: "too_expensive", label: "Too expensive" },
  { id: "not_enough_support", label: "Not enough support" },
  { id: "program_not_working", label: "Program wasn't working" },
  { id: "coach_slow_to_reply", label: "Coach was slow to reply" },
  { id: "app_confusing", label: "App was confusing" },
  { id: "bugs_or_issues", label: "Bugs or issues" },
  { id: "not_seeing_results", label: "Not seeing results" },
  { id: "life_got_busy", label: "Life got busy" },
  { id: "found_alternative", label: "Found an alternative" },
  { id: "just_testing", label: "Just testing" },
  { id: "other", label: "Other" },
];

const TENURE: Choice[] = [
  { id: "under_1_week", label: "Under 1 week" },
  { id: "1_to_4_weeks", label: "1–4 weeks" },
  { id: "1_to_3_months", label: "1–3 months" },
  { id: "3_plus_months", label: "3+ months" },
];

const CHECKIN: Choice[] = [
  { id: "never", label: "Never" },
  { id: "rarely", label: "Rarely" },
  { id: "sometimes", label: "Sometimes" },
  { id: "most_weeks", label: "Most weeks" },
  { id: "every_week", label: "Every week" },
];

const RESPONSIVENESS: Choice[] = [
  { id: "very_slow", label: "Very slow" },
  { id: "slow", label: "Slow" },
  { id: "okay", label: "Okay" },
  { id: "fast", label: "Fast" },
  { id: "excellent", label: "Excellent" },
];

const VALUE: Choice[] = [
  { id: "poor", label: "Poor" },
  { id: "fair", label: "Fair" },
  { id: "good", label: "Good" },
  { id: "great", label: "Great" },
  { id: "excellent", label: "Excellent" },
];

const RETURN: Choice[] = [
  { id: "never", label: "Never" },
  { id: "maybe_later", label: "Maybe later" },
  { id: "if_cheaper", label: "If it were cheaper" },
  { id: "if_better_support", label: "If support improved" },
  { id: "yes_likely", label: "Yes, likely" },
];

const RETENTION_LEVERS: Choice[] = [
  { id: "lower_price", label: "Lower price" },
  { id: "pause_billing", label: "Pause billing" },
  { id: "more_checkins", label: "More check-ins" },
  { id: "faster_replies", label: "Faster replies" },
  { id: "better_program", label: "Better program" },
  { id: "nutrition_help", label: "Nutrition help" },
  { id: "live_calls", label: "Live calls" },
  { id: "form_checks", label: "Form checks" },
  { id: "accountability", label: "More accountability" },
  { id: "community", label: "Stronger community" },
  { id: "nothing_would_keep_me", label: "Nothing would keep me" },
];

const TALKED_TO_COACH: Choice[] = [
  { id: "yes_they_helped", label: "Yes, and they helped" },
  { id: "yes_no_change", label: "Yes, but nothing changed" },
  { id: "no_didnt_want_to", label: "No, I didn't want to" },
  { id: "no_couldnt_reach", label: "No, I couldn't reach them" },
  { id: "no_didnt_know_how", label: "No, I didn't know how" },
];

const TEXT_FIELDS: { id: string; min: number; minWords: number; prompt: string }[] =
  [
    {
      id: "primary_reason_detail",
      min: 100,
      minWords: 14,
      prompt:
        "In your own words, why are you cancelling coaching? Be specific about what happened and when.",
    },
    {
      id: "retention_needs",
      min: 100,
      minWords: 14,
      prompt:
        "What would FitFo or your coach need to change for you to stay? Include price, support, programming, communication, or anything else.",
    },
    {
      id: "what_we_could_do_differently",
      min: 100,
      minWords: 14,
      prompt:
        "Looking back, what could we have done differently so you would not be cancelling today?",
    },
    {
      id: "least_valuable",
      min: 80,
      minWords: 12,
      prompt: "What part of coaching felt least valuable to you, and why?",
    },
    {
      id: "most_frustrating",
      min: 80,
      minWords: 12,
      prompt:
        "Describe the most frustrating moment during coaching, with as much detail as you can.",
    },
    {
      id: "coach_feedback",
      min: 80,
      minWords: 12,
      prompt:
        "What feedback would you give your coach directly about how they coached you?",
    },
    {
      id: "product_feedback",
      min: 100,
      minWords: 14,
      prompt:
        "What should the FitFo product team fix or improve based on your experience?",
    },
    {
      id: "anything_else",
      min: 80,
      minWords: 12,
      prompt: "Anything else we should know before we process your cancellation?",
    },
  ];

const inputClass =
  "mt-1.5 w-full rounded-xl border border-border bg-surface-muted px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary";

function toggle(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

function ChipGroup({
  options,
  selected,
  multi,
  onPick,
}: {
  options: Choice[];
  selected: string | string[] | null;
  multi?: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {options.map((opt) => {
        const active = multi
          ? Array.isArray(selected) && selected.includes(opt.id)
          : selected === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onPick(opt.id)}
            className={
              active
                ? "rounded-full border border-primary bg-primary px-3 py-1.5 text-xs font-semibold text-black"
                : "rounded-full border border-border bg-surface-muted px-3 py-1.5 text-xs font-medium text-text-secondary hover:border-primary/50 hover:text-text-primary"
            }
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function CancelInterviewForm() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [primaryReasons, setPrimaryReasons] = useState<string[]>([]);
  const [tenure, setTenure] = useState<string | null>(null);
  const [checkinFrequency, setCheckinFrequency] = useState<string | null>(null);
  const [coachResponsiveness, setCoachResponsiveness] = useState<string | null>(
    null,
  );
  const [valueForMoney, setValueForMoney] = useState<string | null>(null);
  const [wouldReturn, setWouldReturn] = useState<string | null>(null);
  const [retentionLevers, setRetentionLevers] = useState<string[]>([]);
  const [talkedToCoach, setTalkedToCoach] = useState<string | null>(null);
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(TEXT_FIELDS.map((f) => [f.id, ""])),
  );
  const [confirmPeriodEnd, setConfirmPeriodEnd] = useState(false);
  const [confirmRetention, setConfirmRetention] = useState(false);
  const [confirmHonest, setConfirmHonest] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState<{
    cancelled: boolean;
    periodEnd: string | null;
  } | null>(null);

  const contactValid = useMemo(
    () =>
      name.trim().length > 0 &&
      phone.trim().length > 0 &&
      /\S+@\S+\.\S+/.test(email.trim()),
    [name, phone, email],
  );

  const textIssues = useMemo(() => {
    const out: Record<string, string> = {};
    for (const field of TEXT_FIELDS) {
      const issue = cancelTextQualityIssue(texts[field.id], {
        minChars: field.min,
        minWords: field.minWords,
        minUniqueWords: Math.max(7, Math.floor(field.minWords / 2)),
        prompt: field.prompt,
      });
      if (issue) out[field.id] = issue;
    }
    return out;
  }, [texts]);

  const clientValid =
    contactValid &&
    primaryReasons.length >= 1 &&
    tenure &&
    checkinFrequency &&
    coachResponsiveness &&
    valueForMoney &&
    wouldReturn &&
    retentionLevers.length >= 2 &&
    talkedToCoach &&
    confirmPeriodEnd &&
    confirmRetention &&
    confirmHonest &&
    Object.keys(textIssues).length === 0;

  const submit = async () => {
    if (!clientValid || submitting) return;
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    const survey = {
      primary_reasons: primaryReasons,
      tenure,
      checkin_frequency: checkinFrequency,
      coach_responsiveness: coachResponsiveness,
      value_for_money: valueForMoney,
      would_return: wouldReturn,
      retention_levers: retentionLevers,
      talked_to_coach: talkedToCoach,
      confirm_period_end: true as const,
      confirm_considered_retention: true as const,
      confirm_answers_honest: true as const,
      ...Object.fromEntries(
        TEXT_FIELDS.map((f) => [f.id, texts[f.id].trim()]),
      ),
    };

    try {
      const res = await fetch(`${API_BASE}/feedback/cancellation/coaching`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim(),
          survey,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = body?.detail;
        if (detail && typeof detail === "object") {
          setError(
            typeof detail.message === "string"
              ? detail.message
              : "Please complete every question with more detail.",
          );
          if (detail.field_errors && typeof detail.field_errors === "object") {
            setFieldErrors(detail.field_errors as Record<string, string>);
          }
        } else {
          setError(
            typeof detail === "string"
              ? detail
              : `Something went wrong (HTTP ${res.status}).`,
          );
        }
        return;
      }
      setDone({
        cancelled: Boolean(body.cancelled),
        periodEnd: body.current_period_end ?? null,
      });
      trackCancelRefundRequest({
        source: "coaching_cancel_survey",
        wants_cancellation: true,
      });
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="rounded-2xl border border-emerald-700/50 bg-emerald-950/30 p-6 sm:p-8">
        <h2 className="text-xl font-semibold text-text-primary">
          {done.cancelled
            ? "Your coaching is set to cancel"
            : "Got it — your cancellation request is in"}
        </h2>
        <p className="mt-3 text-text-secondary">
          {done.cancelled
            ? `You keep access until the end of your paid period${
                done.periodEnd
                  ? ` (${new Date(done.periodEnd).toLocaleDateString()})`
                  : ""
              }. You won’t be charged again.`
            : "We’ll cancel your coaching and follow up by email or text once it’s confirmed. You won’t be charged again."}
        </p>
        <p className="mt-3 text-text-secondary">
          Thank you for the detailed answers — they go straight to the FitFo team.
        </p>
        <p className="mt-4 text-sm text-text-muted">— FitFo</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-text-primary">Your details</h2>
        <p className="mt-1 text-sm text-text-secondary">
          Required so we can find your account and cancel the right subscription.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block text-xs font-semibold uppercase tracking-wide text-text-muted">
            Full name
            <input
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wide text-text-muted">
            Phone
            <input
              className={inputClass}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
            />
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wide text-text-muted">
            Email
            <input
              className={inputClass}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </label>
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <p className="rounded-lg border border-amber-700/40 bg-amber-950/20 px-4 py-3 text-sm text-text-secondary">
          Cancellation requires a full exit interview. Every question is required,
          answers must be detailed, and we review them before your subscription is
          set to end.
        </p>

        <div className="mt-6 space-y-7">
          <div>
            <h3 className="text-sm font-semibold text-text-primary">
              Why are you cancelling? (pick all that apply)
            </h3>
            <ChipGroup
              options={PRIMARY_REASONS}
              selected={primaryReasons}
              multi
              onPick={(id) => setPrimaryReasons((prev) => toggle(prev, id))}
            />
            {fieldErrors.primary_reasons ? (
              <p className="mt-2 text-sm text-red-400">{fieldErrors.primary_reasons}</p>
            ) : null}
          </div>

          {(
            [
              ["How long were you in coaching?", TENURE, tenure, setTenure],
              [
                "How often did you complete check-ins?",
                CHECKIN,
                checkinFrequency,
                setCheckinFrequency,
              ],
              [
                "How responsive was your coach?",
                RESPONSIVENESS,
                coachResponsiveness,
                setCoachResponsiveness,
              ],
              [
                "How was the value for money?",
                VALUE,
                valueForMoney,
                setValueForMoney,
              ],
              [
                "Would you return to coaching later?",
                RETURN,
                wouldReturn,
                setWouldReturn,
              ],
              [
                "Did you talk to your coach before cancelling?",
                TALKED_TO_COACH,
                talkedToCoach,
                setTalkedToCoach,
              ],
            ] as const
          ).map(([label, options, selected, setter]) => (
            <div key={label}>
              <h3 className="text-sm font-semibold text-text-primary">{label}</h3>
              <ChipGroup
                options={options}
                selected={selected}
                onPick={(id) => setter(id)}
              />
            </div>
          ))}

          <div>
            <h3 className="text-sm font-semibold text-text-primary">
              What might have kept you? (pick at least 2)
            </h3>
            <ChipGroup
              options={RETENTION_LEVERS}
              selected={retentionLevers}
              multi
              onPick={(id) => setRetentionLevers((prev) => toggle(prev, id))}
            />
            {fieldErrors.retention_levers ? (
              <p className="mt-2 text-sm text-red-400">
                {fieldErrors.retention_levers}
              </p>
            ) : null}
          </div>

          {TEXT_FIELDS.map((field) => (
            <label key={field.id} className="block">
              <span className="text-sm font-semibold text-text-primary">
                {field.prompt}
              </span>
              <span className="mt-1 block text-xs text-text-muted">
                Min {field.min} characters · {field.minWords} real words ·{" "}
                {texts[field.id].trim().length} so far
              </span>
              <textarea
                className={`${inputClass} min-h-[110px] resize-y`}
                value={texts[field.id]}
                onChange={(e) =>
                  setTexts((prev) => ({ ...prev, [field.id]: e.target.value }))
                }
              />
              {(fieldErrors[field.id] || textIssues[field.id]) &&
              texts[field.id].trim().length > 0 ? (
                <p className="mt-2 text-sm text-red-400">
                  {fieldErrors[field.id] || textIssues[field.id]}
                </p>
              ) : null}
            </label>
          ))}

          <div className="space-y-3">
            {(
              [
                [
                  "I understand access continues until the end of my paid period.",
                  confirmPeriodEnd,
                  setConfirmPeriodEnd,
                ],
                [
                  "I considered staying (retention offer / talking to my coach) before cancelling.",
                  confirmRetention,
                  setConfirmRetention,
                ],
                [
                  "My answers are honest and complete.",
                  confirmHonest,
                  setConfirmHonest,
                ],
              ] as const
            ).map(([label, value, setter]) => (
              <label
                key={label}
                className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-muted px-3 py-3 text-sm text-text-secondary"
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={value}
                  onChange={(e) => setter(e.target.checked)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      {error ? (
        <p className="rounded-xl border border-red-700/40 bg-red-950/30 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        disabled={!clientValid || submitting}
        onClick={() => void submit()}
        className="w-full rounded-xl bg-primary px-4 py-3.5 text-sm font-bold text-black disabled:opacity-40"
      >
        {submitting
          ? "Reviewing your answers…"
          : "Submit exit interview and cancel"}
      </button>
      {!clientValid ? (
        <p className="text-center text-xs text-text-muted">
          Everything is mandatory — contact info, every choice, every written
          answer (with minimum lengths), and all three confirmations.
        </p>
      ) : null}
    </div>
  );
}
