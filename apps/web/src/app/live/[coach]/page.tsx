import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PublicLiveWatch } from "@/components/live/PublicLiveWatch";
import { fetch2on1PresaleStatsServer } from "@/lib/coachingApi";
import {
  fetchPublicLiveBySlug,
  isPublicLiveSlug,
  PUBLIC_LIVE_PAGE_COPY,
  PUBLIC_LIVE_SLUGS,
} from "@/lib/publicLiveApi";
import { SITE_URL } from "@/lib/siteUrls";

export const revalidate = 10;

export function generateStaticParams() {
  return PUBLIC_LIVE_SLUGS.map((coach) => ({ coach }));
}

type PageProps = {
  params: Promise<{ coach: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { coach } = await params;
  if (!isPublicLiveSlug(coach)) {
    return { title: "Live on FitFo" };
  }
  const copy = PUBLIC_LIVE_PAGE_COPY[coach];
  const url = `${SITE_URL}/live/${coach}`;
  const description = `Watch ${copy.title} live on FitFo — free, no signup required.`;

  return {
    title: copy.ogTitle,
    description,
    robots: { index: true, follow: true },
    openGraph: {
      title: copy.ogTitle,
      description,
      url,
      siteName: "FitFo",
      type: "website",
      locale: "en_US",
      images: copy.photos.map((photo) => ({
        url: photo,
        width: 1200,
        height: 630,
        alt: copy.title,
      })),
    },
    twitter: {
      card: "summary_large_image",
      title: copy.ogTitle,
      description,
      images: copy.photos,
    },
  };
}

export default async function PublicLiveCoachPage({ params }: PageProps) {
  const { coach } = await params;
  if (!isPublicLiveSlug(coach)) {
    notFound();
  }

  let initial;
  try {
    initial = await fetchPublicLiveBySlug(coach);
  } catch {
    initial = { status: "none", session: null, coach_name: null };
  }

  const stats = await fetch2on1PresaleStatsServer();

  return (
    <PublicLiveWatch
      slug={coach}
      initial={initial}
      initialMemberCount={stats?.count ?? null}
    />
  );
}
