"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Landmark,
  Lock,
  Megaphone,
  Mic,
  Phone,
  Plus,
  Store,
  Trash2,
  Users,
  Video,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { AvatarCropper } from "../AvatarCropper";
import { CoachShareLink } from "../CoachShareLink";
import { CoachVoiceSetupCard } from "../CoachVoiceSetupCard";
import { CoachCommunityDuoPanel, type DuoPanelCoach } from "../CoachCommunityDuoPanel";
import {
  CoachingClientPreview,
  buildCoachSettingsPreviewInput,
  type SalesPagePreviewDraft,
} from "../CoachingClientPreview";
import { VslUploadCard } from "../VslUploadCard";
import { Field, TagInput, inputCls } from "../coachOnboardingUi";
import {
  fetchCoachBilling,
  fetchCoachOnboarding,
  fetchMyPresale,
  fetchStorefront,
  refreshCoachBillingConnect,
  saveCoachOnboarding,
  publishCoachBillingOffers,
  startCoachBillingConnect,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  type CoachBillingStatus,
  type CoachingTier,
  type CoachOfferData,
  type CoachOnboarding as CoachOnboardingData,
  type CoachOnboardingUpdate,
  type CohortStats,
  type CoachProfile,
  type CoachPublicProfileData,
  type LinkedCreatorProfile,
  type MyPresale,
} from "@/lib/coachingApi";
import {
  formatBlockLines,
  formatFaqLines,
  parseBlockLines,
  parseFaqLines,
  parsePipeLines,
  type LandingCopy,
} from "@/lib/landingCopy";
import { draftOfferSummary } from "@/lib/landingPriceOffers";
import { normalizeImageFile } from "@/lib/normalizeImageFile";
import { SITE_URL } from "@/lib/siteUrls";
import {
  COACHING_PAYOUTS_BETA_MESSAGE,
  isJacobOrNunoCoach,
} from "@/lib/coachingPayoutsBeta";
import { PayoutsBetaWarning } from "../PayoutsBetaWarning";

import { DASHBOARD } from "./dashboardTheme";

function coachField(v: unknown): string {
  if (v == null) return "";
  const s = String(v);
  return s === "—" ? "" : s;
}

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

