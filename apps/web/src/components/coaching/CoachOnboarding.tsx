"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { ArrowLeft, BarChart3, Camera, Check, Heart, Sparkles, User, Users } from "lucide-react";

import { wizardStateToPublicProfile } from "@fitfo/coach-profile";

import {
  fetchCoachOnboarding,
  importLinkInBio,
  saveCoachOnboarding,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  type CoachProfile,
} from "@/lib/coachingApi";
import Image from "next/image";

import { SITE_LOGO_SRC, SITE_URL } from "@/lib/siteUrls";

import {
  AUDIENCE_SIZES,
  BEST_FOR_GROUPS,
  customBestForItems,
  predefinedBestForItems,
  COACHING_LEVELS,
  CTA_OPTIONS,
  INCLUDES_GROUPS,
  MOTTO_PREFIX,
  MOTTO_SUGGESTIONS,
  OFFER_DURATIONS,
  ONBOARDING_STEP_COUNT,
  PRIMARY_OFFER_TYPES,
  PRIMARY_RESULTS,
  PRICING_MODELS,
  STEP_META,
  mottoWordFromPromise,
  normalizeMottoWord,
  promiseFromMottoWord,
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
  Field,
  GroupedMultiChip,
  StepShell,
  TagInput,
  ToggleField,
  inputCls,
} from "./coachOnboardingUi";
import { AvatarCropper } from "./AvatarCropper";
import { CoachDiscoverPreview } from "./CoachDiscoverPreview";
import { CoachOnboardingPreview } from "./CoachOnboardingPreview";
import { normalizeImageFile } from "@/lib/normalizeImageFile";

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
      if (!mottoWordFromPromise(pub.one_line_promise))
        return "Pick one word to finish your motto.";
      return null;
    case 4:
      if (!pub.best_for?.length) return "Select at least one best-fit option.";
      return null;
    case 5:
    case 9:
      if (!offer.price_cents || offer.price_cents <= 0) {
        return "Set your coaching price.";
      }
      return null;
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
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState(false);
  const [creatorBrainTrainingStarted, setCreatorBrainTrainingStarted] = useState(false);
  // Top-bar toggle: flip between the setup wizard and a full-screen preview of
  // the live client page (exactly what clients see in Discover).
  const [view, setView] = useState<"onboarding" | "client">("onboarding");
  // Signup-only: email + password captured on the final step.
  const [acctEmail, setAcctEmail] = useState("");
  const [acctPassword, setAcctPassword] = useState("");
  const [acctConfirm, setAcctConfirm] = useState("");

  // Motto input draft: the stored promise trims trailing spaces, so typing a
  // multi-word ending ("in control") needs a local buffer that preserves them.
  const [mottoDraft, setMottoDraft] = useState<string | null>(null);

  // Step 1 link-in-bio autofill: paste a Linktree/Beacons/etc. → fill all socials.
  const [bioLinkUrl, setBioLinkUrl] = useState("");
  const [bioLinkBusy, setBioLinkBusy] = useState(false);
  const [bioLinkMsg, setBioLinkMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Hydrate from the server only once. `coach` is a fresh object literal on
  // every parent render, so depending on it would refetch + overwrite live
  // edits (wiping the live preview as you type).
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (hydratedRef.current) return;
    let cancelled = false;
    void fetchCoachOnboarding()
      .then((res) => {
        if (!cancelled) {
          hydratedRef.current = true;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      const result = await saveCoachOnboarding(
        buildOnboardingSavePayload(nextState, { complete }),
      );
      setState(nextState);
      return result;
    },
    [state],
  );

  const runLinkInBioImport = async () => {
    const raw = bioLinkUrl.trim();
    if (!raw || bioLinkBusy) return;
    // People paste "linktr.ee/name" without a scheme — make it a real URL.
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, "")}`;
    setBioLinkBusy(true);
    setBioLinkMsg(null);
    try {
      const { suggested_social_links: suggestions } = await importLinkInBio(url);
      const fieldByPlatform: Record<
        string,
        keyof NonNullable<typeof state.publicProfile.social_links>
      > = {
        instagram: "instagram_url",
        tiktok: "tiktok_url",
        youtube: "youtube_url",
        website: "website_url",
      };

      let filled = 0;
      const found = Object.entries(suggestions).filter(
        ([plat, link]) => fieldByPlatform[plat] && link?.trim(),
      ).length;

      setState((s) => {
        const pub = s.publicProfile;
        const socialLinks: NonNullable<typeof pub.social_links> = { ...pub.social_links };
        for (const [plat, link] of Object.entries(suggestions)) {
          const field = fieldByPlatform[plat];
          if (!field || !link?.trim()) continue;
          // Only fill empty fields so we never clobber what the coach typed.
          if (!socialLinks[field]?.trim()) {
            socialLinks[field] = link;
            filled += 1;
          }
        }
        return { ...s, publicProfile: { ...pub, social_links: socialLinks } };
      });

      if (filled > 0) {
        setBioLinkMsg({
          ok: true,
          text: `Found ${filled} link${filled === 1 ? "" : "s"} from your bio. Review them below.`,
        });
      } else if (found > 0) {
        setBioLinkMsg(null);
      } else {
        setBioLinkMsg({
          ok: false,
          text: "Couldn't find links there. Add them manually below.",
        });
      }
    } catch {
      setBioLinkMsg({
        ok: false,
        text: "Couldn't read that link. Add your socials manually below.",
      });
    } finally {
      setBioLinkBusy(false);
    }
  };

  const onPickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      setCropFile(await normalizeImageFile(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open photo.");
    }
  };

  const onCropConfirm = async (cropped: File) => {
    setAvatarBusy(true);
    setError(null);
    try {
      const updated = await uploadCoachAvatar(cropped);
      setPublic({ profile_photo_url: updated.photo_url ?? null });
      setCropFile(null);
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
    const msg = validateStep(ONBOARDING_STEP_COUNT - 1, state, mode);
    if (msg) {
      setError(msg);
      return;
    }
    setSaving(true);
    try {
      const result = await persist(ONBOARDING_STEP_COUNT - 1, true, publishStatus);
      setCreatorBrainTrainingStarted(Boolean(result.creator_brain_training_started));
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
      const result = await saveCoachOnboarding(
        buildOnboardingSavePayload(nextState, { complete: true }),
      );
      setState(nextState);
      setCreatorBrainTrainingStarted(Boolean(result.creator_brain_training_started));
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
  // Full (non-draft) client-page preview shown by the "Client page" toggle.
  const previewInput = {
    publicProfile: wizardStateToPublicProfile({ publicProfile: pub, handle: pub.handle }),
    handle: pub.handle,
    notBestFor: priv.not_best_for,
    priceCents: offer.price_cents,
    pricingModel: offer.pricing_model,
    workoutCount: 0,
  };
  const isFinal = step === ONBOARDING_STEP_COUNT - 1;
  const isPaid =
    offer.pricing_model !== "free" && offer.pricing_model !== "application";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg text-text-primary">
      {/* -- Top bar ---------------------------------------------------------- */}
      <div className="flex h-[58px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[rgba(8,8,10,.6)] px-[22px] backdrop-blur-md">
        <div className="flex items-center gap-[11px]">
          <Image
            src={SITE_LOGO_SRC}
            alt=""
            width={26}
            height={26}
            className="h-[26px] w-[26px] object-contain"
            priority
          />
          <span className="text-[15px] font-extrabold tracking-[-0.2px]">FitFo</span>
          <span className="text-[#3f3f46]">/</span>
          <span className="text-[13.5px] font-medium text-text-muted">Coach setup</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="mr-1.5 inline-flex items-center gap-1.5 text-[12.5px] leading-none text-[#71717a]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#34d399]" />
            {saving ? "Saving…" : "Saved"}
          </span>
          <button
            type="button"
            onClick={() => void exit()}
            className="text-[13px] font-semibold text-text-muted hover:text-text-primary"
          >
            Exit
          </button>
        </div>
      </div>

      {/* -- Full-screen client page preview ---------------------------------- */}
      {view === "client" ? (
        <div className="fo-scroll flex min-h-0 flex-1 flex-col items-center overflow-y-auto bg-[radial-gradient(120%_60%_at_50%_0%,#16100c_0%,#050505_60%)] px-5 pb-16 pt-9">
          <div className="relative w-full max-w-[420px] rounded-[46px] bg-[#0a0a0a] p-[9px] shadow-[0_50px_130px_-40px_rgba(0,0,0,.95),0_0_0_1px_rgba(255,255,255,.05)]">
            <div className="fo-scroll max-h-[min(820px,80vh)] overflow-y-auto overflow-x-hidden rounded-[38px] bg-[#080808]">
              <CoachDiscoverPreview input={previewInput} chromeless />
            </div>
            {/* Bottom app nav, decorative — mirrors the in-app client experience */}
            <div className="absolute bottom-[22px] left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/[0.08] bg-[rgba(28,28,30,.82)] px-3.5 py-2.5 backdrop-blur-md">
              {[Sparkles, BarChart3, Heart, Users, User].map((Icon, i) => (
                <span
                  key={i}
                  className={`flex h-[38px] items-center justify-center ${
                    i === 3 ? "w-[46px] rounded-xl bg-white/10 text-text-primary" : "w-[42px] text-text-muted"
                  }`}
                >
                  <Icon size={i === 3 ? 22 : 21} strokeWidth={2} />
                </span>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setView("onboarding")}
            className="mt-6 inline-flex items-center gap-2 rounded-[13px] border border-white/[0.12] bg-[#141414] px-5 py-[11px] text-[13.5px] font-semibold text-text-secondary hover:text-text-primary"
          >
            <ArrowLeft size={15} strokeWidth={2.4} />
            Back to setup
          </button>
        </div>
      ) : null}

      {/* -- Two-panel body --------------------------------------------------- */}
      <div className={`min-h-0 flex-1 ${view === "client" ? "hidden" : "flex"}`}>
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
                        <img src={pub.profile_photo_url} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                      ) : (
                        initials(pub.display_name || "Coach")
                      )}
                    </div>
                    <label className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-primary text-black shadow-lg">
                      {avatarBusy ? "..." : <Camera size={15} />}
                      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif" onChange={(e) => void onPickAvatar(e)} className="hidden" />
                    </label>
                  </div>
                  <p className="text-sm text-text-muted">Profile photo (public)</p>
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
                {isSignup ? null : (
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
                <Field label="Legal name" hint="Private">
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
                <div className="rounded-2xl border border-primary/25 bg-primary-soft/40 p-4">
                  <p className="text-[14px] font-semibold text-text-primary">
                    Have a link in bio?
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-text-muted">
                    Paste your Linktree, Beacons, Stan, etc. and we&apos;ll fill in
                    your socials automatically.
                  </p>
                  <div className="mt-2.5 flex gap-2">
                    <div className="flex min-w-0 flex-1 overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                      <input
                        value={bioLinkUrl}
                        onChange={(e) => setBioLinkUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void runLinkInBioImport();
                          }
                        }}
                        className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[15px] text-text-primary outline-none placeholder:text-text-muted/70"
                        placeholder="linktr.ee/yourname"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void runLinkInBioImport()}
                      disabled={bioLinkBusy || !bioLinkUrl.trim()}
                      className="shrink-0 rounded-xl bg-primary px-4 text-[14px] font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {bioLinkBusy ? "Reading…" : "Autofill"}
                    </button>
                  </div>
                  {bioLinkMsg ? (
                    <p
                      className={`mt-2 text-[12.5px] ${
                        bioLinkMsg.ok ? "text-primary-soft-text" : "text-text-muted"
                      }`}
                    >
                      {bioLinkMsg.text}
                    </p>
                  ) : null}
                </div>

                <Field label="Instagram" hint="Public">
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
                <Field label="TikTok" hint="Public">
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
                <div className="flex gap-3 rounded-2xl border border-primary/25 bg-primary/[0.07] px-4 py-3.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <Sparkles size={16} strokeWidth={2.2} />
                  </span>
                  <div>
                    <p className="text-[13px] font-bold text-text-primary">
                      Your TikTok trains your Creator Brain
                    </p>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-text-muted">
                      When setup finishes, FitFo learns your coaching voice and methods from your videos so AI drafts sound like you.
                    </p>
                  </div>
                </div>
                <Field label="YouTube" hint="Public">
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
                <Field label="Website" hint="Public">
                  <input
                    value={pub.social_links?.website_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, website_url: e.target.value } })
                    }
                    className={inputCls}
                    placeholder="https://yoursite.com"
                  />
                </Field>
                <Field label="Total following size" hint="Internal only — across all platforms">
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
                <Field label="Certifications" hint="Public">
                  <TagInput
                    items={pub.certifications || []}
                    onChange={(certifications) => setPublic({ certifications })}
                    placeholder="Type a cert and press comma or enter (e.g. NASM, CSCS)"
                    accent
                    icon="🏅"
                  />
                </Field>
              </StepShell>
            ) : null}

            {step === 3 ? (
              <StepShell title="" subtitle="">
                <Field label="Your motto" required hint="Pick one word — public">
                  <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-4 py-3 focus-within:border-primary">
                    <span className="whitespace-nowrap text-[15px] font-medium text-text-secondary">
                      {MOTTO_PREFIX}
                    </span>
                    <input
                      value={mottoDraft ?? mottoWordFromPromise(pub.one_line_promise)}
                      onChange={(e) => {
                        const draft = normalizeMottoWord(e.target.value);
                        setMottoDraft(draft);
                        setPublic({ one_line_promise: promiseFromMottoWord(draft) });
                      }}
                      onBlur={() => setMottoDraft(null)}
                      placeholder="jacked"
                      maxLength={32}
                      autoCapitalize="none"
                      spellCheck={false}
                      className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-primary-bright outline-none placeholder:font-normal placeholder:text-text-muted/70"
                    />
                    <span className="text-[15px] font-medium text-text-secondary">.</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {MOTTO_SUGGESTIONS.map((word) => {
                      const active =
                        mottoWordFromPromise(pub.one_line_promise) ===
                        normalizeMottoWord(word);
                      return (
                        <button
                          key={word}
                          type="button"
                          onClick={() => {
                            setMottoDraft(null);
                            setPublic({ one_line_promise: promiseFromMottoWord(word) });
                          }}
                          className={`rounded-full border px-3.5 py-2 text-[13px] font-medium transition ${
                            active
                              ? "border-primary/55 bg-primary/10 text-primary-bright"
                              : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
                          }`}
                        >
                          {word}
                        </button>
                      );
                    })}
                  </div>
                </Field>
                <Field label="Primary result" required>
                  <ChipRow
                    options={PRIMARY_RESULTS}
                    value={pub.primary_result || "bodybuilding_prep"}
                    onPick={(v) => setPublic({ primary_result: v })}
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
                    onToggle={(v) => {
                      const custom = customBestForItems(pub.best_for || []);
                      toggleMulti(
                        v,
                        predefinedBestForItems(pub.best_for || []),
                        (predefined) => setPublic({ best_for: [...predefined, ...custom] }),
                      );
                    }}
                  />
                  <div className="mt-4">
                    <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">
                      Other goals
                    </p>
                    <TagInput
                      items={customBestForItems(pub.best_for || [])}
                      onChange={(custom) => {
                        const predefined = predefinedBestForItems(pub.best_for || []);
                        setPublic({ best_for: [...predefined, ...custom] });
                      }}
                      placeholder="Type a goal and press comma or enter"
                    />
                  </div>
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
                  Workout plans are generated automatically from their intake.
                </p>
              </StepShell>
            ) : null}

            {isFinal && published ? (
              <div className="mt-[30px] rounded-[18px] border border-[rgba(255,106,44,.3)] bg-[rgba(255,106,44,.07)] p-7 text-center">
                <div className="fo-check-pop mx-auto mb-4 flex h-[62px] w-[62px] items-center justify-center rounded-full bg-primary-bright shadow-[0_12px_34px_-8px_rgba(255,106,44,.7)]">
                  <Check size={30} className="text-white" strokeWidth={3} />
                </div>
                <h2 className="text-[24px] font-black tracking-[-0.5px]">You&apos;re live.</h2>
                <p className="mx-auto mt-2 max-w-[320px] text-sm text-text-muted">
                  Your coaching page is published. This is exactly what clients see.
                </p>
                {creatorBrainTrainingStarted ? (
                  <div className="mx-auto mt-4 flex max-w-[360px] items-center gap-3 rounded-xl border border-primary/25 bg-primary/[0.08] px-4 py-3 text-left">
                    <Sparkles className="shrink-0 text-primary" size={18} />
                    <div>
                      <p className="text-[12.5px] font-bold text-text-primary">
                        Creator Brain is learning your style
                      </p>
                      <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-muted">
                        Your TikTok videos are being analyzed in the background.
                      </p>
                    </div>
                  </div>
                ) : null}
                <p className="mx-auto mt-3 max-w-[340px] truncate text-[12.5px] text-text-secondary">
                  {SITE_URL.replace(/^https?:\/\//, "").replace(/\/$/, "")}/
                  {pub.handle.replace(/^@/, "") || "yourname"}
                </p>
                <div className="mt-[18px] flex flex-col items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onComplete()}
                    className="rounded-[13px] bg-primary-bright px-6 py-[13px] text-[14.5px] font-extrabold text-white transition hover:brightness-110"
                  >
                    Go to dashboard →
                  </button>
                  <button
                    type="button"
                    onClick={() => setView("client")}
                    className="text-[13.5px] font-semibold text-text-secondary transition hover:text-text-primary"
                  >
                    View client page
                  </button>
                </div>
              </div>
            ) : null}

            {isFinal && isSignup && !published ? (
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
            {published ? null : (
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
                  className="inline-flex items-center gap-2 rounded-[14px] bg-primary-bright px-7 py-[14px] text-[15px] font-extrabold text-white shadow-[0_12px_30px_-10px_rgba(255,106,44,.6)] transition hover:brightness-110 disabled:opacity-50"
                >
                  {saving ? "Going live…" : "Go live & enter FitFo →"}
                </button>
              ) : isFinal ? (
                <div className="flex flex-wrap justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void finish("draft")}
                    className="rounded-[14px] border border-white/[0.1] px-5 py-3 text-sm font-semibold text-text-muted transition hover:border-white/[0.22] hover:text-text-primary disabled:opacity-50"
                  >
                    Save draft
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void finish("published")}
                    className="inline-flex items-center gap-2 rounded-[14px] bg-primary-bright px-7 py-[14px] text-[15px] font-extrabold text-white shadow-[0_12px_30px_-10px_rgba(255,106,44,.6)] transition hover:brightness-110 disabled:opacity-50"
                  >
                    {saving ? "Publishing…" : "Publish page"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void goNext()}
                  className="inline-flex items-center gap-2 rounded-[14px] bg-primary-bright px-7 py-[14px] text-[15px] font-extrabold text-white shadow-[0_12px_30px_-10px_rgba(255,106,44,.6)] transition hover:brightness-110 disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Continue →"}
                </button>
              )}
            </div>
            )}
          </div>
        </div>

        {/* Right: live preview -- desktop only */}
        <div className="fo-scroll hidden flex-[0_0_45%] flex-col items-center overflow-y-auto border-l border-white/[0.07] bg-[radial-gradient(120%_80%_at_80%_0%,rgba(255,90,20,.13),transparent_55%),#08080a] px-10 py-[46px] lg:flex">
          <CoachOnboardingPreview state={state} />
        </div>
      </div>

      {cropFile ? (
        <AvatarCropper
          file={cropFile}
          busy={avatarBusy}
          onCancel={() => setCropFile(null)}
          onConfirm={(cropped) => void onCropConfirm(cropped)}
        />
      ) : null}
    </div>
  );
}
