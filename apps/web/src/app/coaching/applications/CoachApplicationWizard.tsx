"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ExternalLink } from "lucide-react";

import {
  isCoachApplicationDraftComplete,
  loadCoachApplicationDraft,
  patchCoachApplicationDraft,
  WIZARD_STEPS,
  type CoachApplicationDraft,
} from "@/lib/coachApplicationDraft";
import { getCoachToken, updateCoachProfile } from "@/lib/coachingApi";

import { CoachApplicationAccountStep } from "./CoachApplicationAccountStep";
import {
  CoachApplicationForm,
  readCoachApplicationFormDraft,
  submitCoachApplicationFromDraft,
} from "./CoachApplicationForm";

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[15px] text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--primary)]";

function stepFromDraft(draft: CoachApplicationDraft | null, urlStep: number | null): 1 | 2 | 3 | 4 {
  if (urlStep && urlStep >= 1 && urlStep <= 4) return urlStep as 1 | 2 | 3 | 4;
  const saved = draft?.wizard_step;
  if (saved && saved >= 1 && saved <= 4) return saved;
  return 1;
}

export function CoachApplicationWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  // Draft lives in localStorage — render a loading shell until it's read so
  // SSR markup and the first client render can't disagree.
  const [hydrated, setHydrated] = useState(false);
  const [draft, setDraft] = useState<CoachApplicationDraft>({});
  const [, setFormValid] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [wantsIntroCall, setWantsIntroCall] = useState(true);
  const [introCallEmail, setIntroCallEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);  
  const [hydrated, setHydrated] = useState(false);  

  useEffect(() => {
    const loaded = loadCoachApplicationDraft();
    setDraft(loaded ?? {});
    const urlStep = Number(searchParams.get("step")) || null;
    setStep(stepFromDraft(loaded, urlStep));
    setIntroCallEmail(loaded?.intro_call_email ?? loaded?.email ?? "");
    setWantsIntroCall(loaded?.wants_intro_call ?? true);
    setHydrated(true);
  }, [searchParams]);

  useEffect(() => {
    if (!hydrated) return;
    if (searchParams.get("sandbox") === "1") {
      const next = patchCoachApplicationDraft({ sandbox_visited: true, wizard_step: 4 });
      setDraft(next);
      setStep(4);
    }
  }, [hydrated, searchParams]);

  const goToStep = useCallback(
    (next: 1 | 2 | 3 | 4) => {
      setStep(next);
      const updated = patchCoachApplicationDraft({ wizard_step: next });
      setDraft(updated);
      router.replace(`/coaching/applications?step=${next}`, { scroll: false });
    },
    [router],
  );

  const syncCoachProfileFromDraft = useCallback(async (current: CoachApplicationDraft) => {
    if (current.account_mode !== "account" || !getCoachToken()) return;
    try {
      await updateCoachProfile({
        name: (current.full_name ?? "").trim() || undefined,
        brand_name: (current.full_name ?? "").trim() || undefined,
        email: (current.email ?? "").trim() || undefined,
      });
    } catch {
      /* non-blocking — application draft is the source of truth for review */
    }
  }, []);

  const accountLabel = useMemo(() => {
    if (draft.account_mode === "guest") return "Guest (local only)";
    if (draft.coach_handle) return `@${draft.coach_handle.replace(/^@+/, "")}`;
    if (getCoachToken()) return "Signed in";
    return "Not set";
  }, [draft.account_mode, draft.coach_handle]);

  if (!hydrated) {
    return (
      <div className="rounded-2xl border border-[var(--border-soft)] bg-[var(--surface)] px-6 py-10 text-center text-sm text-[var(--text-muted)]">
        Loading your application…
      </div>
    );
  }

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
          Thanks for applying to coach on FitFo. Our team reviews every application by hand.
          {wantsIntroCall
            ? " If you're accepted, we'll email you at the address you left to schedule a live introductory call."
            : " If it's a fit, we'll reply by email with next steps."}
        </p>
        {draft.account_mode === "account" && draft.coach_handle ? (
          <p className="mt-4 text-sm text-[var(--text-secondary)]">
            Your coaching handle{" "}
            <span className="font-semibold text-[var(--text-primary)]">
              fitfo.app/{draft.coach_handle.replace(/^@+/, "")}
            </span>{" "}
            is reserved — finish onboarding after approval.
          </p>
        ) : null}
        <p className="mt-4 text-sm text-[var(--text-muted)]">— FitFo</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <nav aria-label="Application progress" className="grid gap-2 sm:grid-cols-4">
        {WIZARD_STEPS.map((item) => {
          const active = step === item.id;
          const complete = step > item.id;
          return (
            <div
              key={item.id}
              className={`rounded-2xl border px-3 py-3 transition ${
                active
                  ? "border-[var(--primary)] bg-[var(--primary-soft)]"
                  : complete
                    ? "border-emerald-700/40 bg-emerald-950/20"
                    : "border-[var(--border-soft)] bg-[var(--surface)]/60"
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    complete
                      ? "bg-emerald-500 text-black"
                      : active
                        ? "bg-[var(--primary)] text-black"
                        : "bg-[var(--surface-muted)] text-[var(--text-muted)]"
                  }`}
                >
                  {complete ? <Check size={14} strokeWidth={3} /> : item.id}
                </span>
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">{item.label}</span>
              </div>
              <p className="mt-1 pl-8 text-[11px] leading-snug text-[var(--text-muted)]">{item.short}</p>
            </div>
          );
        })}
      </nav>

      {step === 1 ? (
        <CoachApplicationAccountStep
          onComplete={(result) => {
            const next = patchCoachApplicationDraft({
              account_mode: result.account_mode,
              coach_handle: result.coach_handle,
              coach_id: result.coach_id,
              handle: result.handle_prefill ?? draft.handle,
              wizard_step: 2,
            });
            setDraft(next);
            goToStep(2);
          }}
        />
      ) : null}

      {step === 2 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-soft)] bg-[var(--surface-muted)] px-4 py-3 text-sm">
            <span className="text-[var(--text-secondary)]">
              Coaching account:{" "}
              <span className="font-semibold text-[var(--text-primary)]">{accountLabel}</span>
            </span>
            <button
              type="button"
              onClick={() => goToStep(1)}
              className="text-[13px] font-semibold text-[var(--primary-bright)] underline-offset-2 hover:underline"
            >
              Change
            </button>
          </div>
          <CoachApplicationForm
            mode="wizard"
            onValidChange={setFormValid}
            onContinue={() => {
              void (async () => {
                const current = readCoachApplicationFormDraft();
                await syncCoachProfileFromDraft(current);
                const next = patchCoachApplicationDraft({ ...current, wizard_step: 3 });
                setDraft(next);
                setIntroCallEmail(current.email ?? introCallEmail);
                goToStep(3);
              })();
            }}
          />
        </>
      ) : null}

      {step === 3 ? (
        <div className="space-y-5 rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-6">
          <h2
            className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Explore the live sandbox
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            Walk through the real coach dashboard — clients, revenue simulator, messages, and
            payouts — prefilled from what you wrote in step 2. Nothing you click is live.
          </p>
          <ul className="grid gap-2 text-sm text-[var(--text-secondary)] sm:grid-cols-2">
            {[
              "Today panel + client roster",
              "Revenue simulator with your pricing",
              "Inbox, check-ins, and plan builder",
              "Growth tools and payout history",
            ].map((item) => (
              <li
                key={item}
                className="rounded-xl border border-[var(--border-soft)] bg-[var(--surface-muted)] px-3 py-2"
              >
                {item}
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link
              href="/coaching/applications/sandbox?return=application"
              onClick={() => patchCoachApplicationDraft({ sandbox_visited: true })}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-[var(--primary)] px-6 py-4 text-[15px] font-semibold text-black transition hover:opacity-90"
            >
              Open live sandbox
              <ExternalLink size={16} />
            </Link>
            <button
              type="button"
              onClick={() => goToStep(2)}
              className="rounded-2xl border border-[var(--border)] px-6 py-4 text-[15px] font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
            >
              Back
            </button>
          </div>
          {draft.sandbox_visited ? (
            <button
              type="button"
              onClick={() => goToStep(4)}
              className="w-full rounded-2xl border border-emerald-600/40 bg-emerald-950/20 px-6 py-3.5 text-[15px] font-semibold text-emerald-200 transition hover:bg-emerald-950/30"
            >
              I&apos;ve toured the sandbox — continue to submit →
            </button>
          ) : (
            <p className="text-[12px] text-[var(--text-muted)]">
              Open the sandbox at least once, then you can continue to submit.
            </p>
          )}
        </div>
      ) : null}

      {step === 4 ? (
        <div className="space-y-6">
          <div className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-6">
            <h2
              className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Submit your application
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Double-check the highlights below, then send everything to our team.
            </p>
            <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
              {[
                ["Name", draft.full_name],
                ["Email", draft.email],
                ["Handle", draft.handle],
                ["Audience", draft.combined_following],
                ["Monthly reach", draft.monthly_estimate],
                ["Account", accountLabel],
                ["Sandbox", draft.sandbox_visited ? "Completed" : "Not yet"],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl bg-[var(--surface-muted)] px-3 py-2">
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    {label}
                  </dt>
                  <dd className="mt-0.5 text-[var(--text-primary)]">{value || "—"}</dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              onClick={() => goToStep(2)}
              className="mt-4 text-[13px] font-semibold text-[var(--primary-bright)] underline-offset-2 hover:underline"
            >
              Edit application answers
            </button>
          </div>

          <div className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-6">
            <h3 className="text-base font-bold text-[var(--text-primary)]">Live introductory call</h3>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              If you&apos;re accepted, we&apos;ll reach out to schedule a short intro call. Leave the
              best email to reach you.
            </p>
            <label className="mt-4 flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-[var(--text-primary)]">Intro call email</span>
              <input
                className={inputClass}
                type="email"
                value={introCallEmail}
                onChange={(e) => {
                  setIntroCallEmail(e.target.value);
                  patchCoachApplicationDraft({ intro_call_email: e.target.value });
                }}
                placeholder="you@email.com"
              />
            </label>
            <label className="mt-4 flex cursor-pointer items-start gap-3 text-[14px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={wantsIntroCall}
                onChange={(e) => {
                  setWantsIntroCall(e.target.checked);
                  patchCoachApplicationDraft({ wants_intro_call: e.target.checked });
                }}
                className="mt-1 accent-[var(--primary)]"
              />
              <span>Yes — email me to schedule a live introductory call if I&apos;m accepted.</span>
            </label>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[14px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={agreeTerms}
              onChange={(e) => setAgreeTerms(e.target.checked)}
              className="mt-1 accent-[var(--primary)]"
            />
            <span>
              I agree to be contacted by FitFo about this application and understand that submitting
              does not guarantee approval. I have read the{" "}
              <Link href="/terms" className="text-[var(--primary-bright)] underline underline-offset-2" target="_blank">
                Terms of Service
              </Link>
              .
            </span>
          </label>

          {submitError ? (
            <p className="rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
              {submitError}
            </p>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              disabled={
                !agreeTerms ||
                submitting ||
                !draft.sandbox_visited ||
                !isCoachApplicationDraftComplete(draft)
              }
              onClick={() => {
                void (async () => {
                  setSubmitting(true);
                  setSubmitError(null);
                  try {
                    const current = readCoachApplicationFormDraft();
                    await submitCoachApplicationFromDraft(current, {
                      agree_terms: agreeTerms,
                      coach_id: draft.coach_id,
                      account_mode: draft.account_mode,
                      sandbox_visited: draft.sandbox_visited,
                      intro_call_email: introCallEmail.trim(),
                      wants_intro_call: wantsIntroCall,
                    });
                    setDone(true);
                  } catch (exc) {
                    setSubmitError(exc instanceof Error ? exc.message : String(exc));
                  } finally {
                    setSubmitting(false);
                  }
                })();
              }}
              className="flex-1 rounded-2xl bg-[var(--primary)] px-6 py-4 text-[15px] font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting ? "Submitting…" : "Submit application"}
            </button>
            {!draft.sandbox_visited ? (
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="rounded-2xl border border-[var(--border)] px-6 py-4 text-[15px] font-semibold text-[var(--text-secondary)]"
              >
                Tour sandbox first
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
