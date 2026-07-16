"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  Camera,
  Lock,
  Megaphone,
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
  fetchCoachOnboarding,
  fetchMyPresale,
  saveCoachOnboarding,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  uploadCoachVsl,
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

/** One design-system settings row: label, current value, and an Edit affordance. */
function SettingsRow({
  icon: Icon,
  label,
  value,
  onEdit,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  onEdit: () => void;
}) {
  return (
    <div
      className="flex items-center justify-between gap-4 rounded-xl border px-[18px] py-[15px]"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]"
          style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
        >
          <Icon size={15} />
        </span>
        <div className="min-w-0">
          <p className="text-[13.5px] font-semibold" style={{ color: DASHBOARD.text }}>
            {label}
          </p>
          <p className="mt-0.5 truncate text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
            {value}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="shrink-0 rounded-lg border px-3.5 py-1.5 text-[12.5px] font-bold transition hover:border-primary/40"
        style={{
          borderColor: DASHBOARD.borderStrong,
          background: DASHBOARD.elevated,
          color: DASHBOARD.textSecondary,
        }}
      >
        Edit
      </button>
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
  const [editing, setEditing] = useState(false);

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

  const submit = async (e: FormEvent) => {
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

      if (password) {
        if (password.length < 6) throw new Error("Password must be at least 6 characters.");
        if (password !== confirmPassword) throw new Error("Passwords do not match.");
        await updateCoachPassword(password);
        setPassword("");
        setConfirmPassword("");
      }

      setSaved(true);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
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
      <div className="space-y-4">
        <CoachShareLink handle={coachField(coach.handle)} />

        {!editing ? (
          <>
            <div
              className="rounded-2xl border p-6"
              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
            >
              <div className="flex flex-wrap items-center gap-4">
                <span
                  className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full text-xl font-bold"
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
                  <h2 className="text-[20px] font-extrabold" style={{ color: DASHBOARD.text }}>
                    {name || brandName || "Coach"}
                  </h2>
                  <p className="mt-0.5 truncate text-[13.5px]" style={{ color: DASHBOARD.textMuted }}>
                    {[email, cleanHandle ? coachingPageValue : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              <SettingsRow
                icon={Store}
                label="Coaching page"
                value={coachingPageValue}
                onEdit={() => {
                  setError(null);
                  setSaved(false);
                  setEditing(true);
                }}
              />
              <SettingsRow
                icon={Wallet}
                label="Pricing"
                value={pricingValue}
                onEdit={() => {
                  setError(null);
                  setSaved(false);
                  setEditing(true);
                }}
              />
              <SettingsRow
                icon={Users}
                label="Community (2-on-1)"
                value="Pair up with another coach to co-run a shared roster"
                onEdit={() => {
                  setError(null);
                  setSaved(false);
                  setEditing(true);
                }}
              />
              <SettingsRow
                icon={Lock}
                label="Password & security"
                value="Change your sign-in password"
                onEdit={() => {
                  setError(null);
                  setSaved(false);
                  setEditing(true);
                }}
              />
            </div>
            {saved ? <p className="text-sm text-primary">Saved.</p> : null}
          </>
        ) : null}

        <CoachPresaleSettings
          coachId={coach.id}
          onSaved={onSaved}
        />

        {communityCoach ? <CoachCommunityDuoPanel coach={communityCoach} embedded /> : null}

        {editing ? (
          <form onSubmit={submit} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-text-primary">Edit profile</h2>
                <p className="mt-0.5 text-sm text-text-muted">
                  Update how you show up to clients and on your sales page.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setEditing(false);
                }}
                className="rounded-lg border border-border-soft px-3 py-1.5 text-sm text-text-secondary transition hover:text-text-primary"
              >
                Cancel
              </button>
            </div>

            <section className="rounded-xl border border-border-soft bg-surface p-5">
              <h2 className="text-sm font-semibold text-text-primary">Profile</h2>
              <p className="mt-1 text-sm text-text-muted">
                This is how you show up to clients in the app.
              </p>

              <div className="relative mt-5 w-fit">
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

              <label className="mt-5 block text-xs font-medium text-text-secondary">
                Display name
                <input
                  value={name}
                  onChange={(ev) => setName(ev.target.value)}
                  required
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              <label className="mt-3 block text-xs font-medium text-text-secondary">
                Brand name
                <input
                  value={brandName}
                  onChange={(ev) => setBrandName(ev.target.value)}
                  placeholder="AK Coaching"
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              <label className="mt-3 block text-xs font-medium text-text-secondary">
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

              <label className="mt-3 block text-xs font-medium text-text-secondary">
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

              <label className="mt-3 block text-xs font-medium text-text-secondary">
                Bio
                <textarea
                  value={bio}
                  onChange={(ev) => setBio(ev.target.value)}
                  rows={4}
                  placeholder="Short intro for clients…"
                  className="mt-1.5 w-full resize-y rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              <label className="mt-3 block text-xs font-medium text-text-secondary">
                One-line pitch
                <input
                  value={pitch}
                  onChange={(ev) => setPitch(ev.target.value)}
                  maxLength={140}
                  placeholder="Get strong without living in the gym."
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>
            </section>

            {onboarding ? (
              <OnboardingSummary
                handle={coachField(coach.handle)}
                onboarding={onboarding}
                onChange={setOnboarding}
                onPreviewDraftChange={setSalesPreviewDraft}
                onSaved={() => setSaved(true)}
              />
            ) : null}

            <section className="rounded-xl border border-border-soft bg-surface p-5">
              <h2 className="text-sm font-semibold text-text-primary">Password</h2>
              <p className="mt-1 text-sm text-text-muted">Leave blank to keep your current password.</p>

              <label className="mt-5 block text-xs font-medium text-text-secondary">
                New password
                <input
                  type="password"
                  value={password}
                  onChange={(ev) => setPassword(ev.target.value)}
                  autoComplete="new-password"
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>

              <label className="mt-3 block text-xs font-medium text-text-secondary">
                Confirm new password
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(ev) => setConfirmPassword(ev.target.value)}
                  autoComplete="new-password"
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>
            </section>

            {error ? <p className="text-sm text-red-400">{error}</p> : null}
            {saved ? <p className="text-sm text-primary">Saved.</p> : null}

            <button
              type="submit"
              disabled={saving || !name.trim() || !email.trim()}
              className="rounded-xl bg-primary px-5 py-3 font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save changes"}
            </button>
          </form>
        ) : null}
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
}: {
  handle: string;
  onboarding: CoachOnboardingData;
  onChange: (next: CoachOnboardingData) => void;
  onPreviewDraftChange?: (draft: SalesPagePreviewDraft) => void;
  onSaved?: () => void;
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

  return (
    <section className="rounded-xl border border-border-soft bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-text-primary">Your sales page</h2>
        {cleanHandle ? (
          <a
            href={`/${cleanHandle}`}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[12px] font-medium text-primary hover:underline"
          >
            View public page
          </a>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-text-muted">
        This is what clients see on your public page. Edits save here — no need to
        re-run onboarding.
      </p>

      <div className="mt-5 flex flex-col gap-5">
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

        {error ? <p className="text-sm text-red-400">{error}</p> : null}

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save sales page"}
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

/** Self-serve storefront mode: live checkout vs presale interest / card reserve. */
function CoachPresaleSettings({
  coachId,
  onSaved,
}: {
  coachId: string;
  onSaved: (updated: CoachProfile) => void;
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
      className="rounded-2xl border px-5 py-4"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]"
            style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
          >
            <Megaphone size={15} />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
              Storefront mode
            </p>
            <h3 className="mt-0.5 text-[15px] font-semibold" style={{ color: DASHBOARD.text }}>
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
        <div className="mt-4 border-t border-border-soft pt-4">
          <label className="block text-[12px] font-medium text-text-secondary">
            Charge date{" "}
            <span className="font-normal text-text-muted">(optional — card reserve)</span>
            <input
              type="date"
              value={launchDate}
              disabled={busy}
              onChange={(e) => setLaunchDate(e.target.value)}
              onBlur={() => {
                const next = launchDate.trim();
                const prev = launchDateInputValue(data?.launch_at);
                if (next === prev) return;
                void save({ launch_at: next || "" });
              }}
              className="mt-1.5 w-full max-w-xs rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-[13px] text-text-primary outline-none transition focus:border-primary disabled:opacity-50"
            />
          </label>
          <p className="mt-1.5 text-[11.5px] text-text-muted">
            Leave blank for a phone waitlist. Set a date to capture cards now and charge on that day.
          </p>
        </div>
      ) : null}

      {error ? <p className="mt-3 text-[13px] text-red-400">{error}</p> : null}
    </section>
  );
}
