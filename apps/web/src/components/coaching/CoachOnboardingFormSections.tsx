"use client";

import { type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Check, Smartphone } from "lucide-react";

import { PlatformLogo } from "@/components/coaching/PlatformLogos";

import {
  AUDIENCE_SIZES,
  EXPERIENCE,
  GOALS,
  LEVELS,
  PLATFORMS,
  PLATFORM_HANDLE_FIELDS,
  SPECIALTIES,
  type CoachOnboardingFormState,
  type PlatformValue,
} from "./coachOnboardingShared";

const inputCls =
  "w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70";

type Props = {
  loading: boolean;
  form: CoachOnboardingFormState;
  setForm: Dispatch<SetStateAction<CoachOnboardingFormState>>;
};

export function CoachOnboardingFormSections({ loading, form, setForm }: Props) {
  const togglePlatform = (value: PlatformValue) => {
    setForm((prev) => {
      if (prev.selectedPlatforms.includes(value)) {
        const platformHandles = { ...prev.platformHandles };
        delete platformHandles[value];
        return {
          ...prev,
          selectedPlatforms: prev.selectedPlatforms.filter((platform) => platform !== value),
          platformHandles,
        };
      }
      return { ...prev, selectedPlatforms: [...prev.selectedPlatforms, value] };
    });
  };

  const toggleSpecialty = (specialty: string) => {
    setForm((prev) => ({
      ...prev,
      specialties: prev.specialties.includes(specialty)
        ? prev.specialties.filter((item) => item !== specialty)
        : prev.specialties.length >= 4
          ? prev.specialties
          : [...prev.specialties, specialty],
    }));
  };

  if (loading) {
    return (
      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <p className="text-sm text-text-muted">Loading onboarding details…</p>
      </section>
    );
  }

  return (
    <>
      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <h2 className="text-sm font-semibold text-text-primary">Audience</h2>
        <p className="mt-1 text-sm text-text-muted">Where your community lives.</p>

        <div className="mt-5 space-y-5">
          <Field label="Platforms" hint="Pick all that apply.">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {PLATFORMS.map((platform) => {
                const active = form.selectedPlatforms.includes(platform.value);
                return (
                  <button
                    key={platform.value}
                    type="button"
                    onClick={() => togglePlatform(platform.value)}
                    className={`relative flex flex-col items-center gap-2 rounded-2xl border px-3 py-4 text-[13px] font-semibold transition ${
                      active
                        ? "border-primary/55 bg-primary/10 text-text-primary"
                        : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
                    }`}
                  >
                    {active ? (
                      <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-black">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    ) : null}
                    {platform.logo === "other" ? (
                      <Smartphone
                        size={20}
                        className={active ? "text-primary" : "text-text-muted"}
                      />
                    ) : (
                      <PlatformLogo platform={platform.logo} className="h-5 w-5 shrink-0" />
                    )}
                    {platform.label}
                  </button>
                );
              })}
            </div>
          </Field>

          {form.selectedPlatforms.length > 0 ? (
            <Field label="Social handles" hint="Optional — add the ones you want to share.">
              <div className="flex flex-col gap-4">
                {PLATFORMS.filter((platform) =>
                  form.selectedPlatforms.includes(platform.value),
                ).map((platform) => {
                  const field = PLATFORM_HANDLE_FIELDS[platform.value];
                  const value = form.platformHandles[platform.value] || "";

                  if (field.prefix) {
                    return (
                      <label key={platform.value} className="block">
                        <span className="mb-2 block text-[13px] font-semibold text-text-primary">
                          {field.label}
                        </span>
                        <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                          <span className="px-3 py-3 text-text-muted">{field.prefix}</span>
                          <input
                            value={value}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                platformHandles: {
                                  ...prev.platformHandles,
                                  [platform.value]: e.target.value.replace(/^@/, ""),
                                },
                              }))
                            }
                            placeholder={field.placeholder}
                            className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none placeholder:text-text-muted/70"
                          />
                        </div>
                      </label>
                    );
                  }

                  return (
                    <label key={platform.value} className="block">
                      <span className="mb-2 block text-[13px] font-semibold text-text-primary">
                        {field.label}
                      </span>
                      <input
                        value={value}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            platformHandles: {
                              ...prev.platformHandles,
                              [platform.value]: e.target.value,
                            },
                          }))
                        }
                        placeholder={field.placeholder}
                        className={inputCls}
                      />
                    </label>
                  );
                })}
              </div>
            </Field>
          ) : null}

          <Field label="Following size">
            <ChipRow
              options={AUDIENCE_SIZES.map((size) => ({ value: size, label: size }))}
              value={form.audienceSize}
              onPick={(value) =>
                setForm((prev) => ({
                  ...prev,
                  audienceSize: prev.audienceSize === value ? "" : value,
                }))
              }
            />
          </Field>

          <Field label="Followers ask for" hint="Optional.">
            <textarea
              value={form.audienceAsks}
              onChange={(e) => setForm((prev) => ({ ...prev, audienceAsks: e.target.value }))}
              rows={3}
              placeholder="“What's your push day?”, “Can you make me a plan?”…"
              className={`${inputCls} resize-y`}
            />
          </Field>
        </div>
      </section>

      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <h2 className="text-sm font-semibold text-text-primary">Niche</h2>
        <p className="mt-1 text-sm text-text-muted">What you coach and who you help.</p>

        <div className="mt-5 space-y-5">
          <Field label="Specialties" hint="Pick up to 4.">
            <div className="flex flex-wrap gap-2">
              {SPECIALTIES.map((specialty) => {
                const active = form.specialties.includes(specialty);
                return (
                  <button
                    key={specialty}
                    type="button"
                    onClick={() => toggleSpecialty(specialty)}
                    className={`rounded-full border px-3.5 py-2 text-[13px] font-medium transition ${
                      active
                        ? "border-primary/55 bg-primary/10 text-primary-bright"
                        : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
                    }`}
                  >
                    {active ? "✓ " : ""}
                    {specialty}
                  </button>
                );
              })}
            </div>
          </Field>

          <Field label="Experience">
            <ChipRow
              options={EXPERIENCE.map((item) => ({ value: item.value, label: item.label }))}
              value={form.experience}
              onPick={(value) =>
                setForm((prev) => ({
                  ...prev,
                  experience: prev.experience === value ? "" : value,
                }))
              }
            />
          </Field>

          <Field label="Who you help" hint="Optional.">
            <input
              value={form.whoYouHelp}
              onChange={(e) => setForm((prev) => ({ ...prev, whoYouHelp: e.target.value }))}
              placeholder="Busy beginners who want to build muscle at home."
              className={inputCls}
            />
          </Field>

          <Field label="Coaching style" hint="Optional.">
            <input
              value={form.coachingStyle}
              onChange={(e) => setForm((prev) => ({ ...prev, coachingStyle: e.target.value }))}
              placeholder="High-energy, no-BS, form-first…"
              className={inputCls}
            />
          </Field>
        </div>
      </section>

      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <h2 className="text-sm font-semibold text-text-primary">First program</h2>
        <p className="mt-1 text-sm text-text-muted">The offer you launched from onboarding.</p>

        <div className="mt-5 space-y-5">
          <Field label="Main goal">
            <ChipRow
              options={GOALS.map((goal) => ({ value: goal.value, label: goal.label }))}
              value={form.goal}
              onPick={(value) => setForm((prev) => ({ ...prev, goal: value }))}
            />
          </Field>

          <Field label="Who it's for">
            <ChipRow
              options={LEVELS.map((level) => ({ value: level.value, label: level.label }))}
              value={form.level}
              onPick={(value) => setForm((prev) => ({ ...prev, level: value }))}
            />
          </Field>

          <div className="flex flex-wrap gap-4">
            <Stepper
              label="Length (weeks)"
              value={form.lengthWeeks}
              min={1}
              max={24}
              onChange={(lengthWeeks) => setForm((prev) => ({ ...prev, lengthWeeks }))}
            />
            <Stepper
              label="Days / week"
              value={form.daysPerWeek}
              min={1}
              max={6}
              onChange={(daysPerWeek) => setForm((prev) => ({ ...prev, daysPerWeek }))}
            />
          </div>

          <Field label="Price">
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, isPaid: true }))}
                  className={`rounded-2xl border px-4 py-3.5 text-left transition ${
                    form.isPaid
                      ? "border-primary/55 bg-primary/10"
                      : "border-border-soft bg-surface-muted hover:border-primary/30"
                  }`}
                >
                  <p className="text-[15px] font-semibold text-text-primary">Paid</p>
                  <p className="text-[12.5px] text-text-muted">Charge for the program</p>
                </button>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, isPaid: false }))}
                  className={`rounded-2xl border px-4 py-3.5 text-left transition ${
                    !form.isPaid
                      ? "border-primary/55 bg-primary/10"
                      : "border-border-soft bg-surface-muted hover:border-primary/30"
                  }`}
                >
                  <p className="text-[15px] font-semibold text-text-primary">Free</p>
                  <p className="text-[12.5px] text-text-muted">Grow first, charge later</p>
                </button>
              </div>
              {form.isPaid ? (
                <div className="flex items-center overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                  <span className="px-3.5 py-3 text-text-muted">$</span>
                  <input
                    inputMode="decimal"
                    value={form.priceDollars}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        priceDollars: e.target.value.replace(/[^0-9.]/g, ""),
                      }))
                    }
                    placeholder="29"
                    className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none"
                  />
                  <span className="px-4 py-3 text-[13px] text-text-muted">/ month</span>
                </div>
              ) : null}
            </div>
          </Field>
        </div>
      </section>
    </>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-text-secondary">{label}</span>
        {hint ? <span className="text-[12px] text-text-muted">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function ChipRow({
  options,
  value,
  onPick,
}: {
  options: { value: string; label: string }[];
  value: string;
  onPick: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onPick(option.value)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2.5 text-[13.5px] font-medium transition ${
              active
                ? "border-primary/55 bg-primary/10 text-primary-bright"
                : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
            }`}
          >
            {active ? <Check size={14} strokeWidth={2.5} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  return (
    <div>
      <div className="mb-2 text-xs font-medium text-text-secondary">{label}</div>
      <div className="flex w-36 items-center overflow-hidden rounded-xl border border-border-soft bg-surface-muted">
        <button
          type="button"
          onClick={() => onChange(clamp(value - 1))}
          className="h-12 w-11 text-xl text-text-muted transition hover:text-text-primary"
        >
          −
        </button>
        <span className="flex-1 text-center text-base font-semibold tabular-nums text-text-primary">
          {value}
        </span>
        <button
          type="button"
          onClick={() => onChange(clamp(value + 1))}
          className="h-12 w-11 text-xl text-text-muted transition hover:text-text-primary"
        >
          +
        </button>
      </div>
    </div>
  );
}
