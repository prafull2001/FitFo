"use client";

import { useMemo, useState } from "react";

import { trackCancelRefundRequest } from "@/lib/analytics";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

type QuestionType = "radio" | "checkbox" | "textarea" | "text";

interface Question {
  id: string;
  number: number;
  label: string;
  help?: string;
  type: QuestionType;
  options?: string[];
  /** Allow a free-text "other"/"how much" companion field. */
  withOther?: boolean;
  placeholder?: string;
}

// Questions follow the pricing-interview script, in order.
const QUESTIONS: Question[] = [
  {
    id: "intent",
    number: 1,
    label: "When you first signed up, what did you think you were getting?",
    type: "radio",
    options: [
      "1-on-1 coaching with Jesse",
      "A monthly subscription",
      "App access",
      "A one-time course",
      "A free trial",
      "A deposit / reservation",
      "A waitlist spot",
    ],
    withOther: true,
  },
  {
    id: "payment_confusion",
    number: 2,
    label: "At what point did you realize you had paid?",
    type: "radio",
    options: [
      "Right away at checkout",
      "When I saw a bank/card charge",
      "When I got an email receipt",
      "Only later when I checked",
      "I still wasn't sure I had paid",
    ],
    withOther: true,
  },
  {
    id: "price_clarity",
    number: 3,
    label: "Before checkout, did you understand it was $100/month?",
    help: "Be honest — this helps us fix the checkout, not judge you.",
    type: "radio",
    options: ["Yes", "No", "Not sure"],
  },
  {
    id: "value_expectation",
    number: 4,
    label: "What would you expect to receive for $100/month from Jesse?",
    type: "textarea",
    placeholder: "e.g. custom program, weekly check-ins, form reviews…",
  },
  {
    id: "willingness",
    number: 5,
    label:
      "If the offer was clearly explained, would $100/month feel reasonable, expensive, or impossible?",
    type: "radio",
    options: ["Reasonable", "Expensive", "Impossible"],
  },
  {
    id: "preferred_tier",
    number: 6,
    label: "Which option would feel best for you?",
    type: "radio",
    options: [
      "$100/month — full coaching, programming, accountability, and check-ins",
      "$50/month — community, general programming, and group support",
      "$25–$30/month — app/community access only",
      "None of these",
    ],
  },
  {
    id: "needed_features",
    number: 7,
    label:
      "What would need to be included for you to feel good paying $100/month?",
    help: "Pick anything that applies.",
    type: "checkbox",
    options: [
      "Form checks",
      "Direct messages",
      "Weekly check-ins",
      "Meal help",
      "A custom plan",
      "Live calls",
      "Progress tracking",
    ],
    withOther: true,
  },
  {
    id: "cancel_reason",
    number: 8,
    label: "What made you want to cancel?",
    type: "radio",
    options: ["Price", "Confusion", "Trust", "Not ready", "Something else"],
    withOther: true,
  },
  {
    id: "comparison",
    number: 9,
    label:
      "Have you paid for coaching, programs, or fitness apps before? If yes, how much?",
    type: "text",
    placeholder: "e.g. Yes — $40/mo app, or No",
  },
  {
    id: "save_down",
    number: 10,
    label:
      "If full coaching was too much, would you still want a lower-access version with Jesse for $49/month?",
    type: "radio",
    options: ["Yes", "No", "Maybe"],
  },
];

type AnswerValue = {
  value?: string;
  values?: string[];
  other?: string;
};