function prettyHost(): string {
  return SITE_URL.replace(/^https?:\/\//, "").replace(/^www\./, "");
}

function formatMoney(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString()}`;
}

/** Collapsed by default so the landing editor stays short. */
function LandingMore({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <details className="group rounded-xl border border-white/[0.08] bg-white/[0.02]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-3 text-[13px] font-medium text-text-primary [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown
          size={16}
          className="shrink-0 text-text-muted transition group-open:rotate-180"
        />
      </summary>
      <div className="flex flex-col gap-4 border-t border-white/[0.06] px-3.5 py-4">
        {children}
      </div>
    </details>
  );
}

type ProfileCoach = {
  id: string;
  name?: string | null;
  brand_name?: string | null;
  handle?: string | null;
  email?: string | null;
  bio?: string | null;
  pitch?: string | null;
  photo_url?: string | null;
  webinar_enabled?: boolean | null;
  webinar_title?: string | null;
  webinar_description?: string | null;
  webinar_starts_at?: string | null;
  webinar_location?: string | null;
  webinar_cta_label?: string | null;
};

export interface ProfilePanelProps {
  coach: ProfileCoach;
  creator?: LinkedCreatorProfile | null;
  stats?: CohortStats;
  onSaved: (updated: CoachProfile) => void;
  communityCoach?: DuoPanelCoach | null;
  /** Open the full landing editor page (preview + offer). */
  onOpenLanding?: () => void;
}

function applyCreatorFallbacks(
  coach: ProfileCoach,
  creator: LinkedCreatorProfile | null | undefined,
): {
  name: string;
  brandName: string;
  handle: string;
  bio: string;
  pitch: string;
  photoUrl: string | null;
} {
  return {
    name: coachField(coach.name) || coachField(creator?.display_name) || "",
    brandName: coachField(coach.brand_name) || coachField(creator?.display_name) || "",
    handle:
      coachField(coach.handle).replace(/^@/, "") ||
      coachField(creator?.handle).replace(/^@/, "") ||
      "",
    bio: coachField(coach.bio) || "",
    pitch: coachField(coach.pitch) || coachField(creator?.tagline) || "",
    photoUrl: coachField(coach.photo_url) || coachField(creator?.avatar_url) || null,
  };
}

type ProfileEditSection =
  | "page"
  | "pricing"
  | "payouts"
  | "community"
  | "voice"
  | "password";

function payoutsRowValue(billing: CoachBillingStatus | null): string {
  if (!billing) return "Loading…";
  if (billing.ready) return "Stripe connected · payouts active";
  if (billing.connected) return "Finish Stripe setup to receive payouts";
  return "Not connected · FitFo holds funds for you";
}

/** One quiet surface for the whole Profile column — accent only on actions. */
const PROFILE_SURFACE = {
  label: DASHBOARD.textFaint,
  bg: DASHBOARD.card,
  border: DASHBOARD.borderStrong,
  icon: DASHBOARD.textSecondary,
} as const;

function ProfileSectionLabel({ children }: { children: ReactNode }) {
  return (
    <p
      className="mb-2 px-0.5 text-[11px] font-bold uppercase tracking-[0.14em]"
      style={{ color: PROFILE_SURFACE.label }}
    >
      {children}
    </p>
  );
}

const profileSurfaceStyle = {
  borderColor: PROFILE_SURFACE.border,
  background: PROFILE_SURFACE.bg,
} as const;

/** One settings item — full-width hit target, clear title + status. */
function SettingsRow({
  icon: Icon,
  label,
  value,
  expanded,
  onToggle,
  children,
  /** When true, children render in a modal instead of expanding inline. */
  modal = false,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  expanded: boolean;
  onToggle: () => void;
  children?: ReactNode;
  modal?: boolean;
}) {
  return (
    <>
      <div
        className="overflow-hidden rounded-md border"
        style={{
          borderColor: expanded ? DASHBOARD.blue : PROFILE_SURFACE.border,
          background: PROFILE_SURFACE.bg,
        }}
      >
        <button
          type="button"
          onClick={onToggle}
          className="flex w-full items-center justify-between gap-4 px-4 py-4 text-left transition hover:bg-white/2"
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <Icon
              size={18}
              className="shrink-0"
              style={{ color: PROFILE_SURFACE.icon }}
            />
            <div className="min-w-0">
              <p className="text-[15px] font-bold leading-tight" style={{ color: DASHBOARD.text }}>
                {label}
              </p>
              <p
                className="mt-1 truncate text-[13px] leading-snug"
                style={{ color: expanded ? DASHBOARD.textSecondary : DASHBOARD.textMuted }}
              >
                {expanded ? "Editing…" : value}
              </p>
            </div>
          </div>
          <span
            className="shrink-0 text-[13px] font-bold"
            style={{ color: DASHBOARD.textSecondary }}
          >
            {expanded ? "Close" : "Edit"}
          </span>
        </button>
        {!modal && expanded && children ? (
          <div
            className="border-t px-4 py-5"
            style={{ borderColor: PROFILE_SURFACE.border }}
          >
            {children}
          </div>
        ) : null}
      </div>
      {modal && expanded && children ? (
        <SettingsModal title={label} onClose={onToggle}>
          {children}
        </SettingsModal>
      ) : null}
    </>
  );
}

function SettingsModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center p-0 sm:items-center sm:p-6"
      style={{ background: "rgba(0,0,0,0.72)" }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[min(92vh,820px)] w-full max-w-[560px] flex-col overflow-hidden rounded-t-[20px] border shadow-[0_24px_80px_-20px_rgba(0,0,0,.85)] sm:rounded-[20px]"
        style={{
          borderColor: PROFILE_SURFACE.border,
          background: DASHBOARD.card,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: PROFILE_SURFACE.border }}
        >
          <h2 className="text-[16px] font-bold" style={{ color: DASHBOARD.text }}>
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg px-2.5 py-1.5 text-[13px] font-semibold transition hover:bg-white/5"
            style={{ color: DASHBOARD.textMuted }}
          >
            Close
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
      </div>
    </div>
  );
}

function friendlyBillingError(raw: string): string {
  const msg = raw.trim();
  if (/signed up for Connect|Connect platform/i.test(msg)) {
    return "Stripe Connect isn't enabled on this FitFo Stripe account yet. Ask an admin to turn on Connect in Stripe, then try again.";
  }
  if (/billing_unavailable|not configured/i.test(msg)) {
    return "Billing isn't available right now. Try again in a bit.";
  }
  // Strip Stripe request ids / noise payloads for coaches.
  const cleaned = msg
    .replace(/Request req_[A-Za-z0-9]+[:\s]*/gi, "")
    .replace(/^Could not start Stripe Connect:\s*/i, "")
    .trim();
  return cleaned || "Could not open Stripe Connect. Try again.";
}

export function ProfilePanel({
  coach,
  creator = null,
  stats,
  onSaved,
  communityCoach = null,
  onOpenLanding,
}: ProfilePanelProps) {
  const fallbacks = applyCreatorFallbacks(coach, creator);
  const payoutsBetaEnabled = isJacobOrNunoCoach({
    handle: coach.handle,
    email: coach.email,
  });
  const [name, setName] = useState(fallbacks.name);
  const [brandName, setBrandName] = useState(fallbacks.brandName);
  const [handle, setHandle] = useState(fallbacks.handle);
  const [email, setEmail] = useState(coachField(coach.email));
  const [bio, setBio] = useState(fallbacks.bio);
  const [pitch, setPitch] = useState(fallbacks.pitch);
  const [photoUrl, setPhotoUrl] = useState<string | null>(fallbacks.photoUrl);
  const [onboarding, setOnboarding] = useState<CoachOnboardingData | null>(null);
  const [salesPreviewDraft, setSalesPreviewDraft] = useState<SalesPagePreviewDraft | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [editSection, setEditSection] = useState<ProfileEditSection | null>(null);
  const [billing, setBilling] = useState<CoachBillingStatus | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);
  const stripeReturnHandled = useRef(false);

  const openSection = useCallback((section: ProfileEditSection) => {
    setError(null);
    setSaved(false);
    setBillingError(null);
    setEditSection((prev) => (prev === section ? null : section));
  }, []);

  const loadBilling = useCallback(async () => {
    try {
      const status = await fetchCoachBilling();
      setBilling(status);
      setBillingError(null);
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : "Could not load payout status");
    }
  }, []);

  const startConnect = useCallback(async (refresh = false) => {
    if (!payoutsBetaEnabled) {
      return;
    }
    setBillingBusy(true);
    setBillingError(null);
    try {
      const { url } = refresh
        ? await refreshCoachBillingConnect()
        : await startCoachBillingConnect();
      if (!url) throw new Error("Stripe did not return an onboarding link");
      window.location.href = url;
    } catch (err) {
      setBillingError(
        err instanceof Error ? err.message : "Could not start Stripe Connect",
      );
      setBillingBusy(false);
    }
  }, [payoutsBetaEnabled]);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const section = params.get("section");
    const stripe = params.get("stripe");
    if (section === "payouts" || stripe) {
      setEditSection("payouts");
    }
    if (!stripe || stripeReturnHandled.current || !payoutsBetaEnabled) return;
    stripeReturnHandled.current = true;
    if (stripe === "refresh") {
      void startConnect(true);
      return;
    }
    void loadBilling();
  }, [loadBilling, payoutsBetaEnabled, startConnect]);

  const resetForm = useCallback(() => {
    const next = applyCreatorFallbacks(coach, creator);
    setName(next.name);
    setBrandName(next.brandName);
    setHandle(next.handle);
    setEmail(coachField(coach.email));
    setBio(next.bio);
    setPitch(next.pitch);
    setPhotoUrl(next.photoUrl);
    setPassword("");
    setConfirmPassword("");
    setSalesPreviewDraft(null);
    setError(null);
    setSaved(false);
  }, [coach, creator]);

  useEffect(() => {
    resetForm();
  }, [coach.id, resetForm]);

  useEffect(() => {
    let cancelled = false;
    void fetchCoachOnboarding()
      .then((res) => {
        if (!cancelled) setOnboarding(res.onboarding);
      })
      .catch(() => {
        if (!cancelled) setOnboarding(null);
      });
    return () => {
      cancelled = true;
    };
  }, [coach.id]);

  const previewInput = useMemo(
    () =>
      buildCoachSettingsPreviewInput({
        name,
        brandName,
        handle,
        bio,
        pitch,
        photoUrl,
        onboarding,
        salesDraft: salesPreviewDraft,
      }),
    [name, brandName, handle, bio, pitch, photoUrl, onboarding, salesPreviewDraft],
  );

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
      setPhotoUrl(updated.photo_url ?? null);
      onSaved(updated);
      setCropFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload photo.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const submitProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await updateCoachProfile({
        name: name.trim(),
        brand_name: brandName.trim() || undefined,
        handle: handle.trim() || undefined,
        email: email.trim(),
        bio: bio.trim() || undefined,
        pitch: pitch.trim() || undefined,
      });
      onSaved(updated);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      if (password.length < 6) throw new Error("Password must be at least 6 characters.");
      if (password !== confirmPassword) throw new Error("Passwords do not match.");
      await updateCoachPassword(password);
      setPassword("");
      setConfirmPassword("");
      setSaved(true);
      setEditSection(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update password.");
    } finally {
      setSaving(false);
    }
  };

  const cleanHandle = handle.replace(/^@/, "").trim();
  const coachingPageValue = cleanHandle
    ? `${prettyHost()}/${cleanHandle}`
    : "Set a handle to get your shareable coaching page";

  const priceCents = stats?.coaching_price_cents;
  const activeClients = stats?.active_clients;
  const onboardingPriceTiers = (
    onboarding?.offers?.length
      ? onboarding.offers
      : onboarding?.coach_offer
        ? [onboarding.coach_offer]
        : []
  ).filter((o) => (o.price_cents ?? 0) > 0);
  const pricingValue = (() => {
    if (onboardingPriceTiers.length > 0) {
      const parts = [...onboardingPriceTiers]
        .sort((a, b) => (a.price_cents ?? 0) - (b.price_cents ?? 0))
        .map((o) =>
          draftOfferSummary(
            o.price_cents!,
            o.pricing_model,
            o.billing_interval_count,
          ),
        );
      const joined = parts.join(" · ");
      if (activeClients != null && onboardingPriceTiers.length === 1) {
        return `${joined} · ${activeClients} active client${activeClients === 1 ? "" : "s"}`;
      }
      return joined;
    }
    if (priceCents != null && priceCents > 0) {
      return `${formatMoney(priceCents)} / month${
        activeClients != null
          ? ` · ${activeClients} active client${activeClients === 1 ? "" : "s"}`
          : ""
      }`;
    }
    return "No price set yet";
  })();

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px] xl:items-start">
      <div className="space-y-7">
        <section>
          <ProfileSectionLabel>Share</ProfileSectionLabel>
          <div className="rounded-md border" style={profileSurfaceStyle}>
            <CoachShareLink handle={coachField(coach.handle)} embedded />
          </div>
        </section>

        <section>
          <ProfileSectionLabel>You</ProfileSectionLabel>
          <div
            className="flex flex-wrap items-center gap-3.5 rounded-md border px-4 py-4"
            style={profileSurfaceStyle}
          >
            <span
              className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md text-base font-bold"
              style={{ background: DASHBOARD.elevated, color: DASHBOARD.text }}
            >
              {photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={photoUrl}
                  alt=""
                  className="h-full w-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                initialsFrom(name || brandName || "Coach")
              )}
            </span>
            <div className="min-w-0">
              <h2 className="text-[17px] font-bold" style={{ color: DASHBOARD.text }}>
                {name || brandName || "Coach"}
              </h2>
              <p className="mt-1 truncate text-[13px]" style={{ color: DASHBOARD.textMuted }}>
                {[email, cleanHandle ? coachingPageValue : null].filter(Boolean).join(" · ")}
              </p>
            </div>
          </div>
        </section>

        <section>
          <ProfileSectionLabel>Settings</ProfileSectionLabel>
          <div className="flex flex-col gap-2.5">
          <SettingsRow
            icon={Store}
            label="Landing page"
            value={coachingPageValue}
            expanded={false}
            onToggle={() => {
              if (onOpenLanding) {
                onOpenLanding();
                return;
              }
              openSection("page");
            }}
            modal={!onOpenLanding}
          >
            <form onSubmit={submitProfile} className="space-y-4">
              <p className="text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
                Photo, name, handle, and every line on your public page.
              </p>

              <div className="relative w-fit">
                <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-xl font-bold text-primary-soft-text">
                  {photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photoUrl}
                      alt=""
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    initialsFrom(name || brandName || "Coach")
                  )}
                </div>
                <label className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-primary text-black shadow-lg transition hover:bg-primary-bright">
                  {avatarBusy ? (
                    <span className="text-[10px] font-bold">…</span>
                  ) : (
                    <Camera size={15} />
                  )}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif"
                    onChange={(e) => void onPickAvatar(e)}
                    className="hidden"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-text-secondary">
                Display name
                <input
                  value={name}
                  onChange={(ev) => setName(ev.target.value)}
                  required
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              <label className="block text-xs font-medium text-text-secondary">
                Brand name
                <input
                  value={brandName}
                  onChange={(ev) => setBrandName(ev.target.value)}
                  placeholder="AK Coaching"
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              <label className="block text-xs font-medium text-text-secondary">
                Handle
                <div className="mt-1.5 flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                  <span className="px-3 py-3 text-text-muted">@</span>
                  <input
                    value={handle}
                    onChange={(ev) => setHandle(ev.target.value.replace(/^@/, ""))}
                    placeholder="ak-coaching"
                    className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none"
                  />
                </div>
              </label>

              <label className="block text-xs font-medium text-text-secondary">
                Email
                <input
                  type="email"
                  value={email}
                  onChange={(ev) => setEmail(ev.target.value)}
                  required
                  autoComplete="email"
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              <label className="block text-xs font-medium text-text-secondary">
                Bio
                <textarea
                  value={bio}
                  onChange={(ev) => setBio(ev.target.value)}
                  rows={3}
                  placeholder="Short intro for clients…"
                  className="mt-1.5 w-full resize-y rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              <label className="block text-xs font-medium text-text-secondary">
                One-line pitch
                <input
                  value={pitch}
                  onChange={(ev) => setPitch(ev.target.value)}
                  maxLength={140}
                  placeholder="Get strong without living in the gym."
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              {error && editSection === "page" ? (
                <p className="text-sm text-red-400">{error}</p>
              ) : null}
              {saved && editSection === "page" ? (
                <p className="text-sm text-primary">Saved.</p>
              ) : null}

              <button
                type="submit"
                disabled={saving || !name.trim() || !email.trim()}
                className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save profile"}
              </button>
            </form>

            {onboarding ? (
              <div className="mt-4 border-t border-border-soft pt-4">
                <OnboardingSummary
                  handle={coachField(coach.handle)}
                  onboarding={onboarding}
                  onChange={setOnboarding}
                  onPreviewDraftChange={setSalesPreviewDraft}
                  onSaved={() => setSaved(true)}
                  variant="page"
                />
              </div>
            ) : null}
          </SettingsRow>

          <SettingsRow
            icon={Wallet}
            label="Pricing"
            value={pricingValue}
            expanded={editSection === "pricing"}
            onToggle={() => openSection("pricing")}
          >
            {onboarding ? (
              <OnboardingSummary
                handle={coachField(coach.handle)}
                onboarding={onboarding}
                onChange={setOnboarding}
                onPreviewDraftChange={setSalesPreviewDraft}
                onSaved={() => setSaved(true)}
                variant="pricing"
              />
            ) : (
              <p className="text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
                Finish onboarding to set your coaching price.
              </p>
            )}
          </SettingsRow>

          <SettingsRow
            icon={Landmark}
            label="Payouts"
            value={payoutsRowValue(billing)}
            expanded={editSection === "payouts"}
            onToggle={() => openSection("payouts")}
          >
            <div className="space-y-3">
              <p className="text-[12.5px] leading-snug" style={{ color: DASHBOARD.textMuted }}>
                Connect your Stripe account to receive automatic deposits. Your
                share of each sale is held for 8 days (refund window), then
                transferred to your bank. Once connected, use View earnings
                here for balances and deposit history.
              </p>
              {billing?.ready ? (
                <div className="text-[12.5px]" style={{ color: DASHBOARD.textSecondary }}>
                  <p className="font-semibold" style={{ color: DASHBOARD.text }}>
                    Stripe connected
                  </p>
                  <p className="mt-1">
                    Deposits are active — each payment lands in your account 8
                    days after the customer is charged.{" "}
                    {/* Full reload lets the dashboard hydrate the hidden payouts route. */}
                    {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                    <a
                      href="/coaching/dashboard?view=payouts"
                      className="font-semibold underline-offset-2 hover:underline"
                      style={{ color: DASHBOARD.accentSoft }}
                    >
                      View earnings
                    </a>
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={billingBusy || !payoutsBetaEnabled}
                  onClick={() => void startConnect(Boolean(billing?.connected))}
                  className="rounded-md bg-primary px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {billingBusy
                    ? "Opening Stripe…"
                    : billing?.connected
                      ? "Continue Stripe setup"
                      : "Connect Stripe"}
                </button>
              )}
              {billing && !billing.ready && billing.connected ? (
                <button
                  type="button"
                  disabled={billingBusy}
                  onClick={() => void loadBilling()}
                  className="text-[12.5px] font-semibold underline-offset-2 hover:underline"
                  style={{ color: DASHBOARD.accentSoft }}
                >
                  Refresh status
                </button>
              ) : null}
              <PayoutsBetaWarning />
              {!payoutsBetaEnabled ? (
                <p className="text-[12px] font-medium" style={{ color: DASHBOARD.textMuted }}>
                  {COACHING_PAYOUTS_BETA_MESSAGE}
                </p>
              ) : null}
              {billingError ? (
                <p className="text-[13px] leading-snug text-red-400">
                  {friendlyBillingError(billingError)}
                </p>
              ) : null}
            </div>
          </SettingsRow>

          <SettingsRow
            icon={Users}
            label="Community (2-on-1)"
            value={
              communityCoach
                ? "Manage your coached community pair"
                : "Pair up with another coach to co-run a shared roster"
            }
            expanded={editSection === "community"}
            onToggle={() => openSection("community")}
          >
            {communityCoach ? (
              <CoachCommunityDuoPanel coach={communityCoach} embedded />
            ) : (
              <p className="text-[12.5px] leading-snug" style={{ color: DASHBOARD.textMuted }}>
                Community pairing isn&apos;t set up on this account yet. Reach out to
                support if you want to launch a 2-on-1.
              </p>
            )}
          </SettingsRow>

          <SettingsRow
            icon={Mic}
            label="Voice messages"
            value="Clone your voice so typed messages send as audio"
            expanded={editSection === "voice"}
            onToggle={() => openSection("voice")}
          >
            <CoachVoiceSetupCard />
          </SettingsRow>

          <SettingsRow
            icon={Lock}
            label="Password & security"
            value="Change your sign-in password"
            expanded={editSection === "password"}
            onToggle={() => {
              setPassword("");
              setConfirmPassword("");
              openSection("password");
            }}
          >
            <form onSubmit={submitPassword} className="space-y-3">
              <p className="text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
                Update the password you use to sign in to the coach dashboard.
              </p>
              <label className="block text-xs font-medium text-text-secondary">
                New password
                <input
                  type="password"
                  value={password}
                  onChange={(ev) => setPassword(ev.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>
              <label className="block text-xs font-medium text-text-secondary">
                Confirm new password
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(ev) => setConfirmPassword(ev.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>
              {error && editSection === "password" ? (
                <p className="text-sm text-red-400">{error}</p>
              ) : null}
              {saved && editSection === "password" ? (
                <p className="text-sm text-primary">Password updated.</p>
              ) : null}
              <button
                type="submit"
                disabled={saving || password.length < 6}
                className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
              >
                {saving ? "Updating…" : "Update password"}
              </button>
            </form>
          </SettingsRow>
          </div>
        </section>

        <section className="space-y-2.5">
          <ProfileSectionLabel>Storefront</ProfileSectionLabel>
          <div className="rounded-md border" style={profileSurfaceStyle}>
            <CoachPresaleSettings coachId={coach.id} onSaved={onSaved} embedded />
          </div>
          <div className="rounded-md border" style={profileSurfaceStyle}>
            <CoachWebinarSettings coach={coach} onSaved={onSaved} embedded />
          </div>
        </section>
      </div>

      {/* Live mobile preview */}
      <div className="xl:sticky xl:top-8">
        <CoachingClientPreview input={previewInput} />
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

type PriceBilling = "monthly" | "every" | "yearly" | "bundle";

type PriceTierDraft = {
  id: string;
  name: string;
  dollars: string;
  billing: PriceBilling;
  /** For `every` — charge every N months (e.g. 3). */
  intervalMonths: string;
  /** Weeks for one-time bundles (display + offer_duration). */
  durationWeeks: string;
  /**
   * Which coaching flow redeeming this package unlocks. `high_tier` is the
   * full 1:1 experience (default, unchanged for everything today); `low_tier`
   * routes members into the lighter community flow on mobile.
   */
  tier: CoachingTier;
};

function offerTier(offer: CoachOfferData): CoachingTier {
  return String(offer.tier || "").toLowerCase() === "low_tier"
    ? "low_tier"
    : "high_tier";
}

function offerSlug(offer: CoachOfferData, index: number): string {
  const fromId = (offer.id || offer.type || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const fromName = (offer.name || offer.offer_name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  // Legacy multi-tier drafts all used id "offer" — prefer the plan name so
  // catalog upserts don't collapse onto one row.
  const raw =
    fromId && fromId !== "offer"
      ? fromId
      : fromName || `plan_${index + 1}`;
  return (raw === "offer" ? fromName || `plan_${index + 1}` : raw).slice(0, 80);
}

function offerBilling(offer: CoachOfferData): PriceBilling {
  const model = String(offer.pricing_model || "").toLowerCase();
  if (
    model === "one_time" ||
    model === "once" ||
    model === "bundle" ||
    model === "package"
  ) {
    return "bundle";
  }
  if (model === "yearly" || model === "year") return "yearly";
  if (
    model === "every_n_months" ||
    model === "every" ||
    model === "quarterly" ||
    (typeof offer.billing_interval_count === "number" &&
      offer.billing_interval_count > 1)
  ) {
    return "every";
  }
  return "monthly";
}

function durationWeeksFromOffer(offer: CoachOfferData): string {
  const raw = String(offer.offer_duration || "").trim();
  if (!raw) return "";
  const match = raw.match(/(\d+)/);
  return match?.[1] ?? "";
}

function intervalMonthsFromOffer(offer: CoachOfferData): string {
  const n = offer.billing_interval_count;
  if (typeof n === "number" && n > 1) return String(n);
  const model = String(offer.pricing_model || "").toLowerCase();
  if (model === "quarterly") return "3";
  return "3";
}

function tiersFromOffers(offers: CoachOfferData[]): PriceTierDraft[] {
  const priced = offers.filter((o) => (o.price_cents ?? 0) > 0);
  if (!priced.length) {
    return [
      {
        id: "monthly",
        name: "Monthly coaching",
        dollars: "",
        billing: "monthly",
        intervalMonths: "3",
        durationWeeks: "",
        tier: "high_tier",
      },
    ];
  }
  return priced.map((o, i) => ({
    id: offerSlug(o, i),
    name: (o.name || o.offer_name || `Plan ${i + 1}`).trim() || `Plan ${i + 1}`,
    dollars: o.price_cents ? String(Math.round(o.price_cents / 100)) : "",
    billing: offerBilling(o),
    intervalMonths: intervalMonthsFromOffer(o),
    durationWeeks: durationWeeksFromOffer(o),
    tier: offerTier(o),
  }));
}

function nextTierId(existing: string[], prefix = "plan"): string {
  let n = existing.length + 1;
  while (existing.includes(`${prefix}_${n}`)) n += 1;
  return `${prefix}_${n}`;
}

/**
 * Editable version of the public sales-page fields captured during onboarding.
 * Coaches can change price, promise, who-it's-for, experience badges, etc.
 * inline here (saved via /me/onboarding) instead of re-running the wizard.
 */
export function OnboardingSummary({
  handle,
  onboarding,
  onChange,
  onPreviewDraftChange,
  onSaved,
  variant = "page",
}: {
  handle: string;
  onboarding: CoachOnboardingData;
  onChange: (next: CoachOnboardingData) => void;
  onPreviewDraftChange?: (draft: SalesPagePreviewDraft) => void;
  onSaved?: () => void;
  /** `pricing` = monthly price only; `page` = sales-page copy; `full` = both. */
  variant?: "page" | "pricing" | "full";
}) {
  const pub = onboarding.coach_public_profile ?? undefined;
  const offers =
    onboarding.offers && onboarding.offers.length
      ? onboarding.offers
      : onboarding.coach_offer
        ? [onboarding.coach_offer]
        : [];
  const social = pub?.social_links ?? {};

  const [tiers, setTiers] = useState<PriceTierDraft[]>(() => tiersFromOffers(offers));
  const [promise, setPromise] = useState(
    pub?.one_line_promise || onboarding.one_line_promise || "",
  );
  const [idealClient, setIdealClient] = useState(
    pub?.ideal_client || onboarding.who_you_help || "",
  );
  const [proofLine, setProofLine] = useState(pub?.proof_line || "");
  const [specialties, setSpecialties] = useState<string[]>(
    pub?.training_specialties?.filter(Boolean) ??
      onboarding.specialties?.filter(Boolean) ??
      [],
  );
  const [bestFor, setBestFor] = useState<string[]>(pub?.best_for?.filter(Boolean) ?? []);
  const [certifications, setCertifications] = useState<string[]>(
    pub?.certifications?.filter(Boolean) ?? [],
  );
  const [yearsCoaching, setYearsCoaching] = useState(
    pub?.years_coaching != null ? String(pub.years_coaching) : "",
  );
  const [yearsTraining, setYearsTraining] = useState(
    pub?.years_training != null ? String(pub.years_training) : "",
  );
  const [clientsHelped, setClientsHelped] = useState(
    pub?.clients_helped != null ? String(pub.clients_helped) : "",
  );
  const [instagram, setInstagram] = useState(social.instagram_url ?? "");
  const [tiktok, setTiktok] = useState(social.tiktok_url ?? "");
  const [youtube, setYoutube] = useState(social.youtube_url ?? "");
  const [website, setWebsite] = useState(social.website_url ?? "");
  const [vslUrl, setVslUrl] = useState(pub?.vsl_video_url ?? "");

  const lc = (pub?.landing_copy ?? {}) as LandingCopy;
  const [headline, setHeadline] = useState(lc.headline ?? "");
  const [subcopy, setSubcopy] = useState(
    lc.subcopy || pub?.one_line_promise || onboarding.one_line_promise || "",
  );
  const [ctaLabel, setCtaLabel] = useState(lc.cta_label ?? "");
  const [thenLine, setThenLine] = useState(lc.then_line ?? "");
  const [weekHeading, setWeekHeading] = useState(lc.week_heading ?? "");
  const [weekLines, setWeekLines] = useState(formatBlockLines(lc.week));
  const [featuresHeading, setFeaturesHeading] = useState(lc.features_heading ?? "");
  const [featureLines, setFeatureLines] = useState(formatBlockLines(lc.features));
  const [recordHeading, setRecordHeading] = useState(lc.record_heading ?? "");
  const [recordBullets, setRecordBullets] = useState(
    (lc.record_bullets ?? []).join("\n"),
  );
  const [pricingHeading, setPricingHeading] = useState(lc.pricing_heading ?? "");
  const [pricingIncludes, setPricingIncludes] = useState<string[]>(
    lc.pricing_includes?.filter(Boolean) ?? [],
  );
  const [joinTitle, setJoinTitle] = useState(lc.join_title ?? "");
  const [joinBlurb, setJoinBlurb] = useState(lc.join_blurb ?? "");
  const [faqLines, setFaqLines] = useState(formatFaqLines(lc.faq));
  const [testimonials, setTestimonials] = useState<string[]>(
    (lc.testimonials?.length ? lc.testimonials : pub?.testimonials)?.filter(Boolean) ??
      [],
  );

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanHandle = handle.replace(/^@/, "").trim();

  const numOrNull = (v: string): number | null => {
    const trimmed = v.trim();
    const n = Number(trimmed);
    return trimmed && Number.isFinite(n) ? n : null;
  };
  const trimOrUndef = (v: string) => (v.trim() ? v.trim() : undefined);

  useEffect(() => {
    if (!onPreviewDraftChange) return;
    const draftOffers = tiers
      .map((t, i) => {
        const dollars = numOrNull(t.dollars);
        if (dollars == null || dollars <= 0) return null;
        const months = numOrNull(t.intervalMonths) ?? 3;
        return {
          id: t.id || `plan_${i + 1}`,
          name: t.name.trim() || `Plan ${i + 1}`,
          amount_cents: Math.round(dollars * 100),
          offer_type: t.billing === "bundle" ? ("one_time" as const) : ("subscription" as const),
          billing_interval:
            t.billing === "yearly" ? ("year" as const) : ("month" as const),
          billing_interval_count:
            t.billing === "every" ? Math.max(2, months) : t.billing === "yearly" ? 1 : 1,
          duration_weeks: numOrNull(t.durationWeeks),
        };
      })
      .filter(
        (
          o,
        ): o is {
          id: string;
          name: string;
          amount_cents: number;
          offer_type: "one_time" | "subscription";
          billing_interval: "month" | "year";
          billing_interval_count: number;
          duration_weeks: number | null;
        } => o != null,
      );
    const cheapest = draftOffers.length
      ? Math.min(...draftOffers.map((o) => o.amount_cents))
      : null;
    const landingCopy: LandingCopy = {
      headline: trimOrUndef(headline),
      subcopy: trimOrUndef(subcopy),
      cta_label: trimOrUndef(ctaLabel),
      then_line: trimOrUndef(thenLine),
      week_heading: trimOrUndef(weekHeading),
      week: parseBlockLines(weekLines),
      features_heading: trimOrUndef(featuresHeading),
      features: parseBlockLines(featureLines),
      record_heading: trimOrUndef(recordHeading),
      record_bullets: parsePipeLines(recordBullets),
      pricing_heading: trimOrUndef(pricingHeading),
      pricing_includes: pricingIncludes.map((s) => s.trim()).filter(Boolean),
      join_title: trimOrUndef(joinTitle),
      join_blurb: trimOrUndef(joinBlurb),
      faq: parseFaqLines(faqLines),
      testimonials: testimonials.map((s) => s.trim()).filter(Boolean),
    };
    onPreviewDraftChange({
      promise: subcopy || promise,
      idealClient,
      proofLine,
      specialties,
      bestFor,
      certifications,
      yearsCoaching,
      yearsTraining,
      clientsHelped,
      instagram,
      tiktok,
      youtube,
      website,
      priceCents: cheapest,
      offers: draftOffers,
      vslUrl: vslUrl.trim() || undefined,
      landingCopy,
    });
  }, [
    onPreviewDraftChange,
    promise,
    subcopy,
    idealClient,
    proofLine,
    specialties,
    bestFor,
    certifications,
    yearsCoaching,
    yearsTraining,
    clientsHelped,
    instagram,
    tiktok,
    youtube,
    website,
    tiers,
    headline,
    ctaLabel,
    thenLine,
    weekHeading,
    weekLines,
    featuresHeading,
    featureLines,
    recordHeading,
    recordBullets,
    pricingHeading,
    pricingIncludes,
    joinTitle,
    joinBlurb,
    faqLines,
    testimonials,
    vslUrl,
  ]);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const socialLinks: NonNullable<CoachPublicProfileData["social_links"]> = {};
      if (instagram.trim()) socialLinks.instagram_url = instagram.trim();
      if (tiktok.trim()) socialLinks.tiktok_url = tiktok.trim();
      if (youtube.trim()) socialLinks.youtube_url = youtube.trim();
      if (website.trim()) socialLinks.website_url = website.trim();

      const cleanSpecialties = specialties.map((s) => s.trim()).filter(Boolean);
      const cleanBestFor = bestFor.map((s) => s.trim()).filter(Boolean);
      const cleanCerts = certifications.map((s) => s.trim()).filter(Boolean);

      const landing_copy: LandingCopy = {
        headline: trimOrUndef(headline),
        subcopy: trimOrUndef(subcopy),
        cta_label: trimOrUndef(ctaLabel),
        then_line: trimOrUndef(thenLine),
        week_heading: trimOrUndef(weekHeading),
        week: parseBlockLines(weekLines),
        features_heading: trimOrUndef(featuresHeading),
        features: parseBlockLines(featureLines),
        record_heading: trimOrUndef(recordHeading),
        record_bullets: parsePipeLines(recordBullets),
        pricing_heading: trimOrUndef(pricingHeading),
        pricing_includes: pricingIncludes.map((s) => s.trim()).filter(Boolean),
        join_title: trimOrUndef(joinTitle),
        join_blurb: trimOrUndef(joinBlurb),
        faq: parseFaqLines(faqLines),
        testimonials: testimonials.map((s) => s.trim()).filter(Boolean),
      };
      // Drop empty arrays so defaults still apply on the public page.
      const cleanLanding = Object.fromEntries(
        Object.entries(landing_copy).filter(([, v]) => {
          if (v == null || v === "") return false;
          if (Array.isArray(v) && v.length === 0) return false;
          return true;
        }),
      ) as LandingCopy;

      const nextPub: CoachPublicProfileData = {
        ...(pub ?? {}),
        one_line_promise: trimOrUndef(promise),
        ideal_client: trimOrUndef(idealClient),
        proof_line: trimOrUndef(proofLine),
        training_specialties: cleanSpecialties,
        best_for: cleanBestFor,
        certifications: cleanCerts,
        years_coaching: numOrNull(yearsCoaching),
        years_training: numOrNull(yearsTraining),
        clients_helped: numOrNull(clientsHelped),
        social_links: socialLinks,
        testimonials: testimonials.map((s) => s.trim()).filter(Boolean),
        landing_copy: Object.keys(cleanLanding).length ? cleanLanding : null,
      };
      // Upload sets vslUrl immediately. Omit empty so Save can't wipe a just-uploaded
      // video (server keeps the existing URL). Remove uses DELETE /me/vsl instead.
      if (vslUrl.trim()) {
        nextPub.vsl_video_url = vslUrl.trim();
      } else {
        delete nextPub.vsl_video_url;
      }

      const patch: CoachOnboardingUpdate = {
        coach_public_profile: nextPub,
        one_line_promise: trimOrUndef(promise),
        ideal_client: trimOrUndef(idealClient),
        specialties: cleanSpecialties,
        best_for: cleanBestFor,
      };

      if (showPricing) {
        const bySlug = new Map(
          offers.map((o, i) => [offerSlug(o, i), o] as const),
        );
        const nextOffers: CoachOfferData[] = [];
        const usedSlugs = new Set<string>();
        for (let i = 0; i < tiers.length; i += 1) {
          const tier = tiers[i];
          const dollars = numOrNull(tier.dollars);
          if (dollars == null || dollars <= 0) continue;
          const nameSlug = (tier.name.trim() || `plan_${i + 1}`)
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, "_")
            .replace(/^_+|_+$/g, "")
            .slice(0, 80);
          let slug =
            (tier.id && tier.id !== "offer"
              ? tier.id
              : nameSlug || `plan_${i + 1}`
            )
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9_-]+/g, "_") || `plan_${i + 1}`;
          // Avoid collapsing every tier onto the legacy "offer" slug.
          if (slug === "offer") {
            slug = nameSlug || `plan_${i + 1}`;
          }
          if (usedSlugs.has(slug)) {
            let n = 2;
            while (usedSlugs.has(`${slug}_${n}`)) n += 1;
            slug = `${slug}_${n}`;
          }
          usedSlugs.add(slug);
          const prev = bySlug.get(slug) ?? bySlug.get(tier.id) ?? {};
          const weeks = numOrNull(tier.durationWeeks);
          const months = Math.max(2, numOrNull(tier.intervalMonths) ?? 3);
          const pricingModel =
            tier.billing === "bundle"
              ? "one_time"
              : tier.billing === "yearly"
                ? "yearly"
                : tier.billing === "every"
                  ? "every_n_months"
                  : "monthly";
          nextOffers.push({
            ...prev,
            id: slug,
            name: tier.name.trim() || `Plan ${nextOffers.length + 1}`,
            pricing_model: pricingModel,
            billing_interval_count: tier.billing === "every" ? months : 1,
            offer_duration:
              tier.billing === "bundle" && weeks != null && weeks > 0
                ? `${weeks} weeks`
                : "",
            price_cents: Math.round(dollars * 100),
            publish_status: "published",
            tier: tier.tier,
          });
        }
        if (!nextOffers.length) {
          setError("Add at least one price or bundle.");
          setSaving(false);
          return;
        }
        patch.offers = nextOffers;
        patch.offer_price_cents = nextOffers[0]?.price_cents;
      }

      const res = await saveCoachOnboarding(patch);
      onChange(res.onboarding);
      const savedOffers =
        res.onboarding.offers && res.onboarding.offers.length
          ? res.onboarding.offers
          : res.onboarding.coach_offer
            ? [res.onboarding.coach_offer]
            : [];
      if (showPricing) {
        setTiers(tiersFromOffers(savedOffers));
        // Ensure the public catalog matches drafts (legacy "offer" slug used to
        // collapse every tier onto one row — re-publish after save).
        try {
          const published = await publishCoachBillingOffers();
          const expected = savedOffers.filter((o) => (o.price_cents ?? 0) > 0).length;
          if (expected > 0 && published.count < expected) {
            setError(
              `Saved drafts, but only ${published.count} of ${expected} plans are live on your page. Try Save price again.`,
            );
          }
        } catch (publishErr) {
          setError(
            publishErr instanceof Error
              ? publishErr.message
              : "Saved drafts, but couldn't publish prices to your landing page.",
          );
        }
      }
      setSaved(true);
      onSaved?.();
      window.setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your sales page.");
    } finally {
      setSaving(false);
    }
  };

  const showPricing = variant === "pricing" || variant === "full";
  const showPage = variant === "page" || variant === "full";

  const updateTier = (index: number, patch: Partial<PriceTierDraft>) => {
    setTiers((prev) => prev.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  };

  return (
    <section className={variant === "pricing" ? undefined : "space-y-1"}>
      {showPage ? (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-text-primary">Landing page</h2>
          {cleanHandle && variant !== "full" ? (
            <a
              href={`/${cleanHandle}`}
              target="_blank"
              rel="noreferrer noopener"
              className="text-[12px] font-medium text-primary hover:underline"
            >
              View page
            </a>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-5">
        {showPage ? (
          <VslUploadCard
            vslUrl={vslUrl}
            onUploaded={(url, profile) => {
              setVslUrl(url);
              onChange({
                ...onboarding,
                coach_public_profile: {
                  ...(onboarding.coach_public_profile ?? {}),
                  ...profile,
                  vsl_video_url: url,
                },
              });
            }}
            onCleared={(profile) => {
              setVslUrl("");
              onChange({
                ...onboarding,
                coach_public_profile: {
                  ...(onboarding.coach_public_profile ?? {}),
                  ...profile,
                  vsl_video_url: null,
                },
              });
            }}
          />
        ) : null}

        {showPricing ? (
          <Field label="Plans & bundles">
            <div className="space-y-3">
              {tiers.map((tier, index) => {
                const priceSuffix =
                  tier.billing === "bundle"
                    ? "once"
                    : tier.billing === "yearly"
                      ? "/ year"
                      : tier.billing === "every"
                        ? null
                        : "/ month";
                return (
                  <div
                    key={tier.id}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5 sm:p-4"
                  >
                    <div className="flex items-center gap-2">
                      <div
                        className="flex min-w-0 flex-1 rounded-lg bg-black/30 p-0.5"
                        role="group"
                        aria-label="Billing type"
                      >
                        {(
                          [
                            { key: "monthly", label: "Monthly" },
                            { key: "every", label: "Bundle" },
                            { key: "yearly", label: "Yearly" },
                            { key: "bundle", label: "One-time" },
                          ] as const
                        ).map((opt) => {
                          const active = tier.billing === opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              onClick={() =>
                                updateTier(index, {
                                  billing: opt.key,
                                  intervalMonths:
                                    opt.key === "every"
                                      ? tier.intervalMonths || "3"
                                      : tier.intervalMonths,
                                })
                              }
                              className="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-[11.5px] font-semibold transition"
                              style={{
                                background: active ? "rgba(255,90,20,0.16)" : "transparent",
                                color: active ? "#ff8a4c" : "var(--text-muted)",
                              }}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      {tiers.length > 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setTiers((prev) => prev.filter((_, i) => i !== index))
                          }
                          aria-label="Remove plan"
                          className="shrink-0 rounded-lg p-2 text-text-muted transition hover:bg-white/5 hover:text-red-400"
                        >
                          <Trash2 size={15} />
                        </button>
                      ) : null}
                    </div>

                    <div className="mt-3">
                      <div
                        className="flex rounded-lg bg-black/30 p-0.5"
                        role="group"
                        aria-label="Coaching tier"
                      >
                        {(
                          [
                            {
                              key: "high_tier",
                              label: "High tier",
                              hint: "Full 1:1 coaching",
                            },
                            {
                              key: "low_tier",
                              label: "Low tier",
                              hint: "Self-serve community",
                            },
                          ] as const
                        ).map((opt) => {
                          const active = tier.tier === opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              onClick={() => updateTier(index, { tier: opt.key })}
                              title={opt.hint}
                              className="flex-1 rounded-md px-2 py-1.5 text-[11.5px] font-semibold transition"
                              style={{
                                background: active
                                  ? "rgba(255,90,20,0.16)"
                                  : "transparent",
                                color: active ? "#ff8a4c" : "var(--text-muted)",
                              }}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-1.5 text-[11px] leading-snug text-text-muted">
                        {tier.tier === "low_tier"
                          ? "Access codes for this plan open the lighter community flow."
                          : "Access codes for this plan open the full 1:1 coaching flow."}
                      </p>
                    </div>

                    <input
                      value={tier.name}
                      onChange={(e) => updateTier(index, { name: e.target.value })}
                      placeholder="Coaching Community"
                      className="mt-3 w-full border-0 border-b border-white/[0.08] bg-transparent px-0 py-2 text-[14px] font-semibold text-text-primary outline-none placeholder:text-text-muted/45 focus:border-primary/50"
                    />

                    <div className="mt-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-2">
                      <div className="flex items-baseline gap-1">
                        <span
                          className="text-lg font-bold text-primary"
                          style={{ fontFamily: "var(--font-display)" }}
                        >
                          $
                        </span>
                        <input
                          value={tier.dollars}
                          onChange={(e) =>
                            updateTier(index, {
                              dollars: e.target.value.replace(/[^0-9.]/g, ""),
                            })
                          }
                          inputMode="decimal"
                          placeholder={tier.billing === "bundle" ? "499" : "249"}
                          className="w-[5.5rem] bg-transparent text-2xl font-bold leading-none tracking-tight text-text-primary outline-none placeholder:text-text-muted/35"
                          style={{ fontFamily: "var(--font-display)" }}
                        />
                        {priceSuffix ? (
                          <span className="text-[13px] font-medium text-text-muted">
                            {priceSuffix}
                          </span>
                        ) : null}
                      </div>

                      {tier.billing === "every" ? (
                        <div className="flex items-center gap-1.5 text-[13px] text-text-muted">
                          <span>every</span>
                          <input
                            value={tier.intervalMonths}
                            onChange={(e) =>
                              updateTier(index, {
                                intervalMonths: e.target.value.replace(/[^0-9]/g, ""),
                              })
                            }
                            inputMode="numeric"
                            placeholder="3"
                            aria-label="Billing interval in months"
                            className="w-10 rounded-md border border-white/10 bg-black/25 px-1.5 py-1 text-center text-[13px] font-semibold text-text-primary outline-none focus:border-primary/40"
                          />
                          <span>months</span>
                        </div>
                      ) : null}

                      {tier.billing === "bundle" ? (
                        <div className="flex items-center gap-1.5 text-[13px] text-text-muted">
                          <span>·</span>
                          <input
                            value={tier.durationWeeks}
                            onChange={(e) =>
                              updateTier(index, {
                                durationWeeks: e.target.value.replace(/[^0-9]/g, ""),
                              })
                            }
                            inputMode="numeric"
                            placeholder="8"
                            aria-label="Program length in weeks"
                            className="w-10 rounded-md border border-white/10 bg-black/25 px-1.5 py-1 text-center text-[13px] font-semibold text-text-primary outline-none focus:border-primary/40"
                          />
                          <span>weeks</span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
              {tiers.length < 5 ? (
                <button
                  type="button"
                  onClick={() =>
                    setTiers((prev) => [
                      ...prev,
                      {
                        id: nextTierId(prev.map((t) => t.id), "plan"),
                        name: "",
                        dollars: "",
                        billing: "monthly",
                        intervalMonths: "3",
                        durationWeeks: "",
                        tier: "high_tier",
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary transition hover:text-primary-bright"
                >
                  <Plus size={15} />
                  Add plan
                </button>
              ) : null}
            </div>
          </Field>
        ) : null}

        {showPage ? (
          <>
            <Field label="Headline">
              <textarea
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                rows={2}
                placeholder="{firstName} on your plan, {pricePhrase}."
                className={inputCls}
              />
            </Field>

            <Field label="Subcopy">
              <input
                value={subcopy}
                onChange={(e) => {
                  setSubcopy(e.target.value);
                  setPromise(e.target.value);
                }}
                placeholder="I'm going to get you aesthetic."
                maxLength={160}
                className={inputCls}
              />
            </Field>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field label="Button">
                <input
                  value={ctaLabel}
                  onChange={(e) => setCtaLabel(e.target.value)}
                  placeholder="Join now"
                  className={inputCls}
                />
              </Field>
              <Field label="Under button">
                <input
                  value={thenLine}
                  onChange={(e) => setThenLine(e.target.value)}
                  placeholder="Then {fullMonthly}/mo. Cancel anytime."
                  className={inputCls}
                />
              </Field>
            </div>

            <LandingMore label="About you">
              <Field label="Who it's for">
                <input
                  value={idealClient}
                  onChange={(e) => setIdealClient(e.target.value)}
                  placeholder="Intermediate lifters who want to add size."
                  className={inputCls}
                />
              </Field>
              <Field label="Proof">
                <input
                  value={proofLine}
                  onChange={(e) => setProofLine(e.target.value)}
                  placeholder="Helped 50+ lifters add 20lbs to their bench."
                  className={inputCls}
                />
              </Field>
              <Field label="Best for">
                <TagInput
                  items={bestFor}
                  onChange={setBestFor}
                  placeholder="Intermediate lifters"
                />
              </Field>
              <Field label="Specialties">
                <TagInput
                  items={specialties}
                  onChange={setSpecialties}
                  placeholder="Hypertrophy"
                />
              </Field>
              <Field label="Experience">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="text-[12px] text-text-muted">
                    Years coaching
                    <input
                      value={yearsCoaching}
                      onChange={(e) =>
                        setYearsCoaching(e.target.value.replace(/[^0-9]/g, ""))
                      }
                      inputMode="numeric"
                      placeholder="2"
                      className={`${inputCls} mt-1`}
                    />
                  </label>
                  <label className="text-[12px] text-text-muted">
                    Years training
                    <input
                      value={yearsTraining}
                      onChange={(e) =>
                        setYearsTraining(e.target.value.replace(/[^0-9]/g, ""))
                      }
                      inputMode="numeric"
                      placeholder="10"
                      className={`${inputCls} mt-1`}
                    />
                  </label>
                  <label className="text-[12px] text-text-muted">
                    Clients helped
                    <input
                      value={clientsHelped}
                      onChange={(e) =>
                        setClientsHelped(e.target.value.replace(/[^0-9]/g, ""))
                      }
                      inputMode="numeric"
                      placeholder="25"
                      className={`${inputCls} mt-1`}
                    />
                  </label>
                </div>
              </Field>
              <Field label="Certifications">
                <TagInput
                  items={certifications}
                  onChange={setCertifications}
                  placeholder="NASM CPT"
                />
              </Field>
              <Field label="Links">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    value={instagram}
                    onChange={(e) => setInstagram(e.target.value)}
                    placeholder="Instagram"
                    className={inputCls}
                  />
                  <input
                    value={tiktok}
                    onChange={(e) => setTiktok(e.target.value)}
                    placeholder="TikTok"
                    className={inputCls}
                  />
                  <input
                    value={youtube}
                    onChange={(e) => setYoutube(e.target.value)}
                    placeholder="YouTube"
                    className={inputCls}
                  />
                  <input
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="Website"
                    className={inputCls}
                  />
                </div>
              </Field>
            </LandingMore>

            <LandingMore label="Rest of the page">
              <Field label="Week heading">
                <input
                  value={weekHeading}
                  onChange={(e) => setWeekHeading(e.target.value)}
                  placeholder="You train. The plan keeps up."
                  className={inputCls}
                />
              </Field>
              <Field label="Week cards">
                <textarea
                  value={weekLines}
                  onChange={(e) => setWeekLines(e.target.value)}
                  rows={4}
                  placeholder={"Day 1 | Start in minutes | Pay, open FitFo…"}
                  className={inputCls}
                />
              </Field>
              <Field label="Features heading">
                <input
                  value={featuresHeading}
                  onChange={(e) => setFeaturesHeading(e.target.value)}
                  placeholder="Plain answers, feature by feature."
                  className={inputCls}
                />
              </Field>
              <Field label="Features">
                <textarea
                  value={featureLines}
                  onChange={(e) => setFeatureLines(e.target.value)}
                  rows={4}
                  placeholder={"Onboarding | {firstName} reviews your schedule…"}
                  className={inputCls}
                />
              </Field>
              <Field label="On-record heading">
                <input
                  value={recordHeading}
                  onChange={(e) => setRecordHeading(e.target.value)}
                  placeholder="{firstName} actually sees your week."
                  className={inputCls}
                />
              </Field>
              <Field label="On-record bullets">
                <textarea
                  value={recordBullets}
                  onChange={(e) => setRecordBullets(e.target.value)}
                  rows={3}
                  placeholder={"{firstName} reads your intake and approves your plan."}
                  className={inputCls}
                />
              </Field>
              <Field label="Pricing heading">
                <input
                  value={pricingHeading}
                  onChange={(e) => setPricingHeading(e.target.value)}
                  placeholder="Everything included. One price."
                  className={inputCls}
                />
              </Field>
              <Field label="Pricing includes">
                <TagInput
                  items={pricingIncludes}
                  onChange={setPricingIncludes}
                  placeholder="Plan approved by your coach"
                />
              </Field>
              <Field label="Join title">
                <input
                  value={joinTitle}
                  onChange={(e) => setJoinTitle(e.target.value)}
                  placeholder="Join {firstName}."
                  className={inputCls}
                />
              </Field>
              <Field label="Join blurb">
                <input
                  value={joinBlurb}
                  onChange={(e) => setJoinBlurb(e.target.value)}
                  placeholder="Pay today. Get your code. Start in FitFo."
                  className={inputCls}
                />
              </Field>
              <Field label="Testimonials">
                <TagInput
                  items={testimonials}
                  onChange={setTestimonials}
                  placeholder="Best coaching I've had"
                />
              </Field>
              <Field label="FAQ">
                <textarea
                  value={faqLines}
                  onChange={(e) => setFaqLines(e.target.value)}
                  rows={4}
                  placeholder={"Who builds my plan? | {firstName}."}
                  className={inputCls}
                />
              </Field>
            </LandingMore>
          </>
        ) : null}

        {error ? <p className="text-sm text-red-400">{error}</p> : null}

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-60"
          >
            {saving
              ? "Saving…"
              : variant === "pricing"
                ? "Save price"
                : variant === "full"
                  ? "Save offer & landing"
                  : "Save landing page"}
          </button>
          {saved ? <span className="text-sm text-primary">Saved</span> : null}
        </div>
      </div>
    </section>
  );
}

function launchDateInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  // Accept date-only or full ISO; date inputs want YYYY-MM-DD.
  const day = String(iso).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
}

function webinarDateTimeInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}`;
}

