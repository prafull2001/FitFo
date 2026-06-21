"use client";

import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { ArrowLeft, ArrowRight, Camera, Globe, Rocket } from "lucide-react";

import { PlatformLogo } from "./PlatformLogos";

import {
  fetchCoachOnboarding,
  saveCoachOnboarding,
  updateCoachProfile,
  uploadCoachAvatar,
  type CoachProfile,
} from "@/lib/coachingApi";

import {
  AUDIENCE_SIZES,
  BEST_FOR,
  CHECK_IN_CADENCE,
  CHECK_IN_DAYS,
  CLIENT_RED_FLAGS,
  COACH_CAPACITY,
  COACHING_LEVELS,
  CTA_OPTIONS,
  DEFAULT_FIT_CHECK_QUESTIONS,
  INCLUDES_OPTIONS,
  NOT_BEST_FOR,
  NUTRITION_LEVELS,
  OFFER_DURATIONS,
  ONBOARDING_STEP_COUNT,
  PRIMARY_OFFER_TYPES,
  PRIMARY_RESULTS,
  PRICING_MODELS,
  RESPONSE_TIMES,
  STEP_META,
  TRAINING_SPECIALTIES,
  buildOnboardingSavePayload,
  defaultWizardState,
  formatPrice,
  hydrateWizardState,
  labelForValue,
  pricingSuffix,
  syncCoachProfilePayload,
  type CoachOnboardingWizardState,
} from "./coachOnboardingShared";
import {
  ChipRow,
  EditableList,
  Field,
  MultiChip,
  StepShell,
  TextList,
  ToggleField,
  inputCls,
} from "./coachOnboardingUi";
import { CoachOnboardingPreview } from "./CoachOnboardingPreview";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

