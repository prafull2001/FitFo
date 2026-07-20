import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/siteUrls";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // Sales-demo surface — kept out of search so it never outranks the real
      // marketing pages. The page also sets robots: noindex in its metadata.
      disallow: ["/demo"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
