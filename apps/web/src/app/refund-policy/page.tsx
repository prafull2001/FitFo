import type { Metadata } from "next";
import Link from "next/link";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

export const metadata: Metadata = {
  title: "Refund and Cancellation Policy",
  description:
    "Fitfo Refund and Cancellation Policy. Covers the Fitfo iOS app (Apple In-App Purchase) and Fitfo coaching programs (Stripe), including subscription plans, automatic renewal, cancellation, card holds, refunds, and chargebacks.",
  alternates: {
    canonical: "/refund-policy",
  },
};

export default function RefundPolicyPage() {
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
              Refund &amp; Cancellation Policy.
            </h1>
            <p className="mt-5 text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
              Fitfo offers two distinct subscription products with separate
              billing and refund processes: the Fitfo iOS app (billed through
              Apple) and Fitfo coaching programs (billed through Stripe). Please
              read the section that applies to your subscription.
            </p>
            <p className="mt-3 text-[12px] text-[var(--text-muted)]">
              Effective date: July 7, 2026
            </p>
          </div>
        </section>

        <section>
          <article className="mx-auto max-w-3xl px-5 py-16 sm:px-8 sm:py-20">
            <Prose>
              <H2>Part A: Fitfo iOS App (Apple In-App Purchase)</H2>

              <H3>A1. Subscription plans</H3>
              <p>The Fitfo iOS app offers:</p>
              <ul>
                <li>
                  <strong>Fitfo Monthly:</strong> $9.99 USD per month
                </li>
                <li>
                  <strong>Fitfo Annual:</strong> $49.99 USD per year
                </li>
              </ul>
              <p>
                Fitfo Pro is billed through Apple&apos;s In-App Purchase system.
                Eligible new subscribers may receive a 3-day free trial before
                the first charge. Trial availability is shown in the App Store
                before you confirm.
              </p>

              <H3>A2. Automatic renewal</H3>
              <p>
                Your app subscription automatically renews at the end of each
                billing period unless you cancel at least 24 hours before the
                renewal date. Your Apple ID will be charged within 24 hours
                prior to renewal.
              </p>

              <H3>A3. How to cancel your app subscription</H3>
              <p>
                Cancel at any time through: Settings &gt; [Your Name] &gt;
                Subscriptions &gt; Fitfo, or visit{" "}
                <a
                  href="https://apps.apple.com/account/subscriptions"
                  target="_blank"
                  rel="noreferrer"
                >
                  apps.apple.com/account/subscriptions
                </a>
                . Cancellation takes effect at the end of the current billing
                period. You retain access to paid features until that date.
                Deleting the Fitfo app does not cancel your subscription.
              </p>

              <H3>A4. Refunds for the iOS app</H3>
              <p>
                All app subscription payments are processed by Apple. We do not
                issue refunds directly for Apple In-App Purchases. To request a
                refund:
              </p>
              <ul>
                <li>
                  Visit{" "}
                  <a
                    href="https://reportaproblem.apple.com"
                    target="_blank"
                    rel="noreferrer"
                  >
                    reportaproblem.apple.com
                  </a>
                </li>
                <li>Sign in with your Apple ID</li>
                <li>
                  Select the Fitfo charge and follow Apple&apos;s refund
                  instructions
                </li>
              </ul>
              <p>
                Apple&apos;s refund decisions are final and governed by
                Apple&apos;s own refund policies. We are unable to override
                Apple&apos;s decisions on app subscription refunds. See the
                general refund eligibility section below.
              </p>

              <H2>Part B: Fitfo Coaching Programs (Stripe)</H2>

              <H3>B1. How coaching billing works</H3>
              <p>
                Coaching program subscriptions are billed through Stripe. When
                you enroll in a coaching program, you provide your payment
                information directly to Stripe&apos;s secure interface. Fitfo
                never stores your full card number, CVV, or billing address.
              </p>

              <H3>B2. Card holds</H3>
              <p>
                When you enroll in a coaching program, Fitfo initiates an
                authorization hold of up to $100 on your payment method through
                Stripe to verify it is valid. This is not a charge.
              </p>
              <ul>
                <li>
                  If you cancel before your trial or enrollment period converts
                  to a paid subscription, the hold is released automatically.
                </li>
                <li>
                  If you convert to a paid subscription, the hold is applied as
                  a credit toward your first payment.
                </li>
              </ul>
              <p>
                Holds typically appear within 1 to 3 business days. Release
                timing varies by financial institution and may take 5 to 7
                business days.
              </p>
              <p>
                If you have questions about a hold, contact your bank or email{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>.
              </p>

              <H3>B3. Automatic renewal (coaching)</H3>
              <p>
                Coaching subscriptions renew automatically at the end of each
                billing period. You will receive a renewal reminder via email
                before each charge.
              </p>

              <H3>B4. How to cancel your coaching subscription</H3>
              <p>
                Cancel at any time through your coaching dashboard at{" "}
                <Link href="/coaching/dashboard">
                  fitfo.app/coaching/dashboard
                </Link>
                , or by emailing{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>. Cancellation
                takes effect at the end of the current billing period. You
                retain access to the coaching program until that date.
              </p>

              <H3>B5. Refunds for coaching programs</H3>
              <p>
                Coaching program refund requests are reviewed by Vaayu Athletics Inc
                on a case-by-case basis. To be considered for a refund:
              </p>
              <ul>
                <li>
                  Contact us at{" "}
                  <a href="mailto:support@fitfo.app">support@fitfo.app</a> within 7
                  days of the charge you are disputing.
                </li>
                <li>
                  Include your account email, the program name, the charge date,
                  and a brief description of your concern.
                </li>
              </ul>
              <p>
                We do not guarantee refunds but will work in good faith to
                resolve legitimate issues. Approved refunds are processed
                through Stripe and typically appear on your statement within 5
                to 10 business days.
              </p>
              <p>We generally do not issue refunds for:</p>
              <ul>
                <li>
                  Charges that occurred because you did not cancel before the
                  renewal date.
                </li>
                <li>Partial billing periods.</li>
                <li>
                  Dissatisfaction with creator content that was accurately
                  described at enrollment.
                </li>
                <li>
                  Accounts that have used any Fitfo service for more than three
                  (3) days (see general refund eligibility below).
                </li>
              </ul>

              <H3>B6. Disputes and chargebacks</H3>
              <p>
                If you believe a charge was made in error, please contact us at{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a> before
                initiating a chargeback with your bank. We can often resolve
                billing errors faster than the chargeback process. Fraudulent or
                unwarranted chargebacks may result in suspension of your Fitfo
                account.
              </p>

              <H2>General refund eligibility (all services)</H2>
              <p>
                If you have used any Fitfo service—including the mobile app,
                website, or coaching platform—for more than three (3) days,
                you are not eligible for a refund, except where required by
                applicable law.
              </p>

              <H2>Contact</H2>
              <p>
                Questions about billing or refunds? Email{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>. We respond
                within one business day. See also our{" "}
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

function H3({ children }: { children: React.ReactNode }) {
  return (
    <h3
      className="mt-7 scroll-mt-24 text-base font-bold tracking-[-0.01em] text-[var(--text-primary)] sm:text-lg"
      style={{ fontFamily: "var(--font-display)" }}
    >
      {children}
    </h3>
  );
}