/** Text input with a leading platform/brand logo. */
function SocialInput({
  icon,
  value,
  onChange,
  placeholder,
}: {
  icon: ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 flex h-[18px] w-[18px] -translate-y-1/2 items-center justify-center text-text-secondary">
        {icon}
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${inputCls} pl-11`}
      />
    </div>
  );
}

function toggleMulti(
  value: string,
  selected: string[],
  setter: (v: string[]) => void,
  max?: number,
) {
  setter(
    selected.includes(value)
      ? selected.filter((x) => x !== value)
      : max && selected.length >= max
        ? selected
        : [...selected, value],
  );
}

function validateStep(step: number, state: CoachOnboardingWizardState): string | null {
  const pub = state.publicProfile;
  const priv = state.privateProfile;
  const offer = state.offer;

  switch (step) {
    case 0:
      if (!pub.display_name.trim()) return "Display name is required.";
      if (!pub.handle.trim()) return "Handle is required.";
      if (!priv.contact_email?.trim()) return "Contact email is required.";
      return null;
    case 3:
      if (!pub.one_line_promise?.trim()) return "Add your one-line promise.";
      if (!pub.ideal_client?.trim()) return "Describe your ideal client.";
      if (!pub.training_specialties?.length) return "Pick at least one specialty.";
      return null;
    case 4:
      if (!pub.best_for?.length) return "Select at least one best-fit option.";
      return null;
    case 5:
      if (!offer.offer_name?.trim()) return "Name your offer.";
      if (!offer.primary_offer_type) return "Choose an offer type.";
      if (!offer.coaching_level) return "Choose a coaching level.";
      return null;
    case 6:
      if (!offer.includes?.length) return "Select at least one included item.";
      return null;
    case 9: {
      if (!offer.pricing_model) return "Choose a pricing model.";
      if (!offer.cta_text) return "Choose a CTA.";
      const paid =
        offer.pricing_model !== "free" && offer.pricing_model !== "application";
      if (paid && (!offer.price_cents || offer.price_cents <= 0)) {
        return "Set a price for paid offers.";
      }
      return null;
    }
    default:
      return null;
  }
}

export function CoachOnboarding({
  coach,
  onComplete,
}: {
  coach: Partial<CoachProfile> & { id: string };
  onComplete: () => void;
}) {
  const [state, setState] = useState<CoachOnboardingWizardState>(() => defaultWizardState(coach));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchCoachOnboarding()
      .then((res) => {
        if (!cancelled) {
          setState(hydrateWizardState(res.onboarding, coach));
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [coach]);

  const step = state.step;
  const meta = STEP_META[step] ?? STEP_META[0];

  const setPublic = useCallback(
    (patch: Partial<CoachOnboardingWizardState["publicProfile"]>) => {
      setState((s) => ({ ...s, publicProfile: { ...s.publicProfile, ...patch } }));
    },
    [],
  );

  const setPrivate = useCallback(
    (patch: Partial<CoachOnboardingWizardState["privateProfile"]>) => {
      setState((s) => ({ ...s, privateProfile: { ...s.privateProfile, ...patch } }));
    },
    [],
  );

  const setOffer = useCallback((patch: Partial<CoachOnboardingWizardState["offer"]>) => {
    setState((s) => ({ ...s, offer: { ...s.offer, ...patch } }));
  }, []);

  const setFitCheck = useCallback(
    (patch: Partial<CoachOnboardingWizardState["fitCheck"]>) => {
      setState((s) => ({ ...s, fitCheck: { ...s.fitCheck, ...patch } }));
    },
    [],
  );

  const persist = useCallback(
    async (nextStep: number, complete = false, publishStatus?: "draft" | "published") => {
      const nextState: CoachOnboardingWizardState = {
        ...state,
        step: nextStep,
        offer: publishStatus
          ? { ...state.offer, publish_status: publishStatus }
          : state.offer,
      };
      await updateCoachProfile(syncCoachProfilePayload(nextState));
      await saveCoachOnboarding(
        buildOnboardingSavePayload(nextState, { complete }),
      );
      setState(nextState);
    },
    [state],
  );

  const onPickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setAvatarBusy(true);
    setError(null);
    try {
      const updated = await uploadCoachAvatar(file);
      setPublic({ profile_photo_url: updated.photo_url ?? null });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload photo.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const goNext = async () => {
    setError(null);
    const msg = validateStep(step, state);
    if (msg) {
      setError(msg);
      return;
    }
    setSaving(true);
    try {
      await persist(Math.min(step + 1, ONBOARDING_STEP_COUNT - 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save progress.");
    } finally {
      setSaving(false);
    }
  };

  const goBack = () => {
    setError(null);
    setState((s) => ({ ...s, step: Math.max(0, s.step - 1) }));
  };

  const finish = async (publishStatus: "draft" | "published") => {
    setError(null);
    const msg = validateStep(9, state);
    if (msg) {
      setError(msg);
      return;
    }
    setSaving(true);
    try {
      await persist(9, true, publishStatus);
      onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not finish setup.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center px-5 text-text-muted">
        Loading your progress…
      </div>
    );
  }

  const pub = state.publicProfile;
  const priv = state.privateProfile;
  const offer = state.offer;
  const fitCheck = state.fitCheck;
  const isFinal = step === ONBOARDING_STEP_COUNT - 1;
  const isPaid =
    offer.pricing_model !== "free" && offer.pricing_model !== "application";

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-8 px-5 py-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)] lg:items-start lg:gap-12">
      <div className="min-w-0">
      <div className="mb-8">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
            Step {step + 1} of {ONBOARDING_STEP_COUNT}
          </span>
          <span className="text-[12px] text-text-muted">Saved as you go</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{ width: `${((step + 1) / ONBOARDING_STEP_COUNT) * 100}%` }}
          />
        </div>
      </div>

      {error ? (
        <div className="mb-5 rounded-[14px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {step === 0 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <div className="flex items-center gap-4">
            <div className="relative">
              <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-xl font-bold text-primary-soft-text">
                {pub.profile_photo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={pub.profile_photo_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  initials(pub.display_name || "Coach")
                )}
              </div>
              <label className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-primary text-black shadow-lg">
                {avatarBusy ? "…" : <Camera size={15} />}
                <input type="file" accept="image/*" onChange={onPickAvatar} className="hidden" />
              </label>
            </div>
            <p className="text-sm text-text-muted">Profile photo (optional, public)</p>
          </div>
          <Field label="Display name" required>
            <input
              autoFocus
              value={pub.display_name}
              onChange={(e) => setPublic({ display_name: e.target.value })}
              className={inputCls}
              placeholder="Alex Kim"
            />
          </Field>
          <Field label="Handle" required>
            <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
              <span className="px-3 py-3 text-text-muted">@</span>
              <input
                value={pub.handle}
                onChange={(e) => setPublic({ handle: e.target.value.replace(/^@/, "") })}
                className="min-w-0 flex-1 bg-transparent py-3 pr-4 outline-none"
                placeholder="alex-coaching"
              />
            </div>
          </Field>
          <Field label="Brand name" hint="Optional, public">
            <input
              value={pub.brand_name || ""}
              onChange={(e) => setPublic({ brand_name: e.target.value })}
              className={inputCls}
              placeholder="AK Coaching"
            />
          </Field>
          <Field label="Contact email" required hint="Private — not shown on your public page">
            <input
              type="email"
              value={priv.contact_email || ""}
              onChange={(e) => setPrivate({ contact_email: e.target.value })}
              className={inputCls}
              placeholder="you@example.com"
            />
          </Field>
          <Field label="Legal name" hint="Optional, private">
            <input
              value={priv.legal_name || ""}
              onChange={(e) => setPrivate({ legal_name: e.target.value })}
              className={inputCls}
              placeholder="Full legal name"
            />
          </Field>
        </StepShell>
      ) : null}

      {step === 1 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <Field label="Instagram" hint="Optional, public">
            <SocialInput
              icon={<PlatformLogo platform="instagram" className="h-[18px] w-[18px]" />}
              value={pub.social_links?.instagram_url || ""}
              onChange={(v) => setPublic({ social_links: { ...pub.social_links, instagram_url: v } })}
              placeholder="https://instagram.com/you"
            />
          </Field>
          <Field label="TikTok" hint="Optional, public">
            <SocialInput
              icon={<PlatformLogo platform="tiktok" className="h-[18px] w-[18px]" />}
              value={pub.social_links?.tiktok_url || ""}
              onChange={(v) => setPublic({ social_links: { ...pub.social_links, tiktok_url: v } })}
              placeholder="https://tiktok.com/@you"
            />
          </Field>
          <Field label="YouTube" hint="Optional, public">
            <SocialInput
              icon={<PlatformLogo platform="youtube" className="h-[18px] w-[18px]" />}
              value={pub.social_links?.youtube_url || ""}
              onChange={(v) => setPublic({ social_links: { ...pub.social_links, youtube_url: v } })}
              placeholder="https://youtube.com/@you"
            />
          </Field>
          <Field label="Website" hint="Optional, public">
            <SocialInput
              icon={<Globe size={18} strokeWidth={1.8} />}
              value={pub.social_links?.website_url || ""}
              onChange={(v) => setPublic({ social_links: { ...pub.social_links, website_url: v } })}
              placeholder="https://yoursite.com"
            />
          </Field>
          <Field label="Total following size" hint="Optional, internal only — across all platforms">
            <ChipRow
              options={AUDIENCE_SIZES.map((s) => ({ value: s, label: s }))}
              value={priv.rough_following_size || ""}
              onPick={(v) =>
                setPrivate({
                  rough_following_size: priv.rough_following_size === v ? "" : v,
                })
              }
            />
          </Field>
        </StepShell>
      ) : null}

      {step === 2 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Years training" hint="Public">
              <input
                inputMode="numeric"
                value={pub.years_training ?? ""}
                onChange={(e) =>
                  setPublic({
                    years_training: e.target.value ? parseInt(e.target.value, 10) : null,
                  })
                }
                className={inputCls}
              />
            </Field>
            <Field label="Years coaching" hint="Public">
              <input
                inputMode="numeric"
                value={pub.years_coaching ?? ""}
                onChange={(e) =>
                  setPublic({
                    years_coaching: e.target.value ? parseInt(e.target.value, 10) : null,
                  })
                }
                className={inputCls}
              />
            </Field>
            <Field label="Clients helped" hint="Public">
              <input
                inputMode="numeric"
                value={pub.clients_helped ?? ""}
                onChange={(e) =>
                  setPublic({
                    clients_helped: e.target.value ? parseInt(e.target.value, 10) : null,
                  })
                }
                className={inputCls}
              />
            </Field>
          </div>
          <Field label="Proof line" hint="Optional, public">
            <input
              value={pub.proof_line || ""}
              onChange={(e) => setPublic({ proof_line: e.target.value })}
              placeholder="5+ years training, hypertrophy-focused, helped 100+ lifters build muscle."
              className={inputCls}
            />
          </Field>
          <Field label="Certifications" hint="Optional, public">
            <TextList
              items={pub.certifications || []}
              onChange={(certifications) => setPublic({ certifications })}
              placeholder="CSCS, NASM…"
            />
          </Field>
          <Field label="Testimonials" hint="Optional, public">
            <TextList
              items={pub.testimonials || []}
              onChange={(testimonials) => setPublic({ testimonials })}
              placeholder="Client quote or result…"
            />
          </Field>
        </StepShell>
      ) : null}

      {step === 3 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <Field label="Primary result" required>
            <ChipRow
              options={PRIMARY_RESULTS}
              value={pub.primary_result || "build_muscle"}
              onPick={(v) => setPublic({ primary_result: v })}
            />
          </Field>
          <Field label="One-line promise" required>
            <input
              value={pub.one_line_promise || ""}
              onChange={(e) => setPublic({ one_line_promise: e.target.value })}
              placeholder="I help intermediate lifters build muscle with structured hypertrophy training."
              className={inputCls}
            />
          </Field>
          <Field label="Ideal client" required>
            <input
              value={pub.ideal_client || ""}
              onChange={(e) => setPublic({ ideal_client: e.target.value })}
              placeholder="Intermediate lifters with gym access who can train 4–5 days per week."
              className={inputCls}
            />
          </Field>
          <Field label="Training specialties" required hint="Max 4, public">
            <MultiChip
              options={TRAINING_SPECIALTIES}
              selected={pub.training_specialties || []}
              max={4}
              onToggle={(v) =>
                toggleMulti(v, pub.training_specialties || [], (training_specialties) =>
                  setPublic({ training_specialties }),
                4)
              }
            />
          </Field>
        </StepShell>
      ) : null}

      {step === 4 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <Field label="Best for" required hint="Public">
            <MultiChip
              options={BEST_FOR}
              selected={pub.best_for || []}
              onToggle={(v) =>
                toggleMulti(v, pub.best_for || [], (best_for) => setPublic({ best_for }))
              }
            />
          </Field>
          <Field label="Not best for" hint="Private by default">
            <MultiChip
              options={NOT_BEST_FOR}
              selected={priv.not_best_for || []}
              onToggle={(v) =>
                toggleMulti(v, priv.not_best_for || [], (not_best_for) =>
                  setPrivate({ not_best_for }),
                )
              }
            />
          </Field>
          <ToggleField
            label="Show “not best for” on public page"
            checked={pub.show_not_best_for_publicly ?? false}
            onChange={(show_not_best_for_publicly) => setPublic({ show_not_best_for_publicly })}
          />
          <Field label="Client requirements" hint="Optional, public">
            <input
              value={pub.client_requirements || ""}
              onChange={(e) => setPublic({ client_requirements: e.target.value })}
              placeholder="Must have gym access and be able to train at least 4 days per week."
              className={inputCls}
            />
          </Field>
        </StepShell>
      ) : null}

      {step === 5 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <Field label="Primary offer type" required>
            <ChipRow
              options={PRIMARY_OFFER_TYPES}
              value={offer.primary_offer_type || "program_checkins"}
              onPick={(v) => setOffer({ primary_offer_type: v })}
            />
          </Field>
          <Field label="Offer name" required>
            <input
              value={offer.offer_name || ""}
              onChange={(e) => setOffer({ offer_name: e.target.value })}
              placeholder="8-Week Muscle Builder"
              className={inputCls}
            />
          </Field>
          <Field label="Offer description" hint="Optional, public">
            <textarea
              value={offer.offer_description || ""}
              onChange={(e) => setOffer({ offer_description: e.target.value })}
              rows={3}
              placeholder="A structured training plan for building muscle with clear workouts, progression targets, and logging inside Fitfo."
              className={`${inputCls} resize-y`}
            />
          </Field>
          <Field label="Offer duration" hint="Optional, public">
            <ChipRow
              options={OFFER_DURATIONS.map((d) => ({ value: d, label: d }))}
              value={offer.offer_duration || ""}
              onPick={(v) => setOffer({ offer_duration: offer.offer_duration === v ? "" : v })}
            />
          </Field>
          <Field label="Coaching level" required>
            <ChipRow
              options={COACHING_LEVELS}
              value={offer.coaching_level || "weekly_checkins"}
              onPick={(v) => setOffer({ coaching_level: v })}
            />
          </Field>
        </StepShell>
      ) : null}

      {step === 6 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <Field label="What's included" required hint="Public">
            <MultiChip
              options={INCLUDES_OPTIONS}
              selected={offer.includes || []}
              onToggle={(v) =>
                toggleMulti(v, offer.includes || [], (includes) => setOffer({ includes }))
              }
            />
          </Field>
          <Field label="Communication expectation" hint="Optional, public">
            <input
              value={offer.communication_expectation_public || ""}
              onChange={(e) => setOffer({ communication_expectation_public: e.target.value })}
              placeholder="Weekly check-ins and program updates inside Fitfo."
              className={inputCls}
            />
          </Field>
          <Field label="Communication rules" hint="Optional, private">
            <textarea
              value={priv.communication_rules_private || ""}
              onChange={(e) => setPrivate({ communication_rules_private: e.target.value })}
              rows={2}
              placeholder="I reply to check-ins every Sunday…"
              className={`${inputCls} resize-y`}
            />
          </Field>
        </StepShell>
      ) : null}

      {step === 7 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <Field label="Coach capacity" hint="Private">
            <ChipRow
              options={COACH_CAPACITY.map((c) => ({ value: c, label: c }))}
              value={priv.coach_capacity || ""}
              onPick={(v) => setPrivate({ coach_capacity: priv.coach_capacity === v ? "" : v })}
            />
          </Field>
          <Field label="Response time" hint="Private">
            <ChipRow
              options={RESPONSE_TIMES.map((r) => ({ value: r, label: r }))}
              value={priv.response_time || ""}
              onPick={(v) => setPrivate({ response_time: priv.response_time === v ? "" : v })}
            />
          </Field>
          <Field label="Check-in cadence" hint="Private">
            <ChipRow
              options={CHECK_IN_CADENCE.map((c) => ({ value: c, label: c }))}
              value={priv.check_in_cadence || ""}
              onPick={(v) => setPrivate({ check_in_cadence: v })}
            />
          </Field>
          <Field label="Check-in day" hint="Private">
            <ChipRow
              options={CHECK_IN_DAYS.map((d) => ({ value: d, label: d }))}
              value={priv.check_in_day || ""}
              onPick={(v) => setPrivate({ check_in_day: priv.check_in_day === v ? "" : v })}
            />
          </Field>
          <ToggleField
            label="Accepts client questions"
            checked={priv.accepts_questions ?? true}
            onChange={(accepts_questions) => setPrivate({ accepts_questions })}
          />
          <ToggleField
            label="Allows form checks"
            checked={priv.allows_form_checks ?? false}
            onChange={(allows_form_checks) => setPrivate({ allows_form_checks })}
          />
          <Field label="Nutrition support" hint="Private">
            <ChipRow
              options={NUTRITION_LEVELS.map((n) => ({ value: n, label: n }))}
              value={priv.nutrition_support_level || "None"}
              onPick={(v) => setPrivate({ nutrition_support_level: v })}
            />
          </Field>
          <Field label="Client red flags" hint="Private">
            <MultiChip
              options={CLIENT_RED_FLAGS}
              selected={priv.client_red_flags || []}
              onToggle={(v) =>
                toggleMulti(v, priv.client_red_flags || [], (client_red_flags) =>
                  setPrivate({ client_red_flags }),
                )
              }
            />
          </Field>
          <Field label="Internal notes" hint="Private">
            <textarea
              value={priv.internal_notes || ""}
              onChange={(e) => setPrivate({ internal_notes: e.target.value })}
              rows={2}
              className={`${inputCls} resize-y`}
            />
          </Field>
        </StepShell>
      ) : null}

      {step === 8 ? (
        <StepShell title={meta.title} subtitle={meta.subtitle}>
          <ToggleField
            label="Enable Fit Check"
            checked={fitCheck.enable_fit_check ?? true}
            onChange={(enable_fit_check) => setFitCheck({ enable_fit_check })}
          />
          {fitCheck.enable_fit_check ? (
            <Field label="Client questions" hint="Private — used for intake">
              <EditableList
                items={
                  fitCheck.selected_questions?.length
                    ? fitCheck.selected_questions
                    : [...DEFAULT_FIT_CHECK_QUESTIONS]
                }
                onChange={(selected_questions) => setFitCheck({ selected_questions })}
                placeholder="Question…"
              />
            </Field>
          ) : null}
          <ToggleField
            label="Require photos"
            checked={fitCheck.require_photos ?? false}
            onChange={(require_photos) => setFitCheck({ require_photos })}
          />
          <ToggleField
            label="Require weight"
            checked={fitCheck.require_weight ?? false}
            onChange={(require_weight) => setFitCheck({ require_weight })}
          />
          <ToggleField
            label="Require training history"
            checked={fitCheck.require_training_history ?? false}
            onChange={(require_training_history) => setFitCheck({ require_training_history })}
          />
          <ToggleField
            label="Require dieting history"
            checked={fitCheck.require_dieting_history ?? false}
            onChange={(require_dieting_history) => setFitCheck({ require_dieting_history })}
          />
        </StepShell>
      ) : null}

      {step === 9 ? (
        <>
          <StepShell title={meta.title} subtitle={meta.subtitle}>
            <Field label="Pricing model" required>
              <ChipRow
                options={PRICING_MODELS}
                value={offer.pricing_model || "monthly"}
                onPick={(v) =>
                  setOffer({
                    pricing_model: v,
                    price_cents: v === "free" || v === "application" ? 0 : offer.price_cents,
                  })
                }
              />
            </Field>
            {isPaid ? (
              <Field label="Price" required>
                <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted">
                  <span className="px-3 py-3 text-text-muted">$</span>
                  <input
                    inputMode="decimal"
                    value={((offer.price_cents ?? 0) / 100).toString()}
                    onChange={(e) => {
                      const n = parseFloat(e.target.value.replace(/[^0-9.]/g, "") || "0");
                      setOffer({ price_cents: Math.round(n * 100) });
                    }}
                    className="min-w-0 flex-1 bg-transparent py-3 outline-none"
                  />
                  <span className="px-3 text-[13px] text-text-muted">
                    {pricingSuffix(offer.pricing_model)}
                  </span>
                </div>
              </Field>
            ) : null}
            <ToggleField
              label="Free trial"
              checked={offer.free_trial_enabled ?? false}
              onChange={(free_trial_enabled) => setOffer({ free_trial_enabled })}
            />
            <ToggleField
              label="Sample workout on offer page"
              checked={offer.sample_workout_enabled ?? true}
              onChange={(sample_workout_enabled) => setOffer({ sample_workout_enabled })}
            />
            <Field label="CTA text" required>
              <ChipRow
                options={CTA_OPTIONS}
                value={offer.cta_text || "take_fit_check"}
                onPick={(v) => setOffer({ cta_text: v })}
              />
            </Field>
          </StepShell>

          <div className="lg:hidden">
            <CoachOnboardingPreview state={state} />
          </div>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              disabled={saving}
              onClick={() => void finish("draft")}
              className="flex-1 rounded-[14px] border border-border-soft py-3.5 text-sm font-semibold text-text-primary hover:border-primary/40 disabled:opacity-50"
            >
              Save draft
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setShowPreview(true)}
              className="flex-1 rounded-[14px] border border-border-soft py-3.5 text-sm font-semibold text-text-primary hover:border-primary/40"
            >
              Preview public page
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void finish("published")}
              className="flex flex-1 items-center justify-center gap-2 rounded-[14px] bg-primary py-3.5 text-sm font-bold text-black disabled:opacity-50"
            >
              {saving ? "Finishing…" : "Finish setup"}
              <Rocket size={16} />
            </button>
          </div>
        </>
      ) : null}

      {showPreview ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border-soft bg-bg p-5">
            <CoachOnboardingPreview state={state} large />
            <button
              type="button"
              onClick={() => setShowPreview(false)}
              className="mt-4 w-full rounded-xl border border-border-soft py-3 text-sm font-medium"
            >
              Close preview
            </button>
          </div>
        </div>
      ) : null}

      {!isFinal ? (
        <div className="mt-8 flex items-center justify-between gap-3">
          {step > 0 ? (
            <button
              type="button"
              onClick={goBack}
              className="inline-flex items-center gap-2 rounded-[13px] border border-border-soft px-5 py-3 text-sm font-medium text-text-secondary"
            >
              <ArrowLeft size={16} /> Back
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void goNext()}
            className="inline-flex items-center gap-2 rounded-[14px] bg-primary px-7 py-3.5 text-[15px] font-bold text-black disabled:opacity-50"
          >
            {saving ? "Saving…" : "Continue"} <ArrowRight size={18} />
          </button>
        </div>
      ) : (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={goBack}
            className="inline-flex items-center gap-2 text-sm text-text-muted"
          >
            <ArrowLeft size={15} /> Back to edit
          </button>
        </div>
      )}
      </div>

      <aside className="hidden lg:sticky lg:top-8 lg:block">
        <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
          Live preview
        </p>
        <CoachOnboardingPreview state={state} />
      </aside>
    </div>
  );
}
