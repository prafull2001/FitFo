"use client";

import { useEffect, useState } from "react";

import {
  COACH_TYPES,
  CREATOR_FOCUS_AREAS,
  TRAINING_STYLES,
  type Creator,
  type CreatorProfileUpdate,
  type CreatorSocialLinks,
} from "@/lib/library";

const PLATFORMS = ["tiktok", "instagram"] as const;

export interface CreatorEditState {
  platform: string;
  handle: string;
  display_name: string;
  avatar_url: string;
  coach_type: string;
  tagline: string;
  bio: string;
  accent_color: string;
  location: string;
  years_coaching: string;
  audience: string;
  certifications: string;
  specialties: string[];
  training_styles: string[];
  social_instagram: string;
  social_tiktok: string;
  social_youtube: string;
  social_website: string;
  featured: boolean;
  sort_order: string;
  notes: string;
  metadata_json: string;
}

export function creatorToEditState(creator: Creator): CreatorEditState {
  const social = creator.social_links ?? {};
  return {
    platform: creator.platform,
    handle: creator.handle,
    display_name: creator.display_name ?? "",
    avatar_url: creator.avatar_url ?? "",
    coach_type: creator.coach_type ?? "",
    tagline: creator.tagline ?? "",
    bio: creator.bio ?? "",
    accent_color: creator.accent_color ?? "",
    location: creator.location ?? "",
    years_coaching:
      creator.years_coaching != null ? String(creator.years_coaching) : "",
    audience: creator.audience ?? "",
    certifications: (creator.certifications ?? []).join(", "),
    specialties: [...(creator.specialties ?? [])],
    training_styles: [...(creator.training_styles ?? [])],
    social_instagram: social.instagram ?? "",
    social_tiktok: social.tiktok ?? "",
    social_youtube: social.youtube ?? "",
    social_website: social.website ?? "",
    featured: Boolean(creator.featured),
    sort_order: String(creator.sort_order ?? 0),
    notes: creator.notes ?? "",
    metadata_json:
      Object.keys(creator.metadata ?? {}).length > 0
        ? JSON.stringify(creator.metadata, null, 2)
        : "",
  };
}

export function editStateToUpdate(
  edit: CreatorEditState,
): { update: CreatorProfileUpdate } | { error: string } {
  let metadata: Record<string, unknown> = {};
  if (edit.metadata_json.trim()) {
    try {
      const parsed = JSON.parse(edit.metadata_json) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { error: "Extra metadata must be a JSON object." };
      }
      metadata = parsed as Record<string, unknown>;
    } catch {
      return { error: "Extra metadata must be valid JSON." };
    }
  }

  const years = edit.years_coaching.trim();
  const social_links: CreatorSocialLinks = {
    instagram: edit.social_instagram.trim() || null,
    tiktok: edit.social_tiktok.trim() || null,
    youtube: edit.social_youtube.trim() || null,
    website: edit.social_website.trim() || null,
  };

  return {
    update: {
      platform: edit.platform,
      handle: edit.handle.trim(),
      display_name: edit.display_name.trim() || null,
      avatar_url: edit.avatar_url.trim() || null,
      coach_type: edit.coach_type.trim() || null,
      tagline: edit.tagline.trim() || null,
      bio: edit.bio.trim() || null,
      accent_color: edit.accent_color.trim() || null,
      location: edit.location.trim() || null,
      years_coaching: years ? Number.parseInt(years, 10) : null,
      audience: edit.audience.trim() || null,
      certifications: splitCsv(edit.certifications),
      specialties: edit.specialties,
      training_styles: edit.training_styles,
      social_links,
      featured: edit.featured,
      sort_order: Number.parseInt(edit.sort_order, 10) || 0,
      notes: edit.notes.trim() || null,
      metadata,
    },
  };
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function chipClass(active: boolean): string {
  return [
    "rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer select-none",
    active
      ? "bg-primary-soft text-primary-soft-text border border-primary-bright/40"
      : "bg-surface-muted text-text-secondary border border-border hover:border-border-soft",
  ].join(" ");
}

