"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const HOURS_OPTIONS = ["1–3 hours", "4–7 hours", "8–12 hours", "13+ hours"] as const;

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[15px] text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--primary)]";

const textareaClass = `${inputClass} min-h-[120px] resize-y leading-relaxed`;

export function CommunityModeratorForm() {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [timezone, setTimezone] = useState("");
  const [fitfoUsername, setFitfoUsername] = useState("");
  const [instagram, setInstagram] = useState("");
  const [tiktok, setTiktok] = useState("");
  const [linkedin, setLinkedin] = useState("");
  const [discord, setDiscord] = useState("");
  const [portfolioUrl, setPortfolioUrl] = useState("");
  const [whyModerate, setWhyModerate] = useState("");
  const [fitnessBackground, setFitnessBackground] = useState("");
  const [moderationExperience, setModerationExperience] = useState("");
  const [communitiesInvolved, setCommunitiesInvolved] = useState("");
  const [hoursPerWeek, setHoursPerWeek] = useState("");
  const [preferredHours, setPreferredHours] = useState("");
  const [referenceName, setReferenceName] = useState("");
  const [referenceContact, setReferenceContact] = useState("");
  const [referenceRelationship, setReferenceRelationship] = useState("");
  const [scenarioSpam, setScenarioSpam] = useState("");
  const [scenarioConflict, setScenarioConflict] = useState("");
  const [scenarioHarassment, setScenarioHarassment] = useState("");
  const [anythingElse, setAnythingElse] = useState("");
  const [readRules, setReadRules] = useState(false);
  const [agreeGuidelines, setAgreeGuidelines] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const valid = useMemo(
    () =>
      fullName.trim().length > 0 &&
      /\S+@\S+\.\S+/.test(email.trim()) &&
      phone.trim().length >= 5 &&
      whyModerate.trim().length >= 20 &&
      fitnessBackground.trim().length >= 10 &&
      moderationExperience.trim().length >= 5 &&
      hoursPerWeek.length > 0 &&
      scenarioSpam.trim().length >= 20 &&
      scenarioConflict.trim().length >= 20 &&
      scenarioHarassment.trim().length >= 20 &&
      readRules &&
      agreeGuidelines,
    [
      agreeGuidelines,
      email,
      fitnessBackground,
      fullName,
      hoursPerWeek,
      moderationExperience,
      phone,
      readRules,
      scenarioConflict,
      scenarioHarassment,
      scenarioSpam,
      whyModerate,
    ],
  );

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/feedback/community-moderator-application`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          city: city.trim() || undefined,
          country: country.trim() || undefined,
          timezone: timezone.trim() || undefined,
          fitfo_username: fitfoUsername.trim() || undefined,
          instagram: instagram.trim() || undefined,
          tiktok: tiktok.trim() || undefined,
          linkedin: linkedin.trim() || undefined,
          discord: discord.trim() || undefined,
          portfolio_url: portfolioUrl.trim() || undefined,
          why_moderate: whyModerate.trim(),
          fitness_background: fitnessBackground.trim(),
          moderation_experience: moderationExperience.trim(),
          communities_involved: communitiesInvolved.trim() || undefined,
          hours_per_week: hoursPerWeek,
          preferred_hours: preferredHours.trim() || undefined,
          reference_name: referenceName.trim() || undefined,
          reference_contact: referenceContact.trim() || undefined,
          reference_relationship: referenceRelationship.trim() || undefined,
          scenario_spam: scenarioSpam.trim(),
          scenario_conflict: scenarioConflict.trim(),
          scenario_harassment: scenarioHarassment.trim(),
          anything_else: anythingElse.trim() || undefined,
          read_community_rules: readRules,
          agree_guidelines: agreeGuidelines,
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
          Thanks for applying to help moderate FitFo communities. We read every
          submission carefully — if you&apos;re a good fit, someone from the FitFo
          team will reach out by email.
        </p>
        <p className="mt-4 text-sm text-[var(--text-muted)]">— FitFo</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="rounded-2xl border border-[var(--border-soft)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--text-secondary)]">
        We&apos;re building a trusted moderation team for creator communities on
        FitFo. Tell us about yourself — the more detail you share, the easier it
        is for us to vet applicants and match you with the right community.
      </div>

      <Section
        title="Contact"
        required
        description="How we reach you if you're selected."
      >
        <Field label="Full name" required>
          <input
            className={inputClass}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Your legal or preferred name"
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
          <Field label="Phone" required>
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
        <div className="grid gap-5 sm:grid-cols-3">
          <Field label="City">
            <input
              className={inputClass}
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Austin"
            />
          </Field>
          <Field label="Country">
            <input
              className={inputClass}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              placeholder="United States"
            />
          </Field>
          <Field label="Timezone">
            <input
              className={inputClass}
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="US Eastern"
            />
          </Field>
        </div>
      </Section>

      <Section
        title="Profiles & links"
        description="Help us verify who you are. All optional but strongly recommended."
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="FitFo username">
            <input
              className={inputClass}
              value={fitfoUsername}
              onChange={(e) => setFitfoUsername(e.target.value)}
              placeholder="@yourhandle"
            />
          </Field>
          <Field label="Discord username">
            <input
              className={inputClass}
              value={discord}
              onChange={(e) => setDiscord(e.target.value)}
              placeholder="name#1234 or @name"
            />
          </Field>
          <Field label="Instagram">
            <input
              className={inputClass}
              value={instagram}
              onChange={(e) => setInstagram(e.target.value)}
              placeholder="@handle or profile URL"
            />
          </Field>
          <Field label="TikTok">
            <input
              className={inputClass}
              value={tiktok}
              onChange={(e) => setTiktok(e.target.value)}
              placeholder="@handle or profile URL"
            />
          </Field>
          <Field label="LinkedIn">
            <input
              className={inputClass}
              value={linkedin}
              onChange={(e) => setLinkedin(e.target.value)}
              placeholder="Profile URL"
            />
          </Field>
          <Field label="Portfolio / website">
            <input
              className={inputClass}
              value={portfolioUrl}
              onChange={(e) => setPortfolioUrl(e.target.value)}
              placeholder="https://..."
            />
          </Field>
        </div>
      </Section>

      <Section
        title="Background"
        required
        description="Why you want this role and what experience you bring."
      >
        <Field
          label="Why do you want to moderate FitFo communities?"
          required
          hint="Be specific — what motivates you, and what kind of communities interest you?"
        >
          <textarea
            className={textareaClass}
            value={whyModerate}
            onChange={(e) => setWhyModerate(e.target.value)}
            placeholder="I want to help because..."
          />
        </Field>
        <Field
          label="Fitness background"
          required
          hint="Training history, coaching, certifications, or how you use FitFo."
        >
          <textarea
            className={textareaClass}
            value={fitnessBackground}
            onChange={(e) => setFitnessBackground(e.target.value)}
            placeholder="I've been lifting for 5 years..."
          />
        </Field>
        <Field
          label="Moderation experience"
          required
          hint="Discord, Reddit, forums, coaching groups — or write 'None yet' if you're new."
        >
          <textarea
            className={textareaClass}
            value={moderationExperience}
            onChange={(e) => setModerationExperience(e.target.value)}
            placeholder="I moderated a 2k-member Discord for..."
          />
        </Field>
        <Field
          label="Communities you've been part of"
          hint="Creator Discords, coaching cohorts, fitness subreddits, etc."
        >
          <textarea
            className={textareaClass}
            value={communitiesInvolved}
            onChange={(e) => setCommunitiesInvolved(e.target.value)}
            placeholder="Jacob & Nuno community, r/fitness, ..."
          />
        </Field>
      </Section>

      <Section title="Availability" required description="When you can show up for the community.">
        <Field label="Hours per week you can moderate" required>
          <div className="flex flex-wrap gap-2">
            {HOURS_OPTIONS.map((option) => (
              <Chip
                key={option}
                label={option}
                selected={hoursPerWeek === option}
                onToggle={() => setHoursPerWeek(hoursPerWeek === option ? "" : option)}
              />
            ))}
          </div>
        </Field>
        <Field label="Typical hours online" hint="e.g. weekday evenings US Eastern, weekend mornings">
          <input
            className={inputClass}
            value={preferredHours}
            onChange={(e) => setPreferredHours(e.target.value)}
            placeholder="Mon–Fri 6–10pm ET"
          />
        </Field>
      </Section>

      <Section
        title="Reference"
        description="Someone who can vouch for your character. Optional but helps us trust new moderators."
      >
        <div className="grid gap-5 sm:grid-cols-3">
          <Field label="Reference name">
            <input
              className={inputClass}
              value={referenceName}
              onChange={(e) => setReferenceName(e.target.value)}
              placeholder="Full name"
            />
          </Field>
          <Field label="Reference contact">
            <input
              className={inputClass}
              value={referenceContact}
              onChange={(e) => setReferenceContact(e.target.value)}
              placeholder="Email or phone"
            />
          </Field>
          <Field label="How they know you">
            <input
              className={inputClass}
              value={referenceRelationship}
              onChange={(e) => setReferenceRelationship(e.target.value)}
              placeholder="Coach, friend, coworker"
            />
          </Field>
        </div>
      </Section>

      <Section
        title="Scenario questions"
        required
        description="How you'd handle real situations. There are no trick answers — we want to see your judgment."
      >
        <Field label="Someone keeps posting spam links in the community chat" required>
          <textarea
            className={textareaClass}
            value={scenarioSpam}
            onChange={(e) => setScenarioSpam(e.target.value)}
            placeholder="First I would..."
          />
        </Field>
        <Field label="Two members argue about programming — it gets personal" required>
          <textarea
            className={textareaClass}
            value={scenarioConflict}
            onChange={(e) => setScenarioConflict(e.target.value)}
            placeholder="I would de-escalate by..."
          />
        </Field>
        <Field label="You see harassment or slurs directed at another member" required>
          <textarea
            className={textareaClass}
            value={scenarioHarassment}
            onChange={(e) => setScenarioHarassment(e.target.value)}
            placeholder="My immediate steps would be..."
          />
        </Field>
      </Section>

      <Section title="Anything else">
        <Field label="Additional context">
          <textarea
            className={textareaClass}
            value={anythingElse}
            onChange={(e) => setAnythingElse(e.target.value)}
            placeholder="Anything we should know about you, your schedule, or past moderation work."
          />
        </Field>
      </Section>

      <Section title="Agreement" required>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[14px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={readRules}
            onChange={(e) => setReadRules(e.target.checked)}
            className="mt-1 accent-[var(--primary)]"
          />
          <span>
            I have read the{" "}
            <Link
              href="/community-rules"
              className="text-[var(--primary-bright)] underline underline-offset-2"
              target="_blank"
            >
              FitFo Community Rules
            </Link>
            .
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[14px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={agreeGuidelines}
            onChange={(e) => setAgreeGuidelines(e.target.checked)}
            className="mt-1 accent-[var(--primary)]"
          />
          <span>
            I agree to moderate fairly, protect member safety, escalate serious
            issues to FitFo staff, and not share private community information
            outside the platform.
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
        className="w-full rounded-2xl bg-[var(--primary)] px-6 py-4 text-[15px] font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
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
