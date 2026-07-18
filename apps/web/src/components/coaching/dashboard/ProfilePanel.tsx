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
  Copy,
  ExternalLink,
  Landmark,
  Lock,
  Megaphone,
  Phone,
  Store,
  Users,
  Video,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { AvatarCropper } from "../AvatarCropper";
import { CoachShareLink } from "../CoachShareLink";
import { CoachCommunityDuoPanel, type DuoPanelCoach } from "../CoachCommunityDuoPanel";
import {
  CoachingClientPreview,
  buildCoachSettingsPreviewInput,
  type SalesPagePreviewDraft,
} from "../CoachingClientPreview";
import { Field, TagInput, inputCls } from "../coachOnboardingUi";
import {
  clearCoachVsl,
  fetchCoachBilling,
  fetchCoachOnboarding,
  fetchMyPresale,
  refreshCoachBillingConnect,
  saveCoachOnboarding,
  startCoachBillingConnect,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  uploadCoachVsl,
  type CoachBillingStatus,
  type CoachOnboarding as CoachOnboardingData,
  type CoachOnboardingUpdate,
  type CohortStats,
  type CoachProfile,
  type CoachPublicProfileData,
  type LinkedCreatorProfile,
  type MyPresale,
} from "@/lib/coachingApi";
import { normalizeImageFile } from "@/lib/normalizeImageFile";
import { SITE_URL } from "@/lib/siteUrls";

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

type ProfileEditSection = "page" | "pricing" | "payouts" | "community" | "password";

function payoutsRowValue(billing: CoachBillingStatus | null): string {
  if (!billing) return "Loading…";
  if (billing.ready) return "Stripe connected · payouts active";
  if (billing.connected) return "Finish Stripe setup to receive payouts";
  return "Not connected · FitFo holds funds for you";
}

