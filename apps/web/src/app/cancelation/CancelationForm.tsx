"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { trackCancelRefundRequest } from "@/lib/analytics";
import { cancelTextQualityIssue } from "@/lib/cancelTextQuality";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const COACHING_CANCEL_PATH = "/coaching/cancel";

const WHAT_OPTIONS = [
  "Fitfo Pro (app subscription)",
  "1-on-1 coaching",
  "2-on-1 coaching",
  "Not sure — cancel everything",
] as const;

const COACHING_WHAT = new Set<string>([
  "1-on-1 coaching",
  "2-on-1 coaching",
]);

const REASON_OPTIONS = [
  "Too expensive",
  "Not using it enough",
  "Didn't mean to sign up",
  "Missing a feature I need",
  "Found something else",
  "Something else",
] as const;

export function CancelationForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [what, setWhat] = useState("");
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const selectWhat = (opt: (typeof WHAT_OPTIONS)[number]) => {
    if (COACHING_WHAT.has(opt)) {
      router.push(COACHING_CANCEL_PATH);
      return;
    }
    setWhat(opt);
  };

  const DETAILS_MIN = 80;
  const DETAILS_MIN_WORDS = 12;

  const detailsIssue = useMemo(
    () =>
      cancelTextQualityIssue(details, {
        minChars: DETAILS_MIN,
        minWords: DETAILS_MIN_WORDS,
        minUniqueWords: 8,
        prompt: "Why are you canceling?",
      }),
    [details],
  );

  const valid = useMemo(
    () =>
      name.trim().length > 0 &&
      /\S+@\S+\.\S+/.test(email.trim()) &&
      phone.trim().length > 0 &&
      what.length > 0 &&
      reason.length > 0 &&
      !detailsIssue,
    [name, email, phone, what, reason, detailsIssue],
  );

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/feedback/cancellation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim(),
          wants_cancellation: true,
          cancel_reason: reason,
          answers: {
            what_to_cancel: {
              question: "What do you want to cancel?",
              value: what,
            },
            cancel_reason: {
              question: "Why are you canceling?",
              value: reason,
            },
            details: {
              question: "Anything else we should know?",
              value: details.trim(),
            },
          },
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
        source: "cancelation_form",
        wants_cancellation: true,
        what_to_cancel: what,
        cancel_reason: reason,
      });
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="rounded-3xl border border-emerald-700/50 bg-emerald-950/30 p-6 sm:p-8">
        <h2
          className="text-xl font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Got it — your cancelation request is in.
        </h2>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          We&apos;ll cancel it and follow up by email or text once it&apos;s
          confirmed. You won&apos;t be charged again.
        </p>
        <p className="mt-4 text-sm text-[var(--text-muted)]">— Fitfo</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-7">
        <h2
          className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Your details
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          So we can find your account and confirm the cancelation.
        </p>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Full name" required>
            <input
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your full name"
              autoComplete="name"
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
        </div>
      </section>

      <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-7">
        <h2
          className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          What do you want to cancel?{" "}
          <span className="text-[var(--primary)]">*</span>
        </h2>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Cancelling coaching? Use the{" "}
          <a
            href={COACHING_CANCEL_PATH}
            className="font-semibold text-[var(--primary-bright)] underline-offset-2 hover:underline"
          >
            coaching cancel form
          </a>{" "}
          (or pick 1-on-1 / 2-on-1 below).
        </p>
        <div className="mt-4 flex flex-col gap-2">
          {WHAT_OPTIONS.map((opt) => (
            <OptionRow
              key={opt}
              name="what"
              label={opt}
              checked={what === opt}
              onSelect={() => selectWhat(opt)}
            />
          ))}
        </div>
      </section>

      <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-7">
        <h2
          className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Why are you canceling?{" "}
          <span className="text-[var(--primary)]">*</span>
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Honest answers help us fix what&apos;s broken, not judge you.
        </p>
        <div className="mt-4 flex flex-col gap-2">
          {REASON_OPTIONS.map((opt) => (
            <OptionRow
              key={opt}
              name="reason"
              label={opt}
              checked={reason === opt}
              onSelect={() => setReason(opt)}
            />
          ))}
        </div>

        <Field
          label="Tell us exactly why (80+ characters, 12+ real words)"
          required
        >
          <textarea
            className={`${inputClass} mt-4 min-h-[96px] resize-y`}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="What happened, what you expected, and why you’re canceling…"
          />
          <p className="mt-1.5 text-xs text-[var(--text-muted)]">
            {details.trim().length}/80 chars — real words only, no letter spam.
          </p>
          {details.trim().length > 0 && detailsIssue ? (
            <p className="mt-1.5 text-xs text-red-400">{detailsIssue}</p>
          ) : null}
        </Field>
      </section>

      {error && (
        <div className="rounded-xl border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <button
          onClick={() => void submit()}
          disabled={!valid || submitting}
          className="cta-lift w-full rounded-xl bg-[var(--primary)] px-5 py-3.5 text-base font-bold text-white shadow disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:px-8"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {submitting ? "Submitting…" : "Submit cancelation request"}
        </button>
        {!valid && (
          <p className="text-xs text-[var(--text-muted)]">
            Everything is mandatory — contact details, what you&apos;re
            canceling, why, and a detailed note (80+ characters).
          </p>
        )}
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition focus:border-[var(--primary-bright)]";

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
    <label className="flex flex-col gap-1.5 text-sm text-[var(--text-secondary)]">
      <span>
        {label}
        {required ? <span className="text-[var(--primary)]"> *</span> : null}
      </span>
      {children}
    </label>
  );
}

function OptionRow({
  name,
  label,
  checked,
  onSelect,
}: {
  name: string;
  label: string;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-[14px] transition ${
        checked
          ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--text-primary)]"
          : "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]"
      }`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        className="accent-[var(--primary)]"
      />
      <span>{label}</span>
    </label>
  );
}
