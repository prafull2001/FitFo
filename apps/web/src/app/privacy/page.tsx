import type { Metadata } from "next";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "Fitfo privacy policy covering workout imports, account data, SMS sign-in and text messaging disclosures, Apple Sign-In, app subscriptions (Apple), coaching subscriptions and card holds (Stripe), saved workouts, logged sessions, and account deletion.",
  alternates: {
    canonical: "/privacy",
  },
};

export default function PrivacyPage() {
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
              Privacy
            </p>
            <h1
              className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] sm:text-5xl text-balance"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Privacy Policy.
            </h1>
            <p className="mt-5 text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
              Fitfo is built by a small team that trains every day. This policy
              explains, in plain English, what we collect, why, who touches it,
              and how to get rid of it whenever you want.
            </p>
            <p className="mt-3 text-[12px] text-[var(--text-muted)]">
              Effective date: June 29, 2026
            </p>
          </div>
        </section>

        <section>
          <article className="mx-auto max-w-3xl px-5 py-16 sm:px-8 sm:py-20">
            <Prose>
              <H2>1. TL;DR</H2>
              <ul>
                <li>
                  We collect the minimum needed to sign you in, run the app, and
                  operate coaching programs.
                </li>
                <li>
                  We do not sell your data and we do not run advertising or
                  third-party ad SDKs.
                </li>
                <li>
                  Coaching subscriptions are processed by Stripe. App
                  subscriptions are processed by Apple. We never see or store
                  your card details.
                </li>
                <li>
                  You can delete your account and all associated data from
                  inside the app at any time.
                </li>
                <li>
                  Questions? Email{" "}
                  <a href="mailto:support@fitfo.app">support@fitfo.app</a>.
                </li>
              </ul>

              <H2>2. Who we are</H2>
              <p>
                &ldquo;Fitfo,&rdquo; &ldquo;we,&rdquo; &ldquo;us,&rdquo; and
                &ldquo;our&rdquo; refer to <strong>Vaayu Athletics Inc</strong>,
                a US-based company that operates the Fitfo mobile app, the
                website at fitfo.app, and the Fitfo coaching platform at
                fitfo.app/coaching. You can reach us at{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>.
              </p>

              <H2>3. What we collect</H2>
              <p>
                Fitfo collects only the information needed to authenticate you,
                operate the app, and facilitate coaching services.
              </p>

              <H3>3.1 App users</H3>
              <ul>
                <li>
                  <strong>Account and contact info:</strong> your phone number
                  (SMS sign-in) or name and email (Sign in with Apple). If Apple
                  relays a private email, that private relay is what we store.
                </li>
                <li>
                  <strong>Profile and onboarding:</strong> goals, training
                  split, days per week, weight, height, experience level, and
                  age you enter during onboarding.
                </li>
                <li>
                  <strong>Workout content:</strong> workouts you save, schedule,
                  or create; sessions you log (sets, reps, weights, durations,
                  notes, completion timestamps); body-weight entries.
                </li>
                <li>
                  <strong>Source URLs:</strong> TikTok and Instagram Reel URLs
                  you share into the app, plus the extracted metadata and
                  transcript we generate from them.
                </li>
                <li>
                  <strong>App subscription status:</strong> whether you have an
                  active subscription or trial, which plan (monthly or annual),
                  the start and renewal dates, and an anonymous identifier from
                  Apple and RevenueCat to verify your subscription. We do{" "}
                  <strong>NOT</strong> receive, see, or store your credit card
                  number, billing address, or any payment method details. All
                  payment data is handled exclusively by Apple.
                </li>
                <li>
                  <strong>Device identifiers:</strong> a user ID we assign to
                  your account, plus an anonymous identifier from RevenueCat
                  used solely to track subscription entitlements. We do not use
                  Apple&apos;s advertising identifier (IDFA) and do not
                  integrate any advertising SDKs.
                </li>
                <li>
                  <strong>Apple Sign-In refresh token:</strong> stored solely so
                  we can revoke the token with Apple when you delete your
                  account, as required by App Store Guideline 5.1.1(v).
                </li>
              </ul>

              <H3>3.2 Coaching platform users and creators</H3>
              <ul>
                <li>
                  Name and email address provided when you join or claim a
                  coaching profile.
                </li>
                <li>
                  <strong>Payment information:</strong> coaching subscriptions
                  and program purchases are processed by Stripe. We receive
                  confirmation of payment status and a transaction ID. We do not
                  see or store your full card number, CVV, expiration date, or
                  billing address. Those are handled exclusively by Stripe&apos;s
                  PCI-DSS-compliant infrastructure.
                </li>
                <li>
                  <strong>Coaching subscription details:</strong> which program
                  you are enrolled in, the creator whose program you follow,
                  billing period, renewal dates, and subscription status.
                </li>
                <li>
                  <strong>Creator profile details:</strong> for creators who
                  claim a coaching profile, we collect your username, bio, linked
                  social handles, and any program content (workouts, schedules,
                  descriptions) you publish on the platform.
                </li>
                <li>
                  <strong>Coaching hold authorization:</strong> when you start a
                  coaching program, we initiate a temporary card hold (up to
                  $100) through Stripe to verify a valid payment method before
                  your first billing date. This hold is released and not captured
                  unless you convert to a paid subscription. See Section 7 for
                  details.
                </li>
                <li>
                  <strong>Training and progress data:</strong> sessions logged
                  within a creator&apos;s coaching program, including sets, reps,
                  weights, durations, and notes.
                </li>
              </ul>

              <H3>3.3 What we do not collect</H3>
              <ul>
                <li>
                  Precise or coarse location, contacts, photos, videos (beyond
                  URLs you share), microphone audio, or HealthKit data.
                </li>
                <li>
                  Payment card numbers, CVV codes, expiration dates, or billing
                  addresses for either app or coaching subscriptions.
                </li>
                <li>Third-party advertising or tracking SDK data.</li>
              </ul>

              <H2>4. How we use your information</H2>
              <ul>
                <li>
                  Authenticate you via SMS one-time codes or Sign in with Apple.
                </li>
                <li>
                  Store and display the workouts, sessions, and notes you create.
                </li>
                <li>
                  Process TikTok and Instagram URLs you submit by fetching public
                  metadata, transcribing audio, and running OCR on frames to
                  extract exercise data.
                </li>
                <li>
                  Validate and manage your app subscription status so we can
                  grant or restrict access to paid features.
                </li>
                <li>
                  Process and manage coaching program enrollments, including
                  initiating and releasing card holds, billing, and access
                  control.
                </li>
                <li>
                  Allow creators to publish coaching programs, track enrollment,
                  and view aggregated (not individual) progress summaries.
                </li>
                <li>Respond to support requests.</li>
                <li>Protect against abuse and comply with legal obligations.</li>
              </ul>
              <p>
                We never use your data for advertising, profiling for
                third-party advertisers, or sale to data brokers.
              </p>

              <H2>5. Third-party services (sub-processors)</H2>
              <ul>
                <li>
                  <strong>Supabase:</strong> database and file storage for
                  profiles, workouts, and session logs (hosted on AWS in the
                  United States).
                </li>
                <li>
                  <strong>Twilio Verify:</strong> sending SMS one-time
                  verification codes to your phone number.
                </li>
                <li>
                  <strong>Apple:</strong> Sign in with Apple authentication and
                  In-App Purchase processing for app subscriptions.
                </li>
                <li>
                  <strong>RevenueCat:</strong> validates your Apple app
                  subscription status. Receives an anonymous user identifier and
                  transaction details. Does not receive your name, email, phone,
                  or card information.
                </li>
                <li>
                  <strong>Stripe:</strong> processes all coaching platform
                  payments and card holds. Stripe is PCI-DSS Level 1 certified.
                  Stripe&apos;s privacy policy is at{" "}
                  <a
                    href="https://stripe.com/privacy"
                    target="_blank"
                    rel="noreferrer"
                  >
                    stripe.com/privacy
                  </a>
                  .
                </li>
                <li>
                  <strong>Apify:</strong> fetches public metadata from TikTok and
                  Instagram URLs you submit.
                </li>
                <li>
                  <strong>OpenAI:</strong> runs transcription, OCR, and
                  language-model processing on video/audio content you submit.
                </li>
                <li>
                  <strong>DigitalOcean:</strong> hosts our API servers.
                </li>
              </ul>
              <p>
                These providers are contractually required to handle data only
                on our behalf and in line with their own privacy terms. We do
                not sell data to any of them.
              </p>

              <H2>6. SMS and text messaging</H2>
              <p>
                If you provide a mobile phone number, Fitfo may send you SMS
                messages for account verification, coaching program updates, and
                related service notifications. If you opt in to marketing
                messages, we may also send launch announcements and promotional
                updates about coaching programs.
              </p>
              <p>
                <strong>Mobile number non-sharing.</strong> We do not sell,
                rent, loan, or share your mobile phone number with third parties
                for their own marketing or promotional purposes. Your number is
                used only to deliver Fitfo messages as described in this policy
                and is shared with our SMS delivery providers (such as Twilio
                and Sendblue) solely to transmit messages on our behalf.
              </p>
              <p>
                <strong>Message frequency.</strong> Message frequency varies.
                You may receive one-time verification codes when signing in,
                occasional transactional messages related to your account or
                coaching enrollment, and—if you opt in—recurring promotional
                messages during launch or enrollment periods. During active
                launch windows you may receive several messages in a short
                period.
              </p>
              <p>
                <strong>Message and data rates.</strong> Message and data rates
                may apply. Check with your mobile carrier for details about your
                plan.
              </p>

              <H2>7. Card holds for coaching programs</H2>
              <p>
                When you enroll in a coaching program, Fitfo (via Stripe)
                initiates a temporary authorization hold of up to $100 on your
                payment method to verify that it is valid before your first
                charge. This is a hold, not a charge. The hold will be:
              </p>
              <ul>
                <li>
                  Released automatically if you cancel before the trial period
                  ends.
                </li>
                <li>
                  Applied as a credit toward your first billing period if you
                  convert to a paid subscription.
                </li>
              </ul>
              <p>
                Holds typically appear in your bank statement within 1 to 3
                business days and are released within 5 to 7 business days if not
                converted to a charge, depending on your financial institution.
              </p>

              <H2>8. How long we keep data</H2>
              <p>
                We keep your data for as long as your account is active. When you
                delete your account we immediately and permanently remove your
                profile, workouts, sessions, and body-weight entries from
                Supabase. Some server logs or backups may persist for up to 30
                days before being fully expunged.
              </p>
              <p>
                Coaching subscription and payment records held by Stripe and
                RevenueCat may be retained for up to 7 years for tax, accounting,
                and legal compliance. These records contain transaction IDs but
                not full card details.
              </p>

              <H2>9. Your rights</H2>
              <ul>
                <li>
                  <strong>Access or export your data:</strong> email us and we
                  will send you a copy within 30 days.
                </li>
                <li>
                  <strong>Correct inaccurate data:</strong> most fields are
                  editable directly inside the app.
                </li>
                <li>
                  <strong>Delete your account and all associated data:</strong>{" "}
                  use <em>Profile → Delete Account</em> inside the app, or email
                  us.
                </li>
                <li>
                  <strong>Manage your app subscription:</strong> through your
                  Apple ID settings (Settings → [Your Name] → Subscriptions).
                  Deleting the Fitfo app does not cancel your subscription.
                </li>
                <li>
                  <strong>Manage your coaching subscription:</strong> through the
                  Fitfo coaching dashboard at{" "}
                  <a href="/coaching/dashboard">fitfo.app/coaching/dashboard</a>{" "}
                  or by emailing{" "}
                  <a href="mailto:support@fitfo.app">support@fitfo.app</a>.
                </li>
              </ul>
              <p>
                Residents of California (CCPA/CPRA), the EEA/UK (GDPR), and other
                jurisdictions with equivalent laws are entitled to the same
                rights above without charge. We do not sell or share personal
                information for cross-context behavioral advertising.
              </p>

              <H2>10. Children</H2>
              <p>
                Fitfo is not directed to children under 13 and we do not
                knowingly collect personal information from anyone under 13. If
                you believe a child has provided us data, email us and we will
                delete it.
              </p>

              <H2>11. International transfers</H2>
              <p>
                Our servers and sub-processors are primarily located in the
                United States. If you access Fitfo from outside the US, you
                consent to your data being transferred to and processed in the
                US under the safeguards described in this policy.
              </p>

              <H2>12. Security</H2>
              <p>
                All traffic between your device and our servers uses HTTPS/TLS.
                Stored data is encrypted at rest by our infrastructure providers.
                Access to production data is limited to a small number of
                engineers using least-privilege credentials. Payment data is
                never transmitted to or stored on our servers; it is handled
                exclusively by Apple (app subscriptions) and Stripe (coaching
                subscriptions).
              </p>

              <H2>13. Third-party content (TikTok / Instagram videos)</H2>
              <p>
                Fitfo does not host or redistribute third-party video content.
                When you share a TikTok or Instagram video into Fitfo, we fetch
                public metadata, transcribe audio, and run OCR on frames to
                extract factual exercise information. We always link back to the
                original post inside the app. Creators who want their content
                excluded from the service can email{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a> with the URL
                and we will remove it.
              </p>

              <H2>14. Apple App Tracking Transparency (ATT) and advertising</H2>
              <p>
                Fitfo does <strong>not</strong> run third-party advertising SDKs
                or sell your personal information for cross-context behavioral
                advertising. We do not use the Identifier for Advertisers (IDFA).
                If we introduce optional analytics that could trigger an Apple
                privacy prompt in the future, we will describe it here and in the
                app before enabling it.
              </p>

              <H2>15. Changes to this policy</H2>
              <p>
                We will update this page if our practices change. Material
                changes will be communicated via the app or email before they
                take effect.
              </p>

              <H2>16. Contact</H2>
              <p>
                Questions, requests, or concerns? Email{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a>. We respond
                within one business day.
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
        [&_em]:not-italic [&_em]:text-[var(--text-primary)]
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
      className="mt-6 text-base font-bold tracking-[-0.005em] text-[var(--text-primary)]"
      style={{ fontFamily: "var(--font-display)" }}
    >
      {children}
    </h3>
  );
}
