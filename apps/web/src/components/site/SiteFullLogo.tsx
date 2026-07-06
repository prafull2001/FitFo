import Image from "next/image";

import { SITE_FULL_LOGO_SRC } from "@/lib/siteUrls";

/** Full FitFo logo (mark + wordmark) for dark backgrounds. */
export function SiteFullLogo({
  className = "h-9 w-auto object-contain sm:h-10",
  priority = false,
}: {
  className?: string;
  priority?: boolean;
}) {
  return (
    <Image
      src={SITE_FULL_LOGO_SRC}
      alt="FitFo"
      width={500}
      height={500}
      className={className}
      priority={priority}
    />
  );
}
