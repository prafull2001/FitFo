"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import {
  loadCoachApplicationDraft,
  saveCoachApplicationDraft,
  type CoachApplicationDraft,
} from "@/lib/coachApplicationDraft";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const COMBINED_FOLLOWING_OPTIONS = [
  "Under 5K",
  "5K–25K",
  "25K–100K",
  "100K–500K",
  "500K–2M",
  "2M+",
] as const;

const INTEREST_LEVEL_OPTIONS = [
  "Ready to launch now",
  "Very interested",
  "Interested — still exploring",
  "Just curious",
] as const;

const MONTHLY_ESTIMATE_OPTIONS = [
  "Under 10",
  "10–50",
  "50–150",
  "150–500",
  "500–1,500",
  "1,500+",
] as const;

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[15px] text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--primary)]";

const textareaClass = `${inputClass} min-h-[120px] resize-y leading-relaxed`;

export function CoachApplicationForm({
  mode = "standalone",
  onContinue,
  onValidChange,
}: {
  /** standalone = legacy single-page submit; wizard = step 2 of the 4-step flow */
  mode?: "standalone" | "wizard";
  onContinue?: () => void;
  onValidChange?: (valid: boolean) => void;
} = {}) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [handle, setHandle] = useState("");
  const [otherHandles, setOtherHandles] = useState("");
  const [combinedFollowing, setCombinedFollowing] = useState("");
  const [interestLevel, setInterestLevel] = useState("");
  const [monthlyEstimate, setMonthlyEstimate] = useState("");
  const [plansOffered, setPlansOffered] = useState("");
  const [uniqueValue, setUniqueValue] = useState("");
  const [anythingElse, setAnythingElse] = useState("");
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [draftHydrated, setDraftHydrated] = useState(false);

  useEffect(() => {
    const draft = loadCoachApplicationDraft();
    if (draft) {
      setFullName(draft.full_name ?? "");
      setEmail(draft.email ?? "");
      setPhone(draft.phone ?? "");
      setHandle(draft.handle ?? "");
      setOtherHandles(draft.other_handles ?? "");
      setCombinedFollowing(draft.combined_following ?? "");
      setInterestLevel(draft.interest_level ?? "");
      setMonthlyEstimate(draft.monthly_estimate ?? "");
      setPlansOffered(draft.plans_offered ?? "");
      setUniqueValue(draft.unique_value ?? "");
      setAnythingElse(draft.anything_else ?? "");
    }
    setDraftHydrated(true);
  }, []);

  useEffect(() => {
    if (!draftHydrated) return;
    const draft: CoachApplicationDraft = {
      full_name: fullName,
      email,
      phone,
      handle,
      other_handles: otherHandles,
      combined_following: combinedFollowing,
      interest_level: interestLevel,
      monthly_estimate: monthlyEstimate,
      plans_offered: plansOffered,
      unique_value: uniqueValue,
      anything_else: anythingElse,
    };
    saveCoachApplicationDraft(draft);
  }, [
    draftHydrated,
    fullName,
    email,
    phone,
    handle,
    otherHandles,
    combinedFollowing,
    interestLevel,
    monthlyEstimate,
    plansOffered,
    uniqueValue,
    anythingElse,
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const formValid = useMemo(
    () =>
      fullName.trim().length > 0 &&
      /\S+@\S+\.\S+/.test(email.trim()) &&
      handle.trim().length >= 2 &&
      combinedFollowing.length > 0 &&
      interestLevel.length > 0 &&
      monthlyEstimate.length > 0 &&
      plansOffered.trim().length >= 20 &&
      uniqueValue.trim().length >= 20 &&
      (mode === "wizard" ? true : agreeTerms),
    [
      agreeTerms,
      combinedFollowing,
      email,
      fullName,
      handle,
      interestLevel,
      mode,
      monthlyEstimate,
      plansOffered,
      uniqueValue,
    ],
  );

  useEffect(() => {
    onValidChange?.(formValid);
  }, [formValid, onValidChange]);

  const valid = mode === "standalone" ? formValid && agreeTerms : formValid;

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/feedback/coach-application`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          handle: handle.trim(),
          other_handles: otherHandles.trim() || undefined,
          combined_following: combinedFollowing,
          interest_level: interestLevel,
          monthly_estimate: monthlyEstimate,
          plans_offered: plansOffered.trim(),
          unique_value: uniqueValue.trim(),
          anything_else: anythingElse.trim() || undefined,
          agree_terms: agreeTerms,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        let message = `Something went wrong (HTTP ${res.status}).`;
        try {
          // FastAPI validation errors put an array in `detail`; only trust it
          // when it's a plain string, otherwise we'd render "[object Object]".
          const detail: unknown = JSON.parse(body).detail;
          if (typeof detail === "string" && detail.trim()) message = detail;
        } catch {
          /* keep default */
        }
        throw new Error(message);
      }
      setDone(true);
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
          Application received.
        </h2>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          Thanks for applying to coach on FitFo. Our team reviews every
          application by hand — if it&apos;s a fit, we&apos;ll reply by email
          with next steps.
        </p>
        <p className="mt-4 text-sm text-[var(--text-muted)]">— FitFo</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="rounded-2xl border border-[var(--border-soft)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--text-secondary)]">
        Tell us who you are, where your audience lives, and what you&apos;d
        offer as a coach on FitFo. The more detail you share, the faster we
        can review your application.
      </div>

      <Section title="Contact" required description="How we reach you if you're approved.">
        <Field label="Full name" required>
          <input
            className={inputClass}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Your name"
            maxLength={200}
          />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Email" required>
            <input
              className={inputClass}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@email.com"
              maxLength={320}
            />
          </Field>
          <Field label="Phone">
            <input
              className={inputClass}
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1 555 123 4567"
              maxLength={60}
            />
          </Field>
        </div>
      </Section>

      <Section
        title="Your audience"
        required
        description="Where your community lives today."
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="What's your handle?" required hint="@handle on your main platform">
            <input
              className={inputClass}
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="@yourhandle"
              maxLength={200}
            />
          </Field>
          <Field
            label="Other handles"
            hint="TikTok, YouTube, X — anywhere else your audience lives"
          >
            <input
              className={inputClass}
              value={otherHandles}
              onChange={(e) => setOtherHandles(e.target.value)}
              placeholder="@handle (TikTok), @handle (YouTube)..."
              maxLength={500}
            />
          </Field>
        </div>
        <Field
          label="Combined following"
          required
          hint="Across every platform, roughly."
        >
          <div className="flex flex-wrap gap-2">
            {COMBINED_FOLLOWING_OPTIONS.map((option) => (
              <Chip
                key={option}
                label={option}
                selected={combinedFollowing === option}
                onToggle={() =>
                  setCombinedFollowing(
                    combinedFollowing === option ? "" : option,
                  )
                }
              />
            ))}
          </div>
        </Field>
      </Section>

      <Section title="Your interest" required>
        <Field label="How interested are you in coaching on FitFo?" required>
          <div className="flex flex-wrap gap-2">
            {INTEREST_LEVEL_OPTIONS.map((option) => (
              <Chip
                key={option}
                label={option}
                selected={interestLevel === option}
                onToggle={() =>
                  setInterestLevel(interestLevel === option ? "" : option)
                }
              />
            ))}
          </div>
        </Field>
        <Field
          label="How many people could you bring in a month?"
          required
          hint="Your honest estimate — we'd rather know the real number."
        >
          <div className="flex flex-wrap gap-2">
            {MONTHLY_ESTIMATE_OPTIONS.map((option) => (
              <Chip
                key={option}
                label={option}
                selected={monthlyEstimate === option}
                onToggle={() =>
                  setMonthlyEstimate(monthlyEstimate === option ? "" : option)
                }
              />
            ))}
          </div>
        </Field>
      </Section>

      <Section title="Your offer" required description="What you'd bring to FitFo as a coach.">
        <Field
          label="What plan(s) would you offer?"
          required
          hint="Price points, length, what's included — 1:1, group, program drops."
        >
          <textarea
            className={textareaClass}
            value={plansOffered}
            onChange={(e) => setPlansOffered(e.target.value)}
            placeholder="I'd offer a $99/month group program that..."
            maxLength={4000}
          />
          {plansOffered.length > 0 && plansOffered.trim().length < 20 ? (
            <span className="text-[12px] text-[var(--text-muted)]">
              A bit more detail, please.
            </span>
          ) : null}
        </Field>
        <Field
          label="What will make you unique on FitFo?"
          required
          hint="Why would someone pick your coaching over anyone else's?"
        >
          <textarea
            className={textareaClass}
            value={uniqueValue}
            onChange={(e) => setUniqueValue(e.target.value)}
            placeholder="My approach is different because..."
            maxLength={4000}
          />
          {uniqueValue.length > 0 && uniqueValue.trim().length < 20 ? (
            <span className="text-[12px] text-[var(--text-muted)]">
              A bit more detail, please.
            </span>
          ) : null}
        </Field>
        <Field label="Anything else we should know?">
          <textarea
            className={textareaClass}
            value={anythingElse}
            onChange={(e) => setAnythingElse(e.target.value)}
            placeholder="Timeline, existing clients, team size, past launches..."
            maxLength={4000}
          />
        </Field>
      </Section>

      {mode === "standalone" ? (
        <>
          <Section title="Agreement" required>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[14px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={agreeTerms}
                onChange={(e) => setAgreeTerms(e.target.checked)}
                className="mt-1 accent-[var(--primary)]"
              />
              <span>
                I agree to be contacted by FitFo about this application and understand
                that submitting does not guarantee approval. I have read the{" "}
                <Link
                  href="/terms"
                  className="text-[var(--primary-bright)] underline underline-offset-2"
                  target="_blank"
                >
                  Terms of Service
                </Link>
                .
              </span>
            </label>
          </Section>

          {error ? (
            <p className="rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
              {error}
            </p>
          ) : null}

          <button
            type="button"
            disabled={!valid || submitting}
            onClick={() => void submit()}
            className="w-full rounded-2xl bg-[var(--primary)] px-6 py-4 text-[15px] font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? "Submitting…" : "Submit application"}
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={!formValid}
          onClick={() => onContinue?.()}
          className="w-full rounded-2xl bg-[var(--primary)] px-6 py-4 text-[15px] font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Continue to live sandbox →
        </button>
      )}
    </div>
  );
}

/** Read the latest draft values for wizard step 4 submit. */
export function readCoachApplicationFormDraft(): CoachApplicationDraft {
  return loadCoachApplicationDraft() ?? {};
}

export async function submitCoachApplicationFromDraft(
  draft: CoachApplicationDraft,
  extras?: {
    agree_terms?: boolean;
    coach_id?: string;
    account_mode?: string;
    sandbox_visited?: boolean;
    intro_call_email?: string;
    wants_intro_call?: boolean;
  },
): Promise<void> {
  const res = await fetch(`${API_BASE}/feedback/coach-application`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      full_name: (draft.full_name ?? "").trim(),
      email: (draft.email ?? "").trim(),
      phone: (draft.phone ?? "").trim() || undefined,
      handle: (draft.handle ?? "").trim(),
      other_handles: (draft.other_handles ?? "").trim() || undefined,
      combined_following: draft.combined_following ?? "",
      interest_level: draft.interest_level ?? "",
      monthly_estimate: draft.monthly_estimate ?? "",
      plans_offered: (draft.plans_offered ?? "").trim(),
      unique_value: (draft.unique_value ?? "").trim(),
      anything_else: (draft.anything_else ?? "").trim() || undefined,
      agree_terms: extras?.agree_terms ?? true,
      coach_id: extras?.coach_id,
      account_mode: extras?.account_mode,
      sandbox_visited: extras?.sandbox_visited,
      intro_call_email: extras?.intro_call_email,
      wants_intro_call: extras?.wants_intro_call,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = `Something went wrong (HTTP ${res.status}).`;
    try {
      const detail: unknown = JSON.parse(body).detail;
      if (typeof detail === "string" && detail.trim()) message = detail;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
}

function Section({
  title,
  description,
  required,
  children,
}: {
  title: string;
  description?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-6">
      <h2
        className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {title}
        {required ? <span className="text-red-500"> *</span> : null}
      </h2>
      {description ? (
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{description}</p>
      ) : null}
      <div className="mt-5 space-y-5">{children}</div>
    </section>
  );
}

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm text-[var(--text-secondary)]">
      <span className="font-medium text-[var(--text-primary)]">
        {label}
        {required ? <span className="text-red-500"> *</span> : null}
      </span>
      {hint ? <span className="text-[13px] text-[var(--text-muted)]">{hint}</span> : null}
      {children}
    </label>
  );
}

function Chip({
  label,
  selected,
  onToggle,
}: {
  label: string;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`rounded-full border px-4 py-2 text-[13px] transition ${
        selected
          ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--text-primary)]"
          : "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]"
      }`}
    >
      {label}
    </button>
  );
}
