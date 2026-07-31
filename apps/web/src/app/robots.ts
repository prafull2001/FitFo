import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/siteUrls";

/** Paths that are noindex, authenticated, or non-marketing — keep out of search crawlers. */
const DISALLOW = [
  "/admin",
  "/adminlogin",
  "/api/",
  "/demo",
  "/coaching/dashboard",
  "/coaching/settings",
  "/coaching/join",
  "/coaching/cancel",
  "/coaching/referrals",
  "/coaching/jacob-and-nuno",
  "/app/reset-password",
  "/join",
  "/launch",
  "/tour",
  "/meal-plan",
  "/fitfoteam",
  "/developer-application",
  "/cancelation",
  "/chat",
] as const;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [...DISALLOW],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
