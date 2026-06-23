"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { Camera } from "lucide-react";

import {
  fetchCoachOnboarding,
  saveCoachOnboarding,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  type CoachProfile,
} from "@/lib/coachingApi";

import {
  AUDIENCE_SIZES,
  BEST_FOR_GROUPS,
  CHECK_IN_CADENCE,
  CHECK_IN_DAYS,
  CLIENT_RED_FLAGS,
  COACH_CAPACITY,
  COACHING_LEVELS,
  CTA_OPTIONS,
  DEFAULT_FIT_CHECK_QUESTIONS,
  INCLUDES_GROUPS,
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
  socialHandleFromUrl,
  socialUrlFromHandle,
  syncCoachProfilePayload,
  type CoachOnboardingWizardState,
} from "./coachOnboardingShared";
import {
  ChipRow,
  EditableList,
  Field,
  GroupedMultiChip,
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

function validateStep(
  step: number,
  state: CoachOnboardingWizardState,
  mode: OnboardingMode = "admin",
): string | null {
  const pub = state.publicProfile;
  const priv = state.privateProfile;
  const offer = state.offer;

  switch (step) {
    case 0:
      if (!pub.display_name.trim()) return "Display name is required.";
      // In signup mode the handle is already claimed and the contact email is
      // collected with the password on the final step.
      if (mode === "admin") {
        if (!pub.handle.trim()) return "Handle is required.";
        if (!priv.contact_email?.trim()) return "Contact email is required.";
      }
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

export type OnboardingMode = "admin" | "signup";

export function CoachOnboarding({
  coach,
  onComplete,
  mode = "admin",
}: {
  coach: Partial<CoachProfile> & { id: string };
  onComplete: () => void;
  mode?: OnboardingMode;
}) {
  const isSignup = mode === "signup";
  const [state, setState] = useState<CoachOnboardingWizardState>(() => defaultWizardState(coach));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [published, setPublished] = useState(false);
  // Signup-only: email + password captured on the final step.
  const [acctEmail, setAcctEmail] = useState("");
  const [acctPassword, setAcctPassword] = useState("");
  const [acctConfirm, setAcctConfirm] = useState("");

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
    const msg = validateStep(step, state, mode);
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
    const msg = validateStep(9, state, mode);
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

  // Signup finish: set the real email + password, then publish and celebrate.
  const finishSignup = async () => {
    setError(null);
    const email = acctEmail.trim();
    if (!email || !/.+@.+\..+/.test(email)) {
      setError("Enter a valid email so you can sign back in.");
      return;
    }
    if (acctPassword.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }
    if (acctPassword !== acctConfirm) {
      setError("Passwords don't match.");
      return;
    }
    setSaving(true);
    try {
      const nextState: CoachOnboardingWizardState = {
        ...state,
        step: ONBOARDING_STEP_COUNT - 1,
        privateProfile: { ...state.privateProfile, contact_email: email },
        offer: { ...state.offer, publish_status: "published" },
      };
      await updateCoachProfile({ ...syncCoachProfilePayload(nextState), email });
      await updateCoachPassword(acctPassword);
      await saveCoachOnboarding(buildOnboardingSavePayload(nextState, { complete: true }));
      setState(nextState);
      setPublished(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create your account.");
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
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/vector-no-bg.png" alt="FitFo" className="h-[30px] w-[30px]" />
          <span className="text-[14.5px] font-bold tracking-[-0.2px]">FitFo</span>
          <span className="text-[#3f3f46]">/</span>
          <span className="text-[13.5px] font-medium text-text-muted">Coach setup</span>
        </div>
        <div className="flex items-center gap-3.5">
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#71717a]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#34d399]" />
            {saving ? "Saving…" : "Saved"}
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
                {isSignup ? (
                  <Field label="Your claimed username">
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary-soft px-4 py-3">
                      <span className="truncate text-[15px] font-semibold text-text-primary">
                        fitfo.app/{pub.handle}
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-primary-soft-text">
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] text-black">
                          ✓
                        </span>
                        Claimed
                      </span>
                    </div>
                  </Field>
                ) : (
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
                )}
                <Field label="Brand name" hint="Optional, public">
                  <input
                    value={pub.brand_name || ""}
                    onChange={(e) => setPublic({ brand_name: e.target.value })}
                    className={inputCls}
                    placeholder="AK Coaching"
                  />
                </Field>
                {isSignup ? null : (
                  <Field label="Contact email" required hint="Private -- not shown on your public page">
                    <input
                      type="email"
                      value={priv.contact_email || ""}
                      onChange={(e) => setPrivate({ contact_email: e.target.value })}
                      className={inputCls}
                      placeholder="you@example.com"
                    />
                  </Field>
                )}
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
                  <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                    <span className="flex items-center px-3 text-text-muted">@</span>
                    <input
                      value={socialHandleFromUrl("instagram", pub.social_links?.instagram_url)}
                      onChange={(e) =>
                        setPublic({ social_links: { ...pub.social_links, instagram_url: socialUrlFromHandle("instagram", e.target.value) } })
                      }
                      className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none placeholder:text-text-muted/70"
                      placeholder="yourhandle"
                    />
                  </div>
                </Field>
                <Field label="TikTok" hint="Optional, public">
                  <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                    <span className="flex items-center px-3 text-text-muted">@</span>
                    <input
                      value={socialHandleFromUrl("tiktok", pub.social_links?.tiktok_url)}
                      onChange={(e) =>
                        setPublic({ social_links: { ...pub.social_links, tiktok_url: socialUrlFromHandle("tiktok", e.target.value) } })
                      }
                      className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none placeholder:text-text-muted/70"
                      placeholder="yourhandle"
                    />
                  </div>
                </Field>
                <Field label="YouTube" hint="Optional, public">
                  <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                    <span className="flex items-center px-3 text-text-muted">@</span>
                    <input
                      value={socialHandleFromUrl("youtube", pub.social_links?.youtube_url)}
                      onChange={(e) =>
                        setPublic({ social_links: { ...pub.social_links, youtube_url: socialUrlFromHandle("youtube", e.target.value) } })
                      }
                      className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none placeholder:text-text-muted/70"
                      placeholder="yourchannel"
                    />
                  </div>
                </Field>
                <Field label="Website" hint="Optional, public">
                  <input
                    value={pub.social_links?.website_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, website_url: e.target.value } })
                    }
                    className={inputCls}
                    placeholder="https://yoursite.com"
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
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium text-text-secondary">Yrs training</label>
                    <input
                      inputMode="numeric"
                      value={pub.years_training ?? ""}
                      onChange={(e) =>
                        setPublic({ years_training: e.target.value ? parseInt(e.target.value, 10) : null })
                      }
                      placeholder="e.g. 10"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium text-text-secondary">Yrs coaching</label>
                    <input
                      inputMode="numeric"
                      value={pub.years_coaching ?? ""}
                      onChange={(e) =>
                        setPublic({ years_coaching: e.target.value ? parseInt(e.target.value, 10) : null })
                      }
                      placeholder="e.g. 5"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium text-text-secondary">Clients helped</label>
                    <input
                      inputMode="numeric"
                      value={pub.clients_helped ?? ""}
                      onChange={(e) =>
                        setPublic({ clients_helped: e.target.value ? parseInt(e.target.value, 10) : null })
                      }
                      placeholder="e.g. 100"
                      className={inputCls}
                    />
                  </div>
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

            {step === 4 ? (
              <StepShell title="" subtitle="">
                <Field label="Best for" required hint="Public">
                  <GroupedMultiChip
                    groups={BEST_FOR_GROUPS}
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
                  label={`Show “not best for” on public page`}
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
              <StepShell title="" subtitle="">
                <Field label="Price" required>
                  <div className="flex max-w-[280px] items-center overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                    <span className="flex items-center pl-4 pr-2 text-[20px] font-semibold text-text-muted">$</span>
                    <input
                      inputMode="decimal"
                      value={((offer.price_cents ?? 0) / 100) || ""}
                      onChange={(e) => {
                        const n = parseFloat(e.target.value.replace(/[^0-9.]/g, "") || "0");
                        setOffer({ price_cents: Math.round(n * 100), pricing_model: "monthly" });
                      }}
                      placeholder="49"
                      className="min-w-0 flex-1 bg-transparent py-3.5 text-[20px] font-bold text-text-primary outline-none placeholder:text-text-muted/50"
                    />
                    <span className="flex items-center px-4 text-[14px] text-text-muted">/ month</span>
                  </div>
                </Field>
                <p className="text-[13px] leading-relaxed text-text-muted">
                  Clients pay this to get coaching from you inside the FitFo app.
                  You&apos;ll build the workouts separately in Programs.
                </p>
              </StepShell>
            ) : null}

            {step === 6 ? (
              <StepShell title="" subtitle="">
                <div className="inline-flex items-center gap-1.5 self-start rounded-full border border-white/[0.08] bg-white/[0.05] px-3 py-1.5 text-[11.5px] font-medium text-text-muted">
                  🔒 Private — only you and Fitfo see this
                </div>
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

            {step === 7 ? (
              <StepShell title="" subtitle="">
                {/* Enable toggle as highlighted card */}
                <div className="flex items-center justify-between gap-3 rounded-[14px] border border-[rgba(255,90,20,.25)] bg-[rgba(255,90,20,.07)] px-[18px] py-[15px]">
                  <div>
                    <p className="text-sm font-bold">Enable Fit Check</p>
                    <p className="mt-0.5 text-[12.5px] text-text-muted">
                      A short intake so you only get clients who fit.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={fitCheck.enable_fit_check ?? true}
                    onClick={() => setFitCheck({ enable_fit_check: !(fitCheck.enable_fit_check ?? true) })}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition ${
                      (fitCheck.enable_fit_check ?? true) ? "bg-primary" : "bg-border-soft"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${
                        (fitCheck.enable_fit_check ?? true) ? "left-[22px]" : "left-0.5"
                      }`}
                    />
                  </button>
                </div>

                {(fitCheck.enable_fit_check ?? true) ? (
                  <>
                    <Field
                      label="Client questions"
                      hint={`${(fitCheck.selected_questions?.length ?? DEFAULT_FIT_CHECK_QUESTIONS.length)} questions`}
                    >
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
                  </>
                ) : null}
              </StepShell>
            ) : null}

            {isFinal && isSignup ? (
              <StepShell title="" subtitle="">
                <div className="rounded-[16px] border border-[rgba(255,90,20,.25)] bg-[rgba(255,90,20,.06)] p-5">
                  <p className="text-[15px] font-bold text-text-primary">
                    Create your login
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-text-muted">
                    This is how you&apos;ll sign back into your coaching dashboard. We&apos;ll
                    keep everything you just set up.
                  </p>
                  <div className="mt-4 space-y-3">
                    <Field label="Email" required>
                      <input
                        type="email"
                        autoComplete="email"
                        value={acctEmail}
                        onChange={(e) => setAcctEmail(e.target.value)}
                        placeholder="you@example.com"
                        className={inputCls}
                      />
                    </Field>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label="Password" required hint="8+ characters">
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={acctPassword}
                          onChange={(e) => setAcctPassword(e.target.value)}
                          placeholder="••••••••"
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Confirm password" required>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={acctConfirm}
                          onChange={(e) => setAcctConfirm(e.target.value)}
                          placeholder="••••••••"
                          className={inputCls}
                        />
                      </Field>
                    </div>
                  </div>
                </div>
              </StepShell>
            ) : null}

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

              {isFinal && isSignup ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void finishSignup()}
                  className="inline-flex items-center gap-2 rounded-[14px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-7 py-[13px] text-[15px] font-extrabold text-[#1a0a02] shadow-[0_8px_24px_-8px_rgba(255,90,20,.55)] disabled:opacity-50"
                >
                  {saving ? "Going live…" : "Go live & enter FitFo →"}
                </button>
              ) : isFinal ? (
                <div className="flex flex-wrap justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void finish("draft")}
                    className="rounded-[12px] border border-border-soft px-5 py-3 text-sm font-medium text-text-primary transition hover:border-primary/40 disabled:opacity-50"
                  >
                    Save draft
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void finish("published")}
                    className="rounded-[12px] bg-primary px-6 py-3 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
                  >
                    {saving ? "Publishing…" : "Publish coach page"}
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

      {published ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/[0.82] backdrop-blur-[8px]">
          <div className="max-w-[380px] px-6 text-center">
            <div className="relative mx-auto mb-[22px] h-24 w-24">
              <div
                className="absolute inset-[-10px] rounded-full border-2 border-[rgba(255,90,20,.3)] border-t-primary"
                style={{ animation: "fo-ring-spin 1.4s linear infinite" }}
              />
              <div
                className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] text-[44px] text-[#1a0a02] shadow-[0_16px_50px_-10px_rgba(255,90,20,.6)]"
                style={{ animation: "fo-check-pop 0.6s cubic-bezier(.22,1,.36,1) both" }}
              >
                ✓
              </div>
            </div>
            <h2 className="text-[28px] font-black tracking-[-0.5px]">
              You&apos;re live, {firstName}!
            </h2>
            <p className="mx-auto mt-3 max-w-[300px] text-[14.5px] leading-relaxed text-text-muted">
              Your coach page is published. Share your link and start taking clients.
            </p>
            <div className="mt-6 flex justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setPublished(false)}
                className="rounded-[13px] border border-white/[0.14] bg-none px-[22px] py-3 text-sm font-semibold text-text-primary"
              >
                Back to edit
              </button>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(
                    `https://fitfo.app/c/${state.publicProfile.handle}`,
                  );
                  onComplete();
                }}
                className="rounded-[13px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-6 py-3 text-sm font-extrabold text-[#1a0a02]"
              >
                Copy my link
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
