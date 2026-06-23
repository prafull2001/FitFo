"use client";

import type { CoachDisplayInput } from "@fitfo/coach-profile";

import { CoachDiscoverPreview } from "./CoachDiscoverPreview";

type CoachingClientPreviewProps = {
  name: string;
  brandName: string;
  handle: string;
  bio: string;
  pitch: string;
  photoUrl: string | null;
  specialty?: string | null;
  socialRaw?: Record<string, unknown> | null;
  workoutCount?: number;
};

/**
 * Phone mock that mirrors the mobile Discover coach profile so coaches see how
 * they appear in the app while editing their profile.
 */
export function CoachingClientPreview({
  name,
  brandName,
  handle,
  bio,
  pitch,
  photoUrl,
  specialty = null,
  workoutCount = 0,
}: CoachingClientPreviewProps) {
  const input: CoachDisplayInput = {
    publicProfile: {
      display_name: name.trim() || brandName.trim() || "Your coach",
      brand_name: brandName.trim() || undefined,
      handle,
      profile_photo_url: photoUrl,
      bio: bio.trim() || undefined,
      one_line_promise: pitch.trim() || undefined,
      training_specialties: specialty?.trim() ? [specialty.trim()] : undefined,
    },
    handle,
    workoutCount,
  };

  return (
    <CoachDiscoverPreview
      framed
      headerLabel="Client preview"
      input={input}
    />
  );
}
