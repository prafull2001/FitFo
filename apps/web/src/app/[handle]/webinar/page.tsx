import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { fetchStorefront, type CoachStorefront } from "@/lib/coachingApi";
import { WebinarLanding } from "./WebinarLanding";

async function load(handle: string): Promise<CoachStorefront | null> {
  try {
    return await fetchStorefront(handle);
  } catch {
    return null;
  }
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

  const title =
    (webinar.title || "").trim() ||
    `Free webinar with ${store.brand_name}`;
  const description =
    (webinar.description || "").trim() ||
    store.public_profile.one_line_promise ||
    `Save your spot for ${store.brand_name}'s free webinar.`;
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
  const title =
    (webinar.title || "").trim() ||
    `Free webinar with ${store.brand_name}`;

  return (
    <WebinarLanding
      handle={store.handle}
      coachId={store.coach_id}
      brandName={store.brand_name}
      displayName={profile.display_name || store.name || undefined}
      motto={profile.one_line_promise || profile.primary_result || undefined}
      bio={profile.bio || undefined}
      profilePhotoUrl={profile.profile_photo_url}
      socialLinks={profile.social_links || undefined}
      title={title}
      description={webinar.description}
      startsAt={webinar.starts_at}
      location={webinar.location}
      ctaLabel={webinar.cta_label}
    />
  );
}