export function CancelInterviewForm() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const contactValid = useMemo(
    () =>
      name.trim().length > 0 &&
      phone.trim().length > 0 &&
      /\S+@\S+\.\S+/.test(email.trim()),
    [name, phone, email],
  );

  const setRadio = (id: string, value: string) =>
    setAnswers((a) => ({ ...a, [id]: { ...a[id], value } }));

  const toggleCheckbox = (id: string, option: string) =>
    setAnswers((a) => {
      const current = a[id]?.values ?? [];
      const values = current.includes(option)
        ? current.filter((v) => v !== option)
        : [...current, option];
      return { ...a, [id]: { ...a[id], values } };
    });

  const setText = (id: string, value: string) =>
    setAnswers((a) => ({ ...a, [id]: { ...a[id], value } }));

  const setOther = (id: string, other: string) =>
    setAnswers((a) => ({ ...a, [id]: { ...a[id], other } }));

  const submit = async () => {
    if (!contactValid || submitting) return;
    setSubmitting(true);
    setError(null);

    // Flatten answers to a readable shape for the backend jsonb column.
    const flat: Record<string, unknown> = {};
    for (const q of QUESTIONS) {
      const a = answers[q.id];
      if (!a) continue;
      const entry: Record<string, unknown> = { question: q.label };
      if (q.type === "checkbox") entry.values = a.values ?? [];
      else entry.value = a.value ?? "";
      if (q.withOther && a.other) entry.other = a.other;
      flat[q.id] = entry;
    }

    try {
      const res = await fetch(`${API_BASE}/feedback/cancellation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim(),
          wants_cancellation: true,
          cancel_reason: answers.cancel_reason?.value ?? null,
          answers: flat,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        let message = `Something went wrong (HTTP ${res.status}).`;
        try {
          message = JSON.parse(body).detail || message;
        } catch {
          /* keep default */
        }
        throw new Error(message);
      }
      setDone(true);
      trackCancelRefundRequest({
        source: "coaching_cancel_form",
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
          Got it — your cancellation request is in.
        </h2>
        <p className="mt-3 text-text-secondary">
          We&apos;ll make sure your coaching is canceled and follow up by email or
          text once it&apos;s confirmed. You won&apos;t be charged again, and you do
          not need to send any bank details.
        </p>
        <p className="mt-3 text-text-secondary">
          Thank you for the answers — they genuinely help us make the pricing and
          checkout clearer.
        </p>
        <p className="mt-4 text-sm text-text-muted">— FitFo</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Contact / cancellation */}
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-text-primary">
          Your details
        </h2>
        <p className="mt-1 text-sm text-text-secondary">
          So we can find your account and confirm the cancellation. All three are
          required.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Full name" required>
            <input
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Noah Smith"
              autoComplete="name"
            />
          </Field>
          <Field label="Phone number" required>
            <input
              className={inputClass}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1 555 123 4567"
              inputMode="tel"
              autoComplete="tel"
            />
          </Field>
          <Field label="Email" required>
            <input
              className={inputClass}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@email.com"
              inputMode="email"
              autoComplete="email"
            />
          </Field>
        </div>
      </section>

      {/* Interview */}
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-text-primary">
          A few quick questions{" "}
          <span className="font-normal text-text-muted">(optional)</span>
        </h2>
        <p className="mt-1 text-sm text-text-secondary">
          We&apos;re trying to make pricing and checkout clearer so people know
          exactly what they&apos;re signing up for. Skip any you want.
        </p>

        <ol className="mt-6 space-y-7">
          {QUESTIONS.map((q) => (
            <li key={q.id}>
              <p className="font-medium text-text-primary">
                <span className="mr-2 text-text-muted">{q.number}.</span>
                {q.label}
              </p>
              {q.help ? (
                <p className="mt-1 text-sm text-text-muted">{q.help}</p>
              ) : null}

              <div className="mt-3">
                {q.type === "radio" && (
                  <div className="flex flex-col gap-2">
                    {q.options?.map((opt) => (
                      <label
                        key={opt}
                        className="flex cursor-pointer items-start gap-3 text-sm text-text-secondary"
                      >
                        <input
                          type="radio"
                          name={q.id}
                          checked={answers[q.id]?.value === opt}
                          onChange={() => setRadio(q.id, opt)}
                          className="mt-0.5 accent-[var(--primary)]"
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                )}

                {q.type === "checkbox" && (
                  <div className="flex flex-col gap-2">
                    {q.options?.map((opt) => (
                      <label
                        key={opt}
                        className="flex cursor-pointer items-start gap-3 text-sm text-text-secondary"
                      >
                        <input
                          type="checkbox"
                          checked={answers[q.id]?.values?.includes(opt) ?? false}
                          onChange={() => toggleCheckbox(q.id, opt)}
                          className="mt-0.5 accent-[var(--primary)]"
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                )}

                {q.type === "textarea" && (
                  <textarea
                    className={`${inputClass} min-h-[88px] resize-y`}
                    value={answers[q.id]?.value ?? ""}
                    onChange={(e) => setText(q.id, e.target.value)}
                    placeholder={q.placeholder}
                  />
                )}

                {q.type === "text" && (
                  <input
                    className={inputClass}
                    value={answers[q.id]?.value ?? ""}
                    onChange={(e) => setText(q.id, e.target.value)}
                    placeholder={q.placeholder}
                  />
                )}

                {q.withOther && (
                  <input
                    className={`${inputClass} mt-2`}
                    value={answers[q.id]?.other ?? ""}
                    onChange={(e) => setOther(q.id, e.target.value)}
                    placeholder="Something else? Add it here"
                  />
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>

      {error && (
        <div className="rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <button
          onClick={() => void submit()}
          disabled={!contactValid || submitting}
          className="cta-lift w-full rounded-xl bg-primary px-5 py-3 text-base font-semibold text-white shadow disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {submitting ? "Submitting…" : "Cancel my coaching & submit"}
        </button>
        {!contactValid && (
          <p className="text-xs text-text-muted">
            Add your name, phone, and a valid email to submit.
          </p>
        )}
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright";

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm text-text-secondary">
      <span>
        {label}
        {required ? <span className="text-primary"> *</span> : null}
      </span>
      {children}
    </label>
  );
}