function webinarDateTimeToIso(localValue: string): string {
  const trimmed = localValue.trim();
  if (!trimmed) return "";
  const t = new Date(trimmed);
  if (Number.isNaN(t.getTime())) return "";
  return t.toISOString();
}

function webinarPublicUrl(handle: string | null | undefined): string | null {
  const clean = (handle || "").trim().replace(/^@/, "");
  if (!clean) return null;
  return `${SITE_URL.replace(/\/$/, "")}/${clean}/webinar`;
}

/** Self-serve live-stream RSVP landing: fitfo.app/<handle>/webinar. */
function CoachWebinarSettings({
  coach,
  onSaved,
  embedded = false,
}: {
  coach: ProfileCoach;
  onSaved: (updated: CoachProfile) => void;
  embedded?: boolean;
}) {
  const [title, setTitle] = useState(coach.webinar_title || "");
  const [description, setDescription] = useState(coach.webinar_description || "");
  const [startsAt, setStartsAt] = useState(
    webinarDateTimeInputValue(coach.webinar_starts_at),
  );
  const [location, setLocation] = useState(coach.webinar_location || "");
  const [ctaLabel, setCtaLabel] = useState(coach.webinar_cta_label || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  /** Left brand panel on fitfo.app/<handle>/webinar from storefront public profile. */
  const [pageProfile, setPageProfile] = useState<{
    name: string;
    motto: string | null;
    photoUrl: string | null;
  } | null>(null);
  const hydratedFromLiveRef = useRef(false);

  useEffect(() => {
    setTitle(coach.webinar_title || "");
    setDescription(coach.webinar_description || "");
    setStartsAt(webinarDateTimeInputValue(coach.webinar_starts_at));
    setLocation(coach.webinar_location || "");
    setCtaLabel(coach.webinar_cta_label || "");
    hydratedFromLiveRef.current = false;
  }, [coach]);

  // Keep DB flag on for older clients / sticky links that still check it.
  useEffect(() => {
    if (coach.webinar_enabled) return;
    let cancelled = false;
    void updateCoachProfile({ webinar_enabled: true })
      .then((updated) => {
        if (!cancelled) onSaved(updated);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [coach.webinar_enabled, onSaved]);

  // Pull what fans actually see: left profile (photo/name/promise) + any live
  // event fields (including announced-call date when webinar_starts_at is empty).
  useEffect(() => {
    const handle = (coach.handle || "").trim().replace(/^@/, "");
    if (!handle) {
      setPageProfile(null);
      return;
    }
    let cancelled = false;
    void fetchStorefront(handle)
      .then((store) => {
        if (cancelled || !store) return;
        const profile = store.public_profile || {};
        setPageProfile({
          name:
            (profile.display_name || store.brand_name || store.name || handle).trim() ||
            handle,
          motto: (profile.one_line_promise || profile.primary_result || "").trim() || null,
          photoUrl: profile.profile_photo_url || store.share_photo_url || null,
        });
        const live = store.webinar;
        if (!live || hydratedFromLiveRef.current) return;
        hydratedFromLiveRef.current = true;
        // Prefill empty editor fields from the public page so Date & time matches
        // what fans see (announced call fallback) instead of looking disconnected.
        if (!(coach.webinar_title || "").trim() && (live.title || "").trim()) {
          setTitle(String(live.title));
        }
        if (!(coach.webinar_description || "").trim() && (live.description || "").trim()) {
          setDescription(String(live.description));
        }
        if (!(coach.webinar_starts_at || "").trim() && live.starts_at) {
          setStartsAt(webinarDateTimeInputValue(live.starts_at));
        }
        if (!(coach.webinar_location || "").trim() && (live.location || "").trim()) {
          setLocation(String(live.location));
        }
        if (!(coach.webinar_cta_label || "").trim() && (live.cta_label || "").trim()) {
          setCtaLabel(String(live.cta_label));
        }
      })
      .catch(() => {
        if (!cancelled) setPageProfile(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    coach.handle,
    coach.webinar_title,
    coach.webinar_description,
    coach.webinar_starts_at,
    coach.webinar_location,
    coach.webinar_cta_label,
  ]);

  const publicUrl = webinarPublicUrl(coach.handle);
  const displayUrl = publicUrl
    ? publicUrl.replace(/^https?:\/\//, "").replace(/^www\./, "")
    : null;

  const dirty =
    title !== (coach.webinar_title || "") ||
    description !== (coach.webinar_description || "") ||
    startsAt !== webinarDateTimeInputValue(coach.webinar_starts_at) ||
    location !== (coach.webinar_location || "") ||
    ctaLabel !== (coach.webinar_cta_label || "");

  const save = async (patch: {
    webinar_title?: string;
    webinar_description?: string;
    webinar_starts_at?: string;
    webinar_location?: string;
    webinar_cta_label?: string;
  }) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await updateCoachProfile({
        webinar_enabled: true,
        ...patch,
      });
      onSaved(updated);
      setTitle(updated.webinar_title || "");
      setDescription(updated.webinar_description || "");
      setStartsAt(webinarDateTimeInputValue(updated.webinar_starts_at));
      setLocation(updated.webinar_location || "");
      setCtaLabel(updated.webinar_cta_label || "");
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1600);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update live page.");
    } finally {
      setBusy(false);
    }
  };

  const savePageDetails = () =>
    void save({
      webinar_title: title,
      webinar_description: description,
      webinar_starts_at: webinarDateTimeToIso(startsAt),
      webinar_location: location,
      webinar_cta_label: ctaLabel,
    });

  const copyLink = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy your live link:", publicUrl);
    }
  };

  const fieldCls =
    "mt-1 w-full rounded-md border px-3 py-2.5 text-[13.5px] outline-none transition focus:border-primary disabled:opacity-50";
  const fieldStyle = {
    borderColor: DASHBOARD.borderStrong,
    background: "transparent",
    color: DASHBOARD.text,
  } as const;
  const labelStyle = { color: DASHBOARD.textSecondary } as const;

  return (
    <details
      open
      className={`group${embedded ? "" : " overflow-hidden rounded-md border"}`}
      style={
        embedded
          ? undefined
          : {
              borderColor: DASHBOARD.border,
              background: DASHBOARD.card,
            }
      }
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-start gap-3 px-4 py-3.5 [&::-webkit-details-marker]:hidden">
        <Video size={16} className="mt-0.5 shrink-0" style={{ color: DASHBOARD.textMuted }} />
        <div className="min-w-0 flex-1">
          <h3 className="text-[13.5px] font-semibold" style={{ color: DASHBOARD.text }}>
            Live RSVP page
          </h3>
          <p
            className="mt-1 max-w-md text-[12.5px] leading-snug"
            style={{ color: DASHBOARD.textMuted }}
          >
            Always live. Put the link in your bio. Fans RSVP with their phone.
          </p>
        </div>
        <ChevronDown
          size={16}
          className="mt-0.5 shrink-0 transition group-open:rotate-180"
          style={{ color: DASHBOARD.textMuted }}
        />
      </summary>

      <div
        className="space-y-5 border-t px-4 py-4"
        style={{ borderColor: DASHBOARD.border }}
      >
          {publicUrl && displayUrl ? (
            <div>
              <p className="text-[12.5px] font-medium" style={labelStyle}>
                1. Put this in your bio
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <p
                  className="min-w-0 truncate text-[13.5px] font-semibold"
                  style={{ color: DASHBOARD.text }}
                  title={displayUrl}
                >
                  {displayUrl}
                </p>
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="inline-flex items-center gap-1 text-[12.5px] font-semibold transition hover:opacity-80"
                  style={{ color: DASHBOARD.accentSoft }}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12.5px] font-semibold transition hover:opacity-80"
                  style={{ color: DASHBOARD.textSecondary }}
                >
                  <ExternalLink size={13} />
                  Preview
                </a>
              </div>
            </div>
          ) : (
            <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
              Set a handle on your coaching page first. Then you&apos;ll get a live link here.
            </p>
          )}

          <div className="space-y-3.5">
            <p className="text-[12.5px] font-medium" style={labelStyle}>
              2. What fans see on the page
            </p>

            {pageProfile ? (
              <div
                className="flex items-center gap-3 rounded-md border px-3 py-3"
                style={{ borderColor: DASHBOARD.border, background: DASHBOARD.elevated }}
              >
                {pageProfile.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={pageProfile.photoUrl}
                    alt=""
                    className="h-12 w-12 shrink-0 rounded-full object-cover ring-1 ring-white/10"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[13px] font-bold"
                    style={{ background: DASHBOARD.card, color: DASHBOARD.accent }}
                  >
                    {initialsFrom(pageProfile.name)}
                  </div>
                )}
                <div className="min-w-0">
                  <p
                    className="text-[11px] font-bold uppercase tracking-[0.14em]"
                    style={{ color: DASHBOARD.textMuted }}
                  >
                    Left profile (from your storefront)
                  </p>
                  <p
                    className="mt-0.5 truncate text-[14px] font-semibold"
                    style={{ color: DASHBOARD.text }}
                  >
                    {pageProfile.name}
                  </p>
                  {pageProfile.motto ? (
                    <p
                      className="mt-0.5 truncate text-[12.5px]"
                      style={{ color: DASHBOARD.textSecondary }}
                    >
                      {pageProfile.motto}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-[12px]" style={{ color: DASHBOARD.textMuted }}>
                      Set your promise on the sales page to show here.
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            <label className="block">
              <span className="text-[12.5px]" style={labelStyle}>
                Event name
              </span>
              <input
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Live Q&A this Thursday"
                className={fieldCls}
                style={fieldStyle}
              />
            </label>

            <label className="block">
              <span className="text-[12.5px]" style={labelStyle}>
                Date &amp; time
              </span>
              <input
                type="datetime-local"
                value={startsAt}
                disabled={busy}
                onChange={(e) => setStartsAt(e.target.value)}
                className={fieldCls}
                style={{ ...fieldStyle, colorScheme: "dark" }}
              />
            </label>

            <label className="block">
              <span className="text-[12.5px]" style={labelStyle}>
                Short description
              </span>
              <textarea
                value={description}
                disabled={busy}
                rows={2}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What you’ll cover…"
                className={`${fieldCls} resize-y`}
                style={fieldStyle}
              />
            </label>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-[12.5px] font-semibold transition hover:opacity-80"
              style={{ color: DASHBOARD.textMuted }}
            >
              {showAdvanced ? "Hide extras" : "Location & button text (optional)"}
            </button>
            {showAdvanced ? (
              <div className="mt-3 space-y-3.5">
                <label className="block">
                  <span className="text-[12.5px]" style={labelStyle}>
                    Where it happens
                  </span>
                  <input
                    value={location}
                    disabled={busy}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="In the FitFo app"
                    className={fieldCls}
                    style={fieldStyle}
                  />
                </label>
                <label className="block">
                  <span className="text-[12.5px]" style={labelStyle}>
                    RSVP button text
                  </span>
                  <input
                    value={ctaLabel}
                    disabled={busy}
                    onChange={(e) => setCtaLabel(e.target.value)}
                    placeholder="Save my spot"
                    className={fieldCls}
                    style={fieldStyle}
                  />
                </label>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy || !dirty}
              onClick={savePageDetails}
              className="rounded-md bg-primary px-4 py-2 text-[13px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-40"
            >
              {busy ? "Saving…" : "Save page"}
            </button>
            {savedFlash && !dirty ? (
              <span className="text-[12.5px]" style={{ color: DASHBOARD.green }}>
                Saved
              </span>
            ) : null}
          </div>
      </div>

      {error ? (
        <p className="px-4 pb-4 text-[13px] text-red-400">{error}</p>
      ) : null}
    </details>
  );
}

/** Self-serve storefront mode: live checkout vs presale interest / card reserve. */
function CoachPresaleSettings({
  coachId,
  onSaved,
  embedded = false,
}: {
  coachId: string;
  onSaved: (updated: CoachProfile) => void;
  embedded?: boolean;
}) {
  const [data, setData] = useState<MyPresale | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [launchDate, setLaunchDate] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchMyPresale();
      setData(next);
      setLaunchDate(launchDateInputValue(next.launch_at));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load presale settings.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [coachId, load]);

  const save = async (patch: { presale_enabled?: boolean; launch_at?: string }) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await updateCoachProfile(patch);
      onSaved(updated);
      setData((prev) =>
        prev
          ? {
              ...prev,
              presale_enabled: Boolean(updated.presale_enabled),
              launch_at: updated.launch_at ?? null,
            }
          : prev,
      );
      if (patch.launch_at !== undefined) {
        setLaunchDate(launchDateInputValue(patch.launch_at || null));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update presale.");
    } finally {
      setBusy(false);
    }
  };

  const enabled = Boolean(data?.presale_enabled);

  return (
    <section
      className={embedded ? "px-4 py-3.5" : "rounded-md border px-4 py-3.5"}
      style={
        embedded
          ? undefined
          : { borderColor: DASHBOARD.border, background: DASHBOARD.card }
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Megaphone size={16} className="mt-0.5 shrink-0" style={{ color: DASHBOARD.textMuted }} />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
              Storefront mode
            </p>
            <h3 className="mt-0.5 text-[13.5px] font-semibold" style={{ color: DASHBOARD.text }}>
              Presale
            </h3>
            <p className="mt-1 text-[12.5px] leading-snug" style={{ color: DASHBOARD.textMuted }}>
              {enabled
                ? "Your page collects interest (or card-on-file) instead of charging full price today."
                : "Turn on to collect waitlist / card-reserve signups before you go live."}
            </p>
            {loading ? (
              <p className="mt-2 text-[12px] text-text-muted">Loading…</p>
            ) : data ? (
              <p className="mt-2 text-[12px] text-text-muted">
                {data.total} signup{data.total === 1 ? "" : "s"}
                {data.notified ? ` · ${data.notified} notified` : ""}
              </p>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={busy || loading || !data}
          onClick={() => void save({ presale_enabled: !enabled })}
          className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${
            enabled ? "bg-primary" : "bg-surface-muted"
          }`}
          style={!enabled ? { background: DASHBOARD.elevated, border: `1px solid ${DASHBOARD.border}` } : undefined}
        >
          <span
            className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${
              enabled ? "left-5" : "left-0.5"
            }`}
          />
        </button>
      </div>

      {enabled ? (
        <div className="mt-4 space-y-3 border-t border-border-soft pt-4">
          <div>
            <p
              className="text-[11px] font-semibold uppercase tracking-[0.12em]"
              style={{ color: DASHBOARD.textMuted }}
            >
              How people join
            </p>
            <p className="mt-1 text-[12.5px] leading-snug" style={{ color: DASHBOARD.textMuted }}>
              Choose interest-only, or save cards now and charge on launch day.
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy}
              aria-pressed={!launchDate}
              onClick={() => {
                if (!launchDate) return;
                setLaunchDate("");
                void save({ launch_at: "" });
              }}
              className="rounded-xl border px-3.5 py-3 text-left transition disabled:opacity-50"
              style={{
                borderColor: !launchDate ? DASHBOARD.accent : DASHBOARD.border,
                background: !launchDate ? DASHBOARD.accentMutedBg : DASHBOARD.elevated,
              }}
            >
              <span className="flex items-center gap-2">
                <Phone
                  size={15}
                  style={{ color: !launchDate ? DASHBOARD.accentSoft : DASHBOARD.textMuted }}
                />
                <span
                  className="text-[13px] font-semibold"
                  style={{ color: DASHBOARD.text }}
                >
                  Phone waitlist
                </span>
              </span>
              <span
                className="mt-1.5 block text-[11.5px] leading-snug"
                style={{ color: DASHBOARD.textMuted }}
              >
                Collect name + phone. No card until you go live.
              </span>
            </button>

            <button
              type="button"
              disabled={busy}
              aria-pressed={Boolean(launchDate)}
              onClick={() => {
                if (launchDate) return;
                const el = document.getElementById(
                  "coach-presale-charge-date",
                ) as HTMLInputElement | null;
                el?.showPicker?.();
                el?.focus();
              }}
              className="rounded-xl border px-3.5 py-3 text-left transition disabled:opacity-50"
              style={{
                borderColor: launchDate ? DASHBOARD.accent : DASHBOARD.border,
                background: launchDate ? DASHBOARD.accentMutedBg : DASHBOARD.elevated,
              }}
            >
              <span className="flex items-center gap-2">
                <CalendarDays
                  size={15}
                  style={{ color: launchDate ? DASHBOARD.accentSoft : DASHBOARD.textMuted }}
                />
                <span
                  className="text-[13px] font-semibold"
                  style={{ color: DASHBOARD.text }}
                >
                  Card reserve
                </span>
              </span>
              <span
                className="mt-1.5 block text-[11.5px] leading-snug"
                style={{ color: DASHBOARD.textMuted }}
              >
                Save a card now. Charge automatically on the date below.
              </span>
            </button>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3"
            style={{
              borderColor: launchDate ? DASHBOARD.borderStrong : DASHBOARD.border,
              background: DASHBOARD.elevated,
              opacity: launchDate ? 1 : 0.72,
            }}
          >
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium" style={{ color: DASHBOARD.text }}>
                Charge on
              </p>
              <p className="mt-0.5 text-[11.5px]" style={{ color: DASHBOARD.textMuted }}>
                {launchDate
                  ? "Cards on file will be charged this day."
                  : "Pick a date to switch into card reserve."}
              </p>
            </div>
            <label className="relative shrink-0">
              <span className="sr-only">Charge date</span>
              <input
                id="coach-presale-charge-date"
                type="date"
                value={launchDate}
                disabled={busy}
                onChange={(e) => {
                  const next = e.target.value;
                  setLaunchDate(next);
                  const prev = launchDateInputValue(data?.launch_at);
                  if (next === prev) return;
                  void save({ launch_at: next || "" });
                }}
                className="rounded-lg border px-3 py-2 text-[13px] outline-none transition focus:border-primary disabled:opacity-50"
                style={{
                  borderColor: DASHBOARD.borderStrong,
                  background: DASHBOARD.card,
                  color: DASHBOARD.text,
                  colorScheme: "dark",
                }}
              />
            </label>
          </div>
        </div>
      ) : null}

      {error ? <p className="mt-3 text-[13px] text-red-400">{error}</p> : null}
    </section>
  );
}
