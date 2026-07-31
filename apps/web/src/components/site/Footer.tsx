import Link from "next/link";

import { SiteFullLogo } from "@/components/site/SiteFullLogo";
import { LANDING_CONTENT_MAX } from "@/lib/landingLayout";
import { APP_STORE_URL, PLAY_STORE_URL } from "@/lib/siteUrls";

export function Footer() {
  return (
    <footer
      id="support"
      className="relative bg-black/40 backdrop-blur-2xl"
    >
      <div className={`mx-auto w-full ${LANDING_CONTENT_MAX} px-4 py-14 sm:px-6 sm:py-16 lg:px-6`}>
        <div className="flex flex-col gap-11 md:flex-row md:items-start md:justify-between">
          <div className="max-w-sm">
            <Link href="/" aria-label="Fitfo home" className="inline-flex items-center">
              <SiteFullLogo className="h-8 w-auto object-contain sm:h-9" />
            </Link>
            <p className="mt-4 text-[13px] leading-relaxed text-white/65 text-pretty">
              Creator-led training, personalized by Fitfo.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-9 sm:grid-cols-3">
            <FooterCol
              title="Product"
              links={[
                { label: "App Store", href: APP_STORE_URL, external: true },
                { label: "Google Play", href: PLAY_STORE_URL, external: true },
                { label: "Coaches", href: "/coaching" },
              ]}
            />
            <FooterCol
              title="Support"
              links={[
                { label: "Help center", href: "/support" },
                { label: "System status", href: "/status" },
                { label: "FAQ", href: "/support#faq" },
                { label: "Cancel coaching", href: "/coaching/cancel" },
                { label: "Team", href: "/fitfoteam" },
                { label: "Contact", href: "mailto:support@fitfo.app" },
              ]}
            />
            <FooterCol
              title="Legal"
              links={[
                { label: "Privacy", href: "/privacy" },
                { label: "Terms", href: "/terms" },
                { label: "Community Rules", href: "/community-rules" },
                { label: "Refunds", href: "/refund-policy" },
                { label: "Coaching Disclaimer", href: "/coaching-disclaimer" },
              ]}
            />
          </div>
        </div>

        <div className="mt-11 flex flex-col gap-2.5 border-t border-white/[0.06] pt-6 text-[12px] text-white/45 sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 Vaayu Athletics Inc. All rights reserved.</p>
          <p>
            Questions?{" "}
            <a
              href="mailto:support@fitfo.app"
              className="text-[var(--primary-bright)] transition hover:underline"
            >
              support@fitfo.app
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({
  title,
  links,
}: {
  title: string;
  links: { label: string; href: string; external?: boolean }[];
}) {
  return (
    <div>
      <h4
        className="text-[10px] font-bold uppercase tracking-[0.3em] text-[var(--primary-bright)]"
        style={{ fontFamily: "var(--font-sans)" }}
      >
        {title}
      </h4>
      <ul className="mt-3.5 space-y-2.5">
        {links.map((link) => (
          <li key={`${link.label}-${link.href}`}>
            {link.external ? (
              <a
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="text-[13px] text-white/65 transition hover:text-white"
              >
                {link.label}
              </a>
            ) : (
              <Link
                href={link.href}
                className="text-[13px] text-white/65 transition hover:text-white"
              >
                {link.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
