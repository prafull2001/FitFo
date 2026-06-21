"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { Camera } from "lucide-react";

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
  const [published, setPublished] = useState(false);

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

  const go = (i: number) => {
    setError(null);
    setState((s) => ({ ...s, step: i }));
  };

  const exit = async () => {
    try {
      await persist(step);
    } catch {
      // best-effort save on exit
    }
    onComplete();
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
      if (publishStatus === "published") {
        setPublished(true);
      } else {
        onComplete();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not finish setup.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-text-muted">
        Loading your progress...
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
  const firstName = pub.display_name.trim().split(/\s+/)[0] || "Coach";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg text-text-primary">
      {/* -- Top bar ---------------------------------------------------------- */}
      <div className="flex h-[58px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[rgba(8,8,10,.6)] px-[22px] backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-[30px] w-[30px] items-center justify-center rounded-[9px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] text-base font-black text-[#1a0a02] shadow-[0_4px_14px_-4px_rgba(255,90,20,.6)]">
            F
          </div>
          <span className="text-[14.5px] font-bold tracking-[-0.2px]">Fitfo</span>
          <span className="text-[#3f3f46]">/</span>
          <span className="text-[13.5px] font-medium text-text-muted">Coach setup</span>
        </div>
        <div className="flex items-center gap-3.5">
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#71717a]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#34d399] shadow-[0_0_8px_#34d399]" />
            {saving ? "Saving..." : "Saved as you go"}
          </span>
          <button
            type="button"
            onClick={() => setShowPreview(true)}
            className="text-[13px] font-medium text-text-muted hover:text-text-primary lg:hidden"
          >
            Preview
          </button>
          <button
            type="button"
            onClick={() => void exit()}
            className="text-[13px] font-medium text-text-muted hover:text-text-primary"
          >
            Exit
          </button>
        </div>
      </div>

      {/* -- Two-panel body --------------------------------------------------- */}
      <div className="flex min-h-0 flex-1">
        {/* Left: scrollable form */}
        <div className="fo-scroll flex-[0_0_100%] overflow-y-auto lg:flex-[0_0_55%]">
          <div className="mx-auto max-w-[600px] px-8 py-[46px] pb-20 sm:px-14">
            {/* Progress segments */}
            <div className="mb-[30px]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
                  Step {step + 1} of {ONBOARDING_STEP_COUNT}
                </span>
                <span className="text-[12px] font-semibold text-[#52525b]">
                  {Math.round(((step + 1) / ONBOARDING_STEP_COUNT) * 100)}% complete
                </span>
              </div>
              <div className="mt-[11px] flex gap-[5px]">
                {Array.from({ length: ONBOARDING_STEP_COUNT }).map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Go to step ${i + 1}`}
                    onClick={() => go(i)}
                    className="h-1 flex-1 rounded-full transition-all duration-300"
                    style={{ background: i <= step ? "#ff5a14" : "rgba(255,255,255,.1)" }}
                  />
                ))}
              </div>
            </div>

            {/* Error */}
            {error ? (
              <div className="mb-5 rounded-[13px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13.5px] text-red-300">
                {error}
              </div>
            ) : null}

            {/* Step heading */}
            <h1 className="text-[33px] font-black leading-[1.08] tracking-[-0.7px] text-[#fafafa]">
              {meta?.title}
            </h1>
            <p className="mt-[11px] max-w-[90%] text-[14.5px] leading-[1.55] text-text-muted">
              {meta?.subtitle}
            </p>

            {/* -- Step content (steps 0-9 go here -- unchanged from before) -- */}

            {step === 0 ? (
              <StepShell title="" subtitle="">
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
                      {avatarBusy ? "..." : <Camera size={15} />}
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
                <Field label="Contact email" required hint="Private -- not shown on your public page">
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
              <StepShell title="" subtitle="">
                <Field label="Instagram" hint="Optional, public">
                  <input
                    value={pub.social_links?.instagram_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, instagram_url: e.target.value } })
                    }
                    className={inputCls}
                    placeholder="https://instagram.com/you"
                  />
                </Field>
                <Field label="TikTok" hint="Optional, public">
                  <input
                    value={pub.social_links?.tiktok_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, tiktok_url: e.target.value } })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="YouTube" hint="Optional, public">
                  <input
                    value={pub.social_links?.youtube_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, youtube_url: e.target.value } })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Website" hint="Optional, public">
                  <input
                    value={pub.social_links?.website_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, website_url: e.target.value } })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Total following size" hint="Optional, internal only -- across all platforms">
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
              <StepShell title="" subtitle="">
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
                    placeholder="CSCS, NASM..."
                  />
                </Field>
                <Field label="Testimonials" hint="Optional, public">
                  <TextList
                    items={pub.testimonials || []}
                    onChange={(testimonials) => setPublic({ testimonials })}
                    placeholder="Client quote or result..."
                  />
                </Field>
              </StepShell>
            ) : null}

            {step === 3 ? (
              <StepShell title="" subtitle="">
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
                    placeholder="Intermediate lifters with gym access who can train 4-5 days per week."
                    className={inputCls}
                  />
                </Field>
                <Field label="Training specialties" required hint={`${pub.training_specialties?.length ?? 0} / 4`}>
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

            {/* Steps 4-9 inserted in Tasks 4 and 5 */}

            {/* -- Navigation ----------------------------------------------- */}
            <div className="mt-9 flex items-center justify-between gap-3">
              {step > 0 ? (
                <button
                  type="button"
                  onClick={goBack}
                  className="inline-flex items-center gap-2 rounded-[13px] border border-white/[0.1] bg-none px-5 py-3 text-sm font-semibold text-text-muted hover:border-white/[0.22] hover:text-text-primary"
                >
                  {"←"} Back
                </button>
              ) : (
                <span />
              )}

              {isFinal ? (
                <div className="flex flex-wrap justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void finish("draft")}
                    className="rounded-[13px] border border-white/[0.12] bg-none px-[18px] py-[13px] text-sm font-semibold text-text-primary hover:border-primary/40 disabled:opacity-50"
                  >
                    Save draft
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void finish("published")}
                    className="inline-flex items-center gap-2 rounded-[13px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-6 py-[13px] text-[14.5px] font-extrabold text-[#1a0a02] shadow-[0_8px_24px_-8px_rgba(255,90,20,.6)] disabled:opacity-50"
                  >
                    {saving ? "Publishing..." : "Publish coach page 🚀"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void goNext()}
                  className="inline-flex items-center gap-2 rounded-[14px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-7 py-[13px] text-[15px] font-extrabold text-[#1a0a02] shadow-[0_8px_24px_-8px_rgba(255,90,20,.55)] disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Continue →"}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right: live preview -- desktop only */}
        <div className="fo-scroll hidden flex-[0_0_45%] flex-col items-center overflow-y-auto border-l border-white/[0.07] bg-[radial-gradient(120%_80%_at_80%_0%,rgba(255,90,20,.13),transparent_55%),#08080a] px-10 py-[46px] lg:flex">
          <CoachOnboardingPreview state={state} />
        </div>
      </div>

      {/* Mobile preview modal */}
      {showPreview ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border-soft bg-bg p-5">
            <CoachOnboardingPreview state={state} />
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

      {/* Publish overlay -- inserted in Task 5 */}
    </div>
  );
}
