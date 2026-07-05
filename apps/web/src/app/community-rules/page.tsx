import type { Metadata } from "next";
import Link from "next/link";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

export const metadata: Metadata = {
  title: "Community Rules",
  description:
    "Fitfo Community Rules for fitness creators and the communities they build. Covers respect, health and safety, honest representation, content standards, platform integrity, intellectual property, creator rules, and enforcement.",
  alternates: {
    canonical: "/community-rules",
  },
};

export default function CommunityRulesPage() {
  return (
    <>
      <Nav />
      <main className="flex flex-1 flex-col">
        <section className="relative overflow-hidden">
          <div className="mx-auto max-w-3xl px-5 pb-16 pt-20 sm:px-8 sm:pb-20 sm:pt-28">
            <p
              className="text-[10px] font-black uppercase tracking-[0.3em] text-[var(--primary-bright)]"
              style={{ fontFamily: "var(--font-sans)" }}
            >
              Community
            </p>
            <h1
              className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] sm:text-5xl text-balance"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Community Rules.
            </h1>
            <p className="mt-5 text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
              Fitfo is a platform for fitness creators and the communities they
              build. These rules apply to all users of the Fitfo app and
              coaching platform, including subscribers and creators. They exist
              to keep the platform safe, useful, and worth using.
            </p>
            <p className="mt-3 text-[12px] text-[var(--text-muted)]">
              Effective date: June 29, 2026
            </p>
          </div>
        </section>

        <section>
          <article className="mx-auto max-w-3xl px-5 py-16 sm:px-8 sm:py-20">
            <Prose>
              <H2>1. Respect everyone</H2>
              <ul>
                <li>
                  Treat creators, coaches, and other community members with
                  respect.
                </li>
                <li>
                  Do not harass, bully, threaten, or demean other users in any
                  feature of the platform, including coaching dashboards,
                  feedback, and any messaging features.
                </li>
                <li>
                  Criticism of workout programming is fine. Personal attacks are
                  not.
                </li>
              </ul>

              <H2>2. Health and safety</H2>
              <ul>
                <li>
                  Do not share or encourage advice that could cause physical
                  harm, including dangerous dietary practices (extreme
                  restriction, cleanses, disordered eating), unsafe training
                  loads, or use of banned or illegal substances.
                </li>
                <li>
                  Do not make medical claims about workouts, supplements, or
                  coaching programs.
                </li>
                <li>
                  If you are a creator, do not prescribe exercise for conditions
                  you are not qualified to advise on.
                </li>
                <li>
                  If you are a subscriber experiencing a health emergency,
                  contact emergency services. Fitfo is not a medical service.
                </li>
              </ul>

              <H2>3. Honest representation</H2>
              <ul>
                <li>
                  Do not misrepresent your credentials, certifications, follower
                  counts, or results.
                </li>
                <li>
                  Do not use fake reviews, purchased followers, or manufactured
                  social proof to promote yourself or your programs on the
                  platform.
                </li>
                <li>
                  Do not impersonate another creator, coach, or Fitfo employee.
                </li>
              </ul>

              <H2>4. Content standards</H2>
              <ul>
                <li>
                  Do not post sexually explicit, graphically violent, or
                  otherwise harmful content.
                </li>
                <li>
                  Do not post content that promotes discrimination on the basis
                  of race, ethnicity, gender, religion, sexual orientation,
                  disability, or any other protected characteristic.
                </li>
                <li>
                  Do not upload or share content you do not have the right to
                  use, including copyrighted videos, images, or music.
                </li>
                <li>
                  Do not use Fitfo to spam other users or to promote products or
                  services unrelated to fitness.
                </li>
              </ul>

              <H2>5. Platform integrity</H2>
              <ul>
                <li>
                  Do not attempt to reverse engineer, scrape, or exploit
                  Fitfo&apos;s systems.
                </li>
                <li>
                  Do not use automated tools, bots, or scripts to interact with
                  the platform.
                </li>
                <li>
                  Do not circumvent paywalls, access controls, or subscription
                  verification.
                </li>
                <li>
                  Do not use Fitfo to conduct coaching transactions outside the
                  platform in a way designed to avoid Fitfo&apos;s revenue
                  share.
                </li>
              </ul>

              <H2>6. Intellectual property</H2>
              <ul>
                <li>
                  Respect the content rights of third-party creators whose
                  videos you import.
                </li>
                <li>
                  Do not claim ownership of workout content sourced from another
                  creator&apos;s public posts.
                </li>
                <li>
                  If you believe your content is being misused on Fitfo, contact{" "}
                  <a href="mailto:support@fitfo.app">support@fitfo.app</a> with the
                  relevant URL.
                </li>
              </ul>

              <H2>7. Creator-specific rules</H2>
              <p>
                <strong>7.1 Program accuracy.</strong>
              </p>
              <ul>
                <li>
                  Coaching programs must accurately represent what subscribers
                  will receive, including session frequency, content type, and
                  level of creator involvement.
                </li>
                <li>
                  Do not advertise live coaching, direct messaging, or
                  personalized feedback unless you are prepared to deliver it.
                </li>
              </ul>
              <p>
                <strong>7.2 Subscriber relationships.</strong>
              </p>
              <ul>
                <li>Treat your subscribers with professionalism and respect.</li>
                <li>
                  Do not collect payment outside of Fitfo&apos;s platform for
                  coaching services that fall within the scope of your Fitfo
                  program.
                </li>
                <li>
                  Respond to legitimate subscriber support inquiries in a
                  reasonable time.
                </li>
              </ul>

              <H2>8. Enforcement</H2>
              <p>Violations of these rules may result in:</p>
              <ul>
                <li>A warning and request to correct the behavior.</li>
                <li>
                  Temporary suspension of your account or coaching program.
                </li>
                <li>Permanent removal from the platform.</li>
              </ul>
              <p>
                We reserve the right to act on violations at our discretion. If
                you believe an enforcement action was made in error, contact{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>.
              </p>

              <H2>9. Reporting</H2>
              <p>
                If you encounter content or behavior that violates these rules,
                email <a href="mailto:support@fitfo.app">support@fitfo.app</a> with a
                description and any relevant links or screenshots. We review all
                reports and respond within two business days.
              </p>

              <H2>10. Changes</H2>
              <p>
                These rules may be updated as the platform grows. We will notify
                users of material changes via the app or email. Continued use of
                the platform after changes take effect constitutes acceptance.
              </p>

              <p className="!mt-10">
                Questions?{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>. See also our{" "}
                <Link
                  href="/terms"
                  className="text-[var(--primary-bright)] underline underline-offset-2"
                >
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link
                  href="/privacy"
                  className="text-[var(--primary-bright)] underline underline-offset-2"
                >
                  Privacy Policy
                </Link>
                .
              </p>
            </Prose>
          </article>
        </section>
      </main>
      <Footer />
    </>
  );
}

function Prose({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="
        space-y-4 text-[14px] leading-[1.7] text-[var(--text-secondary)]
        [&_strong]:text-[var(--text-primary)]
        [&_a]:text-[var(--primary-bright)] [&_a]:underline [&_a]:underline-offset-2
        [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_ul]:list-disc [&_ul]:marker:text-[var(--primary)]
        [&_li]:pl-1
      "
    >
      {children}
    </div>
  );
}

function H2({ children }: { children: React.ReactNode }) {
  return (
    <h2
      className="mt-10 scroll-mt-24 text-xl font-bold tracking-[-0.015em] text-[var(--text-primary)] sm:text-2xl"
      style={{ fontFamily: "var(--font-display)" }}
    >
      {children}
    </h2>
  );
}
