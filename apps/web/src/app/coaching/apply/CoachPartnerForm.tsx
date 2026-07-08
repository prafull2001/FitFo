"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const COMMUNITY_SIZE_OPTIONS = [
  "Under 1K",
  "1K–10K",
  "10K–50K",
  "50K–250K",
  "250K+",
] as const;

const MONETIZATION_OPTIONS = [
  "Not monetizing yet",
  "Coaching / 1:1",
  "Programs / PDFs",
  "Membership / community",
  "Brand deals only",
  "Other",
] as const;

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[15px] text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--primary)]";

const textareaClass = `${inputClass} min-h-[120px] resize-y leading-relaxed`;

export function CoachPartnerForm() {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [instagram, setInstagram] = useState("");
  const [tiktok, setTiktok] = useState("");
  const [youtube, setYoutube] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [niche, setNiche] = useState("");
  const [communitySize, setCommunitySize] = useState("");
  const [currentMonetization, setCurrentMonetization] = useState("");
  const [whyFitfo, setWhyFitfo] = useState("");
  const [communityPlan, setCommunityPlan] = useState("");
  const [anythingElse, setAnythingElse] = useState("");
  const [agreeTerms, setAgreeTerms] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const valid = useMemo(
    () =>
      fullName.trim().length > 0 &&
      /\S+@\S+\.\S+/.test(email.trim()) &&
      instagram.trim().length >= 2 &&
      niche.trim().length >= 2 &&
      communitySize.length > 0 &&
      whyFitfo.trim().length >= 20 &&
      communityPlan.trim().length >= 20 &&
      agreeTerms,
    [
      agreeTerms,
      communityPlan,
      communitySize,
      email,
      fullName,
      instagram,
      niche,
      whyFitfo,
    ],
  );

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/feedback/coach-partner-application`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          instagram: instagram.trim(),
          tiktok: tiktok.trim() || undefined,
          youtube: youtube.trim() || undefined,
          website_url: websiteUrl.trim() || undefined,
          niche: niche.trim(),
          community_size: communitySize,
          current_monetization: currentMonetization || undefined,
          why_fitfo: whyFitfo.trim(),
          community_plan: communityPlan.trim(),
          anything_else: anythingElse.trim() || undefined,
          agree_terms: agreeTerms,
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
          Thanks for applying to bring your community to FitFo. We read every
          submission — if you&apos;re a fit, someone from our team will reach out
          by email within a few business days.
        </p>
        <p className="mt-4 text-sm text-[var(--text-muted)]">— FitFo</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="rounded-2xl border border-[var(--border-soft)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--text-secondary)]">
        FitFo gives fitness creators the app, programs, payments, and operations
        layer — you bring the community. Tell us about your audience and how
        you&apos;d launch on FitFo. The more detail you share, the faster we can
        review your application.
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
        title="Your brand"
        required
        description="Where your community lives today. Instagram is required — it's how we verify creators."
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Instagram" required hint="@handle or profile URL">
            <input
              className={inputClass}
              value={instagram}
              onChange={(e) => setInstagram(e.target.value)}
              placeholder="@yourhandle"
              maxLength={200}
            />
          </Field>
          <Field label="TikTok">
            <input
              className={inputClass}
              value={tiktok}
              onChange={(e) => setTiktok(e.target.value)}
              placeholder="@handle or profile URL"
              maxLength={200}
            />
          </Field>
          <Field label="YouTube">
            <input
              className={inputClass}
              value={youtube}
              onChange={(e) => setYoutube(e.target.value)}
              placeholder="Channel URL"
              maxLength={500}
            />
          </Field>
          <Field label="Website">
            <input
              className={inputClass}
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="https://..."
              maxLength={1000}
            />
          </Field>
        </div>
      </Section>

      <Section title="Your community" required description="Help us understand your audience.">
        <Field label="Niche / focus" required hint="e.g. powerlifting for women, hybrid athlete, bodybuilding prep">
          <input
            className={inputClass}
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder="What do you train people for?"
            maxLength={500}
          />
        </Field>
        <Field label="Community size" required>
          <div className="flex flex-wrap gap-2">
            {COMMUNITY_SIZE_OPTIONS.map((option) => (
              <Chip
                key={option}
                label={option}
                selected={communitySize === option}
                onToggle={() =>
                  setCommunitySize(communitySize === option ? "" : option)
                }
              />
            ))}
          </div>
        </Field>
        <Field label="How you monetize today">
          <div className="flex flex-wrap gap-2">
            {MONETIZATION_OPTIONS.map((option) => (
              <Chip
                key={option}
                label={option}
                selected={currentMonetization === option}
                onToggle={() =>
                  setCurrentMonetization(
                    currentMonetization === option ? "" : option,
                  )
                }
              />
            ))}
          </div>
        </Field>
      </Section>

      <Section title="Your FitFo launch" required description="Why you want in and what you'd build first.">
        <Field
          label="Why do you want to bring your community to FitFo?"
          required
          hint="What problem are you solving for your followers?"
        >
          <textarea
            className={textareaClass}
            value={whyFitfo}
            onChange={(e) => setWhyFitfo(e.target.value)}
            placeholder="My audience keeps asking for..."
          />
        </Field>
        <Field
          label="What would you launch first on FitFo?"
          required
          hint="Starter program, coaching offer, community challenge — be specific."
        >
          <textarea
            className={textareaClass}
            value={communityPlan}
            onChange={(e) => setCommunityPlan(e.target.value)}
            placeholder="I'd start with a 4-week beginner program that..."
          />
        </Field>
        <Field label="Anything else we should know?">
          <textarea
            className={textareaClass}
            value={anythingElse}
            onChange={(e) => setAnythingElse(e.target.value)}
            placeholder="Timeline, existing products, team size, past launches..."
          />
        </Field>
      </Section>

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
    </div>
  );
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