/** Settings list row — divider only; parent supplies the single surface. */
function SettingsRow({
  icon: Icon,
  label,
  value,
  expanded,
  onToggle,
  children,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  expanded: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="border-b last:border-b-0" style={{ borderColor: DASHBOARD.border }}>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <Icon size={16} className="shrink-0" style={{ color: DASHBOARD.textMuted }} />
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold" style={{ color: DASHBOARD.text }}>
              {label}
            </p>
            {!expanded ? (
              <p className="mt-0.5 truncate text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
                {value}
              </p>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          onClick={onToggle}
          className="shrink-0 px-1 text-[12.5px] font-semibold transition hover:opacity-80"
          style={{ color: expanded ? DASHBOARD.accentSoft : DASHBOARD.textSecondary }}
        >
          {expanded ? "Close" : "Edit"}
        </button>
      </div>
      {expanded && children ? (
        <div className="border-t px-4 py-4" style={{ borderColor: DASHBOARD.border }}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

export function ProfilePanel({
  coach,
  creator = null,
  stats,
  onSaved,
  communityCoach = null,
}: ProfilePanelProps) {
  const fallbacks = applyCreatorFallbacks(coach, creator);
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
  }, []);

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
    if (!stripe || stripeReturnHandled.current) return;
    stripeReturnHandled.current = true;
    if (stripe === "refresh") {
      void startConnect(true);
      return;
    }
    void loadBilling();
  }, [loadBilling, startConnect]);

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
  const pricingValue =
    priceCents != null && priceCents > 0
      ? `${formatMoney(priceCents)} / month${
          activeClients != null ? ` · ${activeClients} active client${activeClients === 1 ? "" : "s"}` : ""
        }`
      : "No price set yet";

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px] xl:items-start">
      <div className="space-y-3">
        <div
          className="overflow-hidden rounded-md border"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
        >
          <CoachShareLink handle={coachField(coach.handle)} embedded />

          <div
            className="flex flex-wrap items-center gap-3.5 border-t px-4 py-4"
            style={{ borderColor: DASHBOARD.border }}
          >
            <span
              className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md text-base font-bold"
              style={{ background: DASHBOARD.accent, color: "#000" }}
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
              <p className="mt-0.5 truncate text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
                {[email, cleanHandle ? coachingPageValue : null].filter(Boolean).join(" · ")}
              </p>
            </div>
          </div>

          <div className="border-t" style={{ borderColor: DASHBOARD.border }}>
          <SettingsRow
            icon={Store}
            label="Coaching page"
            value={coachingPageValue}
            expanded={editSection === "page"}
            onToggle={() => openSection("page")}
          >
            <form onSubmit={submitProfile} className="space-y-4">
              <p className="text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
                Photo, name, handle, and what clients see on your public page.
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
                Connect your Stripe account to receive coaching payments directly.
                Until then, FitFo collects on your behalf.
              </p>
              {billing?.ready ? (
                <div className="text-[12.5px]" style={{ color: DASHBOARD.textSecondary }}>
                  <p className="font-semibold" style={{ color: DASHBOARD.text }}>
                    Stripe connected
                  </p>
                  <p className="mt-1">
                    Charges and payouts are enabled. New sales route to your
                    connected account (FitFo takes its platform fee).
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={billingBusy}
                  onClick={() => void startConnect(Boolean(billing?.connected))}
                  className="rounded-md bg-primary px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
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
              {billingError ? (
                <p className="text-sm text-red-400">{billingError}</p>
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

          <div className="border-t" style={{ borderColor: DASHBOARD.border }}>
            <CoachPresaleSettings coachId={coach.id} onSaved={onSaved} embedded />
          </div>

          <div className="border-t" style={{ borderColor: DASHBOARD.border }}>
            <CoachWebinarSettings coach={coach} onSaved={onSaved} embedded />
          </div>
        </div>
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

/**
 * Editable version of the public sales-page fields captured during onboarding.
 * Coaches can change price, promise, who-it's-for, experience badges, etc.
 * inline here (saved via /me/onboarding) instead of re-running the wizard.
 */
function OnboardingSummary({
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
  /** `pricing` = monthly price only; `page` = sales-page copy (no price). */
  variant?: "page" | "pricing";
}) {
  const pub = onboarding.coach_public_profile ?? undefined;
  const offers =
    onboarding.offers && onboarding.offers.length
      ? onboarding.offers
      : onboarding.coach_offer
        ? [onboarding.coach_offer]
        : [];
  const social = pub?.social_links ?? {};

  const [price, setPrice] = useState(() => {
    const cents = offers[0]?.price_cents;
    return cents && cents > 0 ? String(Math.round(cents / 100)) : "";
  });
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
  const [vslBusy, setVslBusy] = useState(false);
  const [vslError, setVslError] = useState<string | null>(null);
  const vslInputRef = useRef<HTMLInputElement>(null);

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
    const dollars = numOrNull(price);
    onPreviewDraftChange({
      promise,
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
      priceCents: dollars != null && dollars > 0 ? Math.round(dollars * 100) : null,
    });
  }, [
    onPreviewDraftChange,
    promise,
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
    price,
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
        vsl_video_url: vslUrl.trim() || null,
      };

      const patch: CoachOnboardingUpdate = {
        coach_public_profile: nextPub,
        one_line_promise: trimOrUndef(promise),
        ideal_client: trimOrUndef(idealClient),
        specialties: cleanSpecialties,
        best_for: cleanBestFor,
      };

      const dollars = numOrNull(price);
      if (dollars != null && dollars > 0) {
        const priceCents = Math.round(dollars * 100);
        if (offers.length) {
          patch.offers = offers.map((o, i) =>
            i === 0 ? { ...o, price_cents: priceCents } : o,
          );
        } else {
          patch.coach_offer = {
            ...(onboarding.coach_offer ?? {}),
            price_cents: priceCents,
          };
        }
      }

      const res = await saveCoachOnboarding(patch);
      onChange(res.onboarding);
      setSaved(true);
      onSaved?.();
      window.setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your sales page.");
    } finally {
      setSaving(false);
    }
  };

  const showPricing = variant === "pricing";
  const showPage = variant === "page";

  return (
    <section className={showPricing ? undefined : "space-y-1"}>
      {showPage ? (
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-text-primary">Sales page copy</h2>
            <p className="mt-0.5 text-[12.5px] text-text-muted">
              Promise, audience, and proof on your public page.
            </p>
          </div>
          {cleanHandle ? (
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
        {showPricing ? (
          <Field label="Coaching price" hint="Per month, USD">
            <div className="flex w-full max-w-sm items-center gap-2 rounded-2xl border border-primary/30 bg-primary-soft/40 px-5 py-4 shadow-[0_8px_30px_rgba(255,90,20,0.08)] transition focus-within:border-primary/60 focus-within:shadow-[0_8px_30px_rgba(255,90,20,0.18)]">
              <span
                className="text-3xl font-bold leading-none text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                $
              </span>
              <input
                value={price}
                onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))}
                inputMode="decimal"
                placeholder="200"
                className="min-w-0 flex-1 bg-transparent text-4xl font-bold leading-none tracking-tight text-text-primary outline-none placeholder:text-text-muted/40"
                style={{ fontFamily: "var(--font-display)" }}
              />
              <span className="shrink-0 self-end pb-1 text-sm font-medium text-text-muted">
                / month
              </span>
            </div>
          </Field>
        ) : null}

        {showPage ? (
          <>
        <Field label="One-line promise" hint="The headline result">
          <input
            value={promise}
            onChange={(e) => setPromise(e.target.value)}
            placeholder="I'm going to get you fit."
            maxLength={120}
            className={inputCls}
          />
        </Field>

        <Field label="Who it's for">
          <input
            value={idealClient}
            onChange={(e) => setIdealClient(e.target.value)}
            placeholder="Intermediate lifters who want to add size."
            className={inputCls}
          />
        </Field>

        <Field label="Proof" hint="One credibility line">
          <input
            value={proofLine}
            onChange={(e) => setProofLine(e.target.value)}
            placeholder="Helped 50+ lifters add 20lbs to their bench."
            className={inputCls}
          />
        </Field>

        <Field label="Best for" hint="Who thrives with you">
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

        <Field label="Experience" hint="Shown as badges">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-[12px] text-text-muted">
              Years coaching
              <input
                value={yearsCoaching}
                onChange={(e) => setYearsCoaching(e.target.value.replace(/[^0-9]/g, ""))}
                inputMode="numeric"
                placeholder="2"
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="text-[12px] text-text-muted">
              Years training
              <input
                value={yearsTraining}
                onChange={(e) => setYearsTraining(e.target.value.replace(/[^0-9]/g, ""))}
                inputMode="numeric"
                placeholder="10"
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="text-[12px] text-text-muted">
              Clients helped
              <input
                value={clientsHelped}
                onChange={(e) => setClientsHelped(e.target.value.replace(/[^0-9]/g, ""))}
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

        <Field
          label="Sales video"
          hint="Optional VSL on your public page. MP4 or MOV, up to 100 MB."
        >
          <input
            ref={vslInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/x-m4v,.mp4,.mov,.m4v"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void (async () => {
                setVslBusy(true);
                setVslError(null);
                try {
                  const res = await uploadCoachVsl(file);
                  setVslUrl(res.vsl_video_url);
                  onChange({
                    ...onboarding,
                    coach_public_profile: {
                      ...(onboarding.coach_public_profile ?? {}),
                      ...res.coach_public_profile,
                      vsl_video_url: res.vsl_video_url,
                    },
                  });
                } catch (err) {
                  setVslError(
                    err instanceof Error ? err.message : "Could not upload video.",
                  );
                } finally {
                  setVslBusy(false);
                }
              })();
            }}
          />
          {vslUrl ? (
            <div className="overflow-hidden rounded-2xl border border-border-soft bg-black/30">
              <video
                src={vslUrl}
                controls
                playsInline
                preload="metadata"
                className="aspect-video w-full bg-black object-contain"
              />
              <div className="flex flex-wrap items-center gap-2 border-t border-border-soft bg-surface px-3 py-2.5">
                <button
                  type="button"
                  disabled={vslBusy}
                  onClick={() => vslInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft px-3 py-1.5 text-[12px] font-semibold text-text-primary transition hover:border-primary/40 disabled:opacity-60"
                >
                  <Video size={14} />
                  {vslBusy ? "Uploading…" : "Replace"}
                </button>
                <button
                  type="button"
                  disabled={vslBusy}
                  onClick={() => {
                    void (async () => {
                      setVslBusy(true);
                      setVslError(null);
                      try {
                        const res = await clearCoachVsl();
                        setVslUrl("");
                        onChange({
                          ...onboarding,
                          coach_public_profile: {
                            ...(onboarding.coach_public_profile ?? {}),
                            ...res.coach_public_profile,
                            vsl_video_url: null,
                          },
                        });
                      } catch (err) {
                        setVslError(
                          err instanceof Error
                            ? err.message
                            : "Could not remove video.",
                        );
                      } finally {
                        setVslBusy(false);
                      }
                    })();
                  }}
                  className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-text-muted transition hover:text-red-300 disabled:opacity-60"
                >
                  Remove
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={vslBusy}
              onClick={() => vslInputRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border-soft bg-surface-muted/40 px-4 py-8 text-sm font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-60"
            >
              <Video size={18} className="text-primary" />
              {vslBusy ? "Uploading…" : "Upload sales video"}
            </button>
          )}
          {vslError ? (
            <p className="mt-2 text-[13px] text-red-400">{vslError}</p>
          ) : null}
        </Field>

        <Field label="Links">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              value={instagram}
              onChange={(e) => setInstagram(e.target.value)}
              placeholder="Instagram URL"
              className={inputCls}
            />
            <input
              value={tiktok}
              onChange={(e) => setTiktok(e.target.value)}
              placeholder="TikTok URL"
              className={inputCls}
            />
            <input
              value={youtube}
              onChange={(e) => setYoutube(e.target.value)}
              placeholder="YouTube URL"
              className={inputCls}
            />
            <input
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="Website URL"
              className={inputCls}
            />
          </div>
        </Field>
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
              : showPricing
                ? "Save price"
                : "Save sales page"}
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
  const [enabled, setEnabled] = useState(Boolean(coach.webinar_enabled));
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

  useEffect(() => {
    setEnabled(Boolean(coach.webinar_enabled));
    setTitle(coach.webinar_title || "");
    setDescription(coach.webinar_description || "");
    setStartsAt(webinarDateTimeInputValue(coach.webinar_starts_at));
    setLocation(coach.webinar_location || "");
    setCtaLabel(coach.webinar_cta_label || "");
  }, [coach]);

  const publicUrl = webinarPublicUrl(coach.handle);
  const displayUrl = publicUrl
    ? publicUrl.replace(/^https?:\/\//, "").replace(/^www\./, "")
    : null;

  const save = async (patch: {
    webinar_enabled?: boolean;
    webinar_title?: string;
    webinar_description?: string;
    webinar_starts_at?: string;
    webinar_location?: string;
    webinar_cta_label?: string;
  }) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await updateCoachProfile(patch);
      onSaved(updated);
      setEnabled(Boolean(updated.webinar_enabled));
      setTitle(updated.webinar_title || "");
      setDescription(updated.webinar_description || "");
      setStartsAt(webinarDateTimeInputValue(updated.webinar_starts_at));
      setLocation(updated.webinar_location || "");
      setCtaLabel(updated.webinar_cta_label || "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update live page.");
    } finally {
      setBusy(false);
    }
  };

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
    "mt-1.5 w-full rounded-md border px-3.5 py-2.5 text-[13.5px] outline-none transition focus:border-primary disabled:opacity-50";
  const fieldStyle = {
    borderColor: DASHBOARD.borderStrong,
    background: "transparent",
    color: DASHBOARD.text,
  } as const;

  return (
    <section
      className={embedded ? undefined : "overflow-hidden rounded-md border"}
      style={
        embedded
          ? undefined
          : {
              borderColor: DASHBOARD.border,
              background: DASHBOARD.card,
            }
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-start gap-3">
          <Video size={16} className="mt-0.5 shrink-0" style={{ color: DASHBOARD.textMuted }} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p
                className="text-[11px] font-bold uppercase tracking-[0.14em]"
                style={{ color: DASHBOARD.textFaint }}
              >
                Bio link
              </p>
              {enabled ? (
                <span
                  className="text-[10px] font-bold uppercase tracking-wide"
                  style={{ color: DASHBOARD.green }}
                >
                  Live
                </span>
              ) : (
                <span
                  className="text-[10px] font-bold uppercase tracking-wide"
                  style={{ color: DASHBOARD.textMuted }}
                >
                  Off
                </span>
              )}
            </div>
            <h3
              className="mt-0.5 text-[13.5px] font-semibold"
              style={{ color: DASHBOARD.text }}
            >
              Live stream page
            </h3>
            <p
              className="mt-1 max-w-md text-[12.5px] leading-snug"
              style={{ color: DASHBOARD.textMuted }}
            >
              {enabled
                ? "People RSVP with their phone, then you text the stream link. Drop it in your bio."
                : "Turn on to publish a live signup page next to your coaching link."}
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={enabled ? "Turn live page off" : "Turn live page on"}
          disabled={busy}
          onClick={() => void save({ webinar_enabled: !enabled })}
          className="relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50"
          style={{
            background: enabled ? DASHBOARD.accent : DASHBOARD.elevated,
            border: enabled ? "none" : `1px solid ${DASHBOARD.border}`,
          }}
        >
          <span
            className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${
              enabled ? "left-5" : "left-0.5"
            }`}
          />
        </button>
      </div>

      {enabled ? (
        <div
          className="space-y-4 border-t px-4 py-4"
          style={{ borderColor: DASHBOARD.border }}
        >
          {publicUrl && displayUrl ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p
                  className="text-[11px] font-bold uppercase tracking-wide"
                  style={{ color: DASHBOARD.textMuted }}
                >
                  Your link
                </p>
                <p
                  className="mt-0.5 truncate text-[13.5px] font-semibold"
                  style={{ color: DASHBOARD.text }}
                  title={displayUrl}
                >
                  {displayUrl}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-semibold text-black transition hover:brightness-110"
                  style={{ background: DASHBOARD.accent }}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? "Copied" : "Copy link"}
                </button>
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[13px] font-semibold transition hover:opacity-80"
                  style={{
                    borderColor: DASHBOARD.borderStrong,
                    color: DASHBOARD.text,
                  }}
                >
                  <ExternalLink size={14} />
                  Open
                </a>
              </div>
            </div>
          ) : (
            <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
              Set a handle in your profile to get your live link.
            </p>
          )}

          <label className="block">
            <span
              className="text-[12px] font-bold uppercase tracking-wide"
              style={{ color: DASHBOARD.textSecondary }}
            >
              Title
            </span>
            <input
              value={title}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                if ((title || "") === (coach.webinar_title || "")) return;
                void save({ webinar_title: title });
              }}
              placeholder="e.g. Live with me — Q&A"
              className={fieldCls}
              style={fieldStyle}
            />
          </label>

          <label className="block">
            <span
              className="text-[12px] font-bold uppercase tracking-wide"
              style={{ color: DASHBOARD.textSecondary }}
            >
              Description
            </span>
            <textarea
              value={description}
              disabled={busy}
              rows={3}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => {
                if ((description || "") === (coach.webinar_description || "")) return;
                void save({ webinar_description: description });
              }}
              placeholder="What you'll cover, who it's for…"
              className={`${fieldCls} resize-y`}
              style={fieldStyle}
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block min-w-0">
              <span
                className="text-[12px] font-bold uppercase tracking-wide"
                style={{ color: DASHBOARD.textSecondary }}
              >
                Starts
              </span>
              <input
                type="datetime-local"
                value={startsAt}
                disabled={busy}
                onChange={(e) => setStartsAt(e.target.value)}
                onBlur={() => {
                  const nextIso = webinarDateTimeToIso(startsAt);
                  const prevIso = coach.webinar_starts_at
                    ? new Date(coach.webinar_starts_at).toISOString()
                    : "";
                  if (nextIso === prevIso || (!nextIso && !coach.webinar_starts_at)) return;
                  void save({ webinar_starts_at: nextIso });
                }}
                className={fieldCls}
                style={{ ...fieldStyle, colorScheme: "dark" }}
              />
            </label>

            <label className="block min-w-0">
              <span
                className="text-[12px] font-bold uppercase tracking-wide"
                style={{ color: DASHBOARD.textSecondary }}
              >
                Where
              </span>
              <input
                value={location}
                disabled={busy}
                onChange={(e) => setLocation(e.target.value)}
                onBlur={() => {
                  if ((location || "") === (coach.webinar_location || "")) return;
                  void save({ webinar_location: location });
                }}
                placeholder="In the FitFo app (default)"
                className={fieldCls}
                style={fieldStyle}
              />
            </label>
          </div>

          <label className="block">
            <span
              className="text-[12px] font-bold uppercase tracking-wide"
              style={{ color: DASHBOARD.textSecondary }}
            >
              Button label{" "}
              <span className="font-medium normal-case tracking-normal" style={{ color: DASHBOARD.textMuted }}>
                (optional)
              </span>
            </span>
            <input
              value={ctaLabel}
              disabled={busy}
              onChange={(e) => setCtaLabel(e.target.value)}
              onBlur={() => {
                if ((ctaLabel || "") === (coach.webinar_cta_label || "")) return;
                void save({ webinar_cta_label: ctaLabel });
              }}
              placeholder="Save my spot"
              className={fieldCls}
              style={fieldStyle}
            />
          </label>
        </div>
      ) : null}

      {error ? (
        <p className="px-5 pb-4 text-[13px] text-red-400">{error}</p>
      ) : null}
    </section>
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
