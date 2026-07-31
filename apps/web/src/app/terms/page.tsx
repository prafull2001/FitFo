import type { Metadata } from "next";
import Link from "next/link";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms of Service for Fitfo by Vaayu Athletics Inc. Covers acceptable use, app subscriptions (Apple), coaching subscriptions (Stripe), creator terms, intellectual property, limitations, and governing law (Florida).",
  alternates: {
    canonical: "/terms",
  },
};

export default function TermsPage() {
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
              Legal
            </p>
            <h1
              className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] sm:text-5xl text-balance"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Terms of Service.
            </h1>
            <p className="mt-5 text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
              These Terms govern your use of the Fitfo mobile application,
              website at fitfo.app, and coaching platform at fitfo.app/coaching,
              all operated by <strong>Vaayu Athletics Inc</strong>{" "}
              (&ldquo;Fitfo,&rdquo; &ldquo;we,&rdquo; &ldquo;us&rdquo;). By
              creating an account or using the service, you agree to them.
            </p>
            <p className="mt-3 text-[12px] text-[var(--text-muted)]">
              Effective date: July 7, 2026
            </p>
          </div>
        </section>

        <section>
          <article className="mx-auto max-w-3xl px-5 py-16 sm:px-8 sm:py-20">
            <Prose>
              <H2>1. The service</H2>
              <p>
                Fitfo provides tools to import factual workout information from
                public TikTok and Instagram content you choose to share into the
                app, organize and schedule training, log sessions, and access
                creator-led coaching programs. The service may change as we
                improve the product; we may add or remove features with
                reasonable notice when material.
              </p>

              <H2>2. Eligibility and accounts</H2>
              <p>
                You must be able to form a binding contract in your jurisdiction
                and meet the minimum age required by the App Store in your
                region. You are responsible for your account credentials and
                for all activity under your account. Notify us at{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a> if you
                suspect unauthorized access.
              </p>

              <H2>3. User content and third-party videos</H2>
              <p>
                You retain ownership of content you create in Fitfo (logged
                sets, edits, notes, and coaching program content). You grant us
                a limited license to host, process, and display that content
                solely to operate the service for you.
              </p>
              <p>
                <strong>Third-party media.</strong> Fitfo does not claim
                ownership of TikTok, Instagram, or other third-party videos or
                posts. You represent that you only submit URLs or shares you are
                permitted to use and that your use complies with the platforms’
                terms. We extract factual exercise data (exercise names, sets,
                reps, rest) and link back to the original source; we do not host
                or redistribute full video files.
              </p>

              <H2>4. Acceptable use</H2>
              <p>You agree not to:</p>
              <ul>
                <li>Use Fitfo in violation of law or the rights of others.</li>
                <li>
                  Attempt to scrape, reverse engineer, or overload our systems.
                </li>
                <li>
                  Submit malware, unlawful content, or content you do not have a
                  right to analyze.
                </li>
                <li>
                  Circumvent payment, access controls, or security measures.
                </li>
                <li>
                  Use the service to harass creators or misuse their content
                  beyond personal training.
                </li>
                <li>
                  Misrepresent yourself as a creator, coach, or Fitfo employee.
                </li>
                <li>
                  Use the coaching platform to conduct transactions or
                  communications outside of Fitfo&apos;s systems.
                </li>
              </ul>

              <H2>5. AI-generated and parsed workouts</H2>
              <p>
                Workouts produced from video or audio are generated using
                automated methods and may be incomplete or inaccurate. They are
                for informational purposes only and are <strong>not</strong>{" "}
                medical, physical therapy, or professional coaching advice. You
                alone are responsible for how you train. Always consult a
                qualified professional if you have health concerns.
              </p>

              <H2>6. App subscriptions (Apple In-App Purchase)</H2>
              <p>
                <strong>6.1 Subscription plans.</strong>
              </p>
              <ul>
                <li>
                  <strong>Fitfo Monthly:</strong> $9.99 USD per month
                </li>
                <li>
                  <strong>Fitfo Annual:</strong> $49.99 USD per year
                  (approximately $4.17 per month)
                </li>
              </ul>
              <p>
                Prices may vary by region and are displayed in your local
                currency on the App Store before purchase.
              </p>

              <p>
                <strong>6.2 Billing and free trial.</strong> Payment is processed
                through Apple&apos;s In-App Purchase system. Eligible new
                subscribers may receive a 3-day free trial before the first
                charge. Trial availability and pricing are shown in the App Store
                before you confirm. If you do not cancel at least 24 hours before
                the trial ends, your subscription converts to a paid plan and
                your Apple ID is charged at the then-current rate.
              </p>

              <p>
                <strong>6.3 Automatic renewal.</strong> Your subscription
                automatically renews at the end of each billing period unless
                you cancel at least 24 hours before the end of the current
                period. Your Apple ID account will be charged for renewal within
                24 hours prior to the end of the current period.
              </p>

              <p>
                <strong>6.4 Managing and canceling your app subscription.</strong>{" "}
                You can manage, turn off auto-renewal, or cancel at any time
                through: Settings &gt; [Your Name] &gt; Subscriptions &gt;
                Fitfo, or at{" "}
                <a
                  href="https://apps.apple.com/account/subscriptions"
                  target="_blank"
                  rel="noreferrer"
                >
                  apps.apple.com/account/subscriptions
                </a>
                . Cancellation takes effect at the end of your current billing
                period. Deleting the Fitfo app does not cancel your
                subscription.
              </p>

              <p>
                <strong>6.5 Refunds (app).</strong> All app subscription
                payments are processed by Apple. Refund requests are handled by
                Apple at{" "}
                <a
                  href="https://reportaproblem.apple.com"
                  target="_blank"
                  rel="noreferrer"
                >
                  reportaproblem.apple.com
                </a>
                . We do not issue refunds directly for Apple app subscriptions,
                except where required by law. See Section 7.7 for general refund
                eligibility.
              </p>

              <H2>7. Coaching platform subscriptions and billing (Stripe)</H2>
              <p>
                For purposes of these Terms, an <strong>Expert</strong> is any
                individual who offers coaching through their product on the
                Fitfo platform. Fitfo does not verify, endorse, or guarantee
                that any Expert has the skillset, knowledge, qualifications, or
                credentials needed to provide coaching. You are solely
                responsible for determining whether an Expert is appropriate for
                your goals before enrolling in any coaching program.
              </p>
              <p>
                <strong>7.1 How coaching billing works.</strong> Coaching
                programs on the Fitfo platform are offered by independent
                creators and priced at their discretion. Coaching subscription
                payments are processed by Stripe, not by Apple. When you enroll
                in a coaching program, you provide your payment details directly
                to Stripe&apos;s secure interface. Fitfo does not see or store
                your full card number, CVV, expiration date, or billing address.
              </p>

              <p>
                <strong>7.2 Card holds.</strong> When you begin a coaching
                program trial or enrollment, Fitfo initiates a temporary
                authorization hold of up to $100 on your payment method through
                Stripe to verify a valid payment method. This hold is not a
                charge. It will be:
              </p>
              <ul>
                <li>
                  Released automatically if you cancel before the trial or
                  enrollment period converts to a paid subscription.
                </li>
                <li>
                  Applied as a credit toward your first billing period if you
                  convert to a paid subscription.
                </li>
              </ul>
              <p>
                Holds typically appear on your bank statement within 1 to 3
                business days. Release timing depends on your financial
                institution and may take 5 to 7 business days.
              </p>

              <p>
                <strong>7.3 Automatic renewal (coaching).</strong> Coaching
                subscriptions automatically renew at the end of each billing
                period unless you cancel at least 24 hours before the renewal
                date. You will be notified of upcoming renewals via email.
              </p>

              <p>
                <strong>
                  7.4 Managing and canceling your coaching subscription.
                </strong>{" "}
                You can manage or cancel your coaching subscription at any time
                through the coaching cancel form at{" "}
                <Link href="/coaching/cancel">fitfo.app/coaching/cancel</Link>{" "}
                or by emailing{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>. Cancellation
                takes effect at the end of the current billing period. You
                retain access to the program until the period ends.
              </p>

              <p>
                <strong>7.5 Refunds (coaching).</strong> Coaching subscription
                refunds are handled on a case-by-case basis by Vaayu Athletics Inc.
                If you are dissatisfied with a coaching program, contact us
                at <a href="mailto:support@fitfo.app">support@fitfo.app</a> within 7
                days of a charge and we will review your request. We do not
                guarantee refunds but will work in good faith to resolve
                legitimate concerns. Refunds for coaching subscriptions, if
                approved, are processed through Stripe and may take 5 to 10
                business days to appear on your statement. See Section 7.7 for
                general refund eligibility.
              </p>

              <p>
                <strong>7.6 Price changes (coaching).</strong> Creators may
                adjust their program pricing with 14 days&apos; notice. We will
                notify you of any price changes affecting your active
                subscription before the change takes effect. If you do not
                accept the new price, you may cancel before the next renewal
                date.
              </p>

              <p>
                <strong>7.7 Refund eligibility (all services).</strong> If you
                have used any Fitfo service—including the mobile app, website,
                or coaching platform—for more than three (3) days, you are not
                eligible for a refund, except where required by applicable law.
              </p>

              <H2>8. Creator terms</H2>
              <p>
                If you claim a creator coaching profile on Fitfo, you
                additionally agree that:
              </p>
              <ul>
                <li>
                  You are responsible for the accuracy, legality, and
                  appropriateness of all program content you publish.
                </li>
                <li>
                  You will not misrepresent your credentials, certifications, or
                  coaching qualifications.
                </li>
                <li>
                  You will not instruct followers to train in ways that are
                  unsafe or that you are not qualified to prescribe.
                </li>
                <li>
                  Fitfo takes a revenue share from coaching program
                  subscriptions as disclosed at onboarding. The current revenue
                  split is shown in your creator dashboard.
                </li>
                <li>
                  You grant Fitfo a limited license to display, promote, and
                  distribute your coaching program content on the platform.
                </li>
                <li>
                  You may not use the platform to direct followers to competing
                  payment or coaching platforms in a way designed to circumvent
                  Fitfo&apos;s revenue share.
                </li>
              </ul>

              <H2>9. Intellectual property</H2>
              <p>
                Fitfo&apos;s name, logo, UI, and software (excluding your data)
                are owned by Vaayu Athletics Inc or its licensors. We grant you a
                personal, non-exclusive, non-transferable license to use the app
                according to these Terms. You may not copy our product,
                trademarks, or branding except as allowed by law or with our
                written consent.
              </p>

              <H2>10. Disclaimers</H2>
              <p>
                THE SERVICE IS PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS
                AVAILABLE.&rdquo; TO THE MAXIMUM EXTENT PERMITTED BY LAW, WE
                DISCLAIM ALL WARRANTIES, WHETHER EXPRESS OR IMPLIED, INCLUDING
                MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND
                NON-INFRINGEMENT. WE DO NOT WARRANT THAT THE SERVICE WILL BE
                ERROR-FREE OR UNINTERRUPTED. COACHING PROGRAMS ARE OFFERED BY
                INDEPENDENT CREATORS; FITFO DOES NOT GUARANTEE ANY HEALTH,
                FITNESS, OR PERFORMANCE OUTCOME.
              </p>

              <H2>11. Limitation of liability</H2>
              <p>
                TO THE MAXIMUM EXTENT PERMITTED BY LAW, VAAYU ATHLETICS LLC AND
                ITS AFFILIATES WILL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL,
                SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR ANY LOSS OF
                PROFITS, DATA, OR GOODWILL, ARISING FROM YOUR USE OF FITFO.
                OUR TOTAL LIABILITY FOR ANY CLAIM ARISING OUT OF THESE TERMS OR
                THE SERVICE IS LIMITED TO THE GREATER OF (A) THE AMOUNTS YOU PAID
                US IN THE TWELVE (12) MONTHS BEFORE THE CLAIM OR (B) FIFTY U.S.
                DOLLARS (USD $50). SOME JURISDICTIONS DO NOT ALLOW CERTAIN
                LIMITATIONS; IN THOSE CASES, OUR LIABILITY IS LIMITED TO THE
                FULLEST EXTENT PERMITTED BY LAW.
              </p>

              <H2>12. Indemnity</H2>
              <p>
                You will defend and indemnify Vaayu Athletics Inc and its
                officers, directors, and employees against any third-party
                claims, damages, or expenses (including reasonable attorneys’
                fees) arising from your misuse of the service, your user
                content, or your violation of these Terms or applicable law.
              </p>

              <H2>13. Suspension and termination</H2>
              <p>
                We may suspend or terminate your access if you breach these
                Terms, create risk or legal exposure, or if we discontinue the
                service. You may stop using Fitfo at any time. Provisions that by
                their nature should survive (disclaimers, limitations, indemnity,
                governing law) will survive termination.
              </p>

              <H2>14. Dispute resolution and governing law</H2>
              <p>
                These Terms are governed by the laws of the{" "}
                <strong>State of Florida</strong>, without regard to conflict-of-law
                rules, except where mandatory consumer protections in your country
                apply. You agree that the state and federal courts located in{" "}
                <strong>Miami-Dade County, Florida</strong> have exclusive
                jurisdiction over disputes, subject to any non-waivable rights you
                have to bring claims in your home jurisdiction under applicable law.
              </p>
              <p>
                If you are a consumer in the EU, UK, or another region with
                mandatory venue rules, nothing here limits your ability to bring
                a dispute in your country of residence where required by law.
              </p>

              <H2>15. Changes</H2>
              <p>
                We may update these Terms from time to time. We will post the
                revised version on this page and update the effective date.
                Material changes, including changes to subscription pricing
                or billing terms, will also be communicated through the app
                or by email.
              </p>

              <H2>16. Contact</H2>
              <p>
                Questions? Email{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>. For privacy
                matters, see our{" "}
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
