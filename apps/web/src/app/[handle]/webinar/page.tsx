import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { fetchStorefront, type CoachStorefront } from "@/lib/coachingApi";
import {
  coachingDuoFor,
  normalizeStoredDuo,
} from "../coachingDuos";
import { WebinarLanding } from "./WebinarLanding";

async function load(handle: string): Promise<CoachStorefront | null> {
  try {
    return await fetchStorefront(handle);
  } catch {
    return null;
  }
}

/** Public copy — treat as a normal live stream, not a webinar. */
function resolveLiveLandingTitle(
  raw: string | null | undefined,
  brandName: string,
): string {
  const t = (raw || "").trim();
  if (!t || /^free\s+webinar\s+with\b/i.test(t) || /^webinar\s+with\b/i.test(t)) {
    return `Live with ${brandName}`;
  }
  return t.replace(/\bwebinars?\b/gi, "live stream").replace(/\s+/g, " ").trim();
}

function resolveLiveLandingDescription(
  raw: string | null | undefined,
  fallbackPromise: string | null | undefined,
  brandName: string,
): string {
  const t = (raw || "").trim();
  if (!t) {
    return (
      (fallbackPromise || "").trim() ||
      `Save your spot for ${brandName}'s live stream.`
    );
  }
  return t.replace(/\bwebinars?\b/gi, "live stream").replace(/\s+/g, " ").trim();
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ handle: string }>;
}): Promise<Metadata> {
  const { handle } = await params;
  const store = await load(handle);
  const webinar = store?.webinar;
  if (!store || !webinar?.enabled) {
    return { title: "Not found", robots: { index: false } };
  }

  const title = resolveLiveLandingTitle(webinar.title, store.brand_name);
  const description = resolveLiveLandingDescription(
    webinar.description,
    store.public_profile.one_line_promise,
    store.brand_name,
  );
  const sharePhoto =
    store.share_photo_url || store.public_profile.profile_photo_url;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: sharePhoto ? [sharePhoto] : undefined,
    },
  };
}

export default async function CreatorWebinarPage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const store = await load(handle);
  const webinar = store?.webinar;
  if (!store || !webinar?.enabled) notFound();

  const profile = store.public_profile;
  const heroName =
    (profile.display_name || store.brand_name || store.name || handle).trim() ||
    handle;
  const title = resolveLiveLandingTitle(webinar.title, heroName);
  const description = (webinar.description || "").trim()
    ? resolveLiveLandingDescription(webinar.description, null, heroName)
    : null;
  const specialties = (profile.training_specialties || []).filter(Boolean);
  const certifications = (profile.certifications || []).filter(Boolean);
  const coachingDuo =
    normalizeStoredDuo(store.coaching_duo, store.coach_id) ??
    coachingDuoFor(handle);

  return (
    <WebinarLanding
      handle={store.handle}
      coachId={store.coach_id}
      brandName={heroName}
      displayName={
        profile.display_name && profile.display_name !== heroName
          ? profile.display_name
          : store.name && store.name !== heroName
            ? store.name
            : undefined
      }
      motto={profile.one_line_promise || profile.primary_result || undefined}
      bio={profile.bio || undefined}
      specialties={specialties}
      certification={certifications[0]}
      profilePhotoUrl={profile.profile_photo_url || store.share_photo_url}
      socialLinks={profile.social_links || undefined}
      coachingDuo={coachingDuo}
      title={title}
      description={description}
      startsAt={webinar.starts_at}
      location={webinar.location}
      ctaLabel={webinar.cta_label}
    />
  );
}