function fieldLabel(text: string) {
  return (
    <span className="text-sm text-text-secondary">{text}</span>
  );
}

const inputClass =
  "rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright";

interface CreatorProfileEditorProps {
  edit: CreatorEditState;
  onChange: (patch: Partial<CreatorEditState>) => void;
  onUploadPhoto: (file: File) => void;
  uploadingAvatar: boolean;
  avatarUploadError?: string | null;
  disabled?: boolean;
}

export function CreatorProfileEditor({
  edit,
  onChange,
  onUploadPhoto,
  uploadingAvatar,
  avatarUploadError = null,
  disabled = false,
}: CreatorProfileEditorProps) {
  const [previewBroken, setPreviewBroken] = useState(false);

  useEffect(() => {
    setPreviewBroken(false);
  }, [edit.avatar_url]);

  const toggleChip = (
    field: "specialties" | "training_styles",
    value: string,
  ) => {
    const current = edit[field];
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    onChange({ [field]: next });
  };

  return (
    <div className="space-y-6">
      {/* Identity */}
      <div className="flex gap-4">
        <div className="flex shrink-0 flex-col items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={
              previewBroken || !edit.avatar_url ? "/logo.png" : edit.avatar_url
            }
            alt=""
            className="h-20 w-20 rounded-full bg-surface-muted object-cover"
            onError={() => setPreviewBroken(true)}
          />
          <label
            className={`cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary ${
              uploadingAvatar || disabled ? "pointer-events-none opacity-50" : ""
            }`}
          >
            {uploadingAvatar ? "Uploading…" : "Upload photo"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) onUploadPhoto(file);
              }}
              disabled={uploadingAvatar || disabled}
            />
          </label>
          <p className="max-w-[9rem] text-center text-[10px] leading-tight text-text-muted">
            JPEG, PNG, or WebP up to 2.5 MB
          </p>
          {avatarUploadError && (
            <p className="max-w-[11rem] text-center text-xs text-red-300">
              {avatarUploadError}
            </p>
          )}
        </div>
        <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            {fieldLabel("Platform")}
            <select
              className={inputClass}
              value={edit.platform}
              onChange={(e) => onChange({ platform: e.target.value })}
              disabled={disabled}
            >
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Handle")}
            <input
              className={inputClass}
              value={edit.handle}
              onChange={(e) => onChange({ handle: e.target.value })}
              placeholder="jacoboestreichercoaching"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Display name")}
            <input
              className={inputClass}
              value={edit.display_name}
              onChange={(e) => onChange({ display_name: e.target.value })}
              placeholder="Jacob Oestreicher"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Avatar URL")}
            <input
              className={inputClass}
              value={edit.avatar_url}
              onChange={(e) => onChange({ avatar_url: e.target.value })}
              placeholder="https://…/avatar.jpg"
              disabled={disabled || uploadingAvatar}
            />
            <span className="text-xs text-text-muted">
              Instagram/TikTok links often expire. Use Upload photo for a
              permanent image.
            </span>
          </label>
        </div>
      </div>

      {/* Coach profile */}
      <div>
        <h3 className="mb-3 text-sm font-semibold text-text-primary">
          Coach profile
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            {fieldLabel("Type of coach")}
            <select
              className={inputClass}
              value={edit.coach_type}
              onChange={(e) => onChange({ coach_type: e.target.value })}
              disabled={disabled}
            >
              <option value="">(not set)</option>
              {COACH_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Accent color")}
            <input
              className={inputClass}
              value={edit.accent_color}
              onChange={(e) => onChange({ accent_color: e.target.value })}
              placeholder="#FF6F22"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            {fieldLabel("Tagline")}
            <input
              className={inputClass}
              value={edit.tagline}
              onChange={(e) => onChange({ tagline: e.target.value })}
              placeholder="Building muscle, one clean rep at a time."
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            {fieldLabel("Bio")}
            <textarea
              className={`${inputClass} min-h-[96px] resize-y`}
              value={edit.bio}
              onChange={(e) => onChange({ bio: e.target.value })}
              placeholder="Longer about paragraph for the creator page…"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Location")}
            <input
              className={inputClass}
              value={edit.location}
              onChange={(e) => onChange({ location: e.target.value })}
              placeholder="Los Angeles, CA"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Years coaching")}
            <input
              className={inputClass}
              type="number"
              min={0}
              max={80}
              value={edit.years_coaching}
              onChange={(e) => onChange({ years_coaching: e.target.value })}
              placeholder="8"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            {fieldLabel("Audience")}
            <input
              className={inputClass}
              value={edit.audience}
              onChange={(e) => onChange({ audience: e.target.value })}
              placeholder="Beginners to advanced lifters who want hypertrophy"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            {fieldLabel("Certifications (comma-separated)")}
            <input
              className={inputClass}
              value={edit.certifications}
              onChange={(e) => onChange({ certifications: e.target.value })}
              placeholder="NASM CPT, Precision Nutrition L1"
              disabled={disabled}
            />
          </label>
        </div>
      </div>

      {/* Expertise chips */}
      <div>
        <h3 className="mb-3 text-sm font-semibold text-text-primary">
          Expertise
        </h3>
        <div className="mb-4 flex flex-col gap-2">
          {fieldLabel("Specialties / focus areas")}
          <div className="flex flex-wrap gap-2">
            {CREATOR_FOCUS_AREAS.map((area) => (
              <button
                key={area}
                type="button"
                onClick={() => toggleChip("specialties", area)}
                className={chipClass(edit.specialties.includes(area))}
                disabled={disabled}
              >
                {area.replaceAll("_", " ")}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          {fieldLabel("Training styles")}
          <div className="flex flex-wrap gap-2">
            {TRAINING_STYLES.map((style) => (
              <button
                key={style}
                type="button"
                onClick={() => toggleChip("training_styles", style)}
                className={chipClass(edit.training_styles.includes(style))}
                disabled={disabled}
              >
                {style.replaceAll("_", " ")}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Social */}
      <div>
        <h3 className="mb-3 text-sm font-semibold text-text-primary">Social</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            {fieldLabel("TikTok URL")}
            <input
              className={inputClass}
              value={edit.social_tiktok}
              onChange={(e) => onChange({ social_tiktok: e.target.value })}
              placeholder="https://www.tiktok.com/@handle"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Instagram URL")}
            <input
              className={inputClass}
              value={edit.social_instagram}
              onChange={(e) => onChange({ social_instagram: e.target.value })}
              placeholder="https://www.instagram.com/handle"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("YouTube URL")}
            <input
              className={inputClass}
              value={edit.social_youtube}
              onChange={(e) => onChange({ social_youtube: e.target.value })}
              placeholder="https://youtube.com/@channel"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Website")}
            <input
              className={inputClass}
              value={edit.social_website}
              onChange={(e) => onChange({ social_website: e.target.value })}
              placeholder="https://coachsite.com"
              disabled={disabled}
            />
          </label>
        </div>
      </div>

      {/* Discovery + admin */}
      <div>
        <h3 className="mb-3 text-sm font-semibold text-text-primary">
          Discovery & admin
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={edit.featured}
              onChange={(e) => onChange({ featured: e.target.checked })}
              disabled={disabled}
            />
            Featured coach
          </label>
          <label className="flex flex-col gap-1">
            {fieldLabel("Sort order (lower = first)")}
            <input
              className={inputClass}
              type="number"
              value={edit.sort_order}
              onChange={(e) => onChange({ sort_order: e.target.value })}
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            {fieldLabel("Internal notes")}
            <textarea
              className={`${inputClass} min-h-[72px] resize-y`}
              value={edit.notes}
              onChange={(e) => onChange({ notes: e.target.value })}
              placeholder="Admin-only notes…"
              disabled={disabled}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            {fieldLabel("Extra metadata (JSON)")}
            <textarea
              className={`${inputClass} min-h-[120px] resize-y font-mono text-xs`}
              value={edit.metadata_json}
              onChange={(e) => onChange({ metadata_json: e.target.value })}
              placeholder={'{\n  "coaching_philosophy": "...",\n  "languages": ["en"]\n}'}
              disabled={disabled}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
