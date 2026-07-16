import type { Metadata } from "next";
import Link from "next/link";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

export const metadata: Metadata = {
  title: "Coaching Disclaimer",
  description:
    "Fitfo Coaching Disclaimer. Coaching programs are creator-led and not clinically supervised, do not constitute medical advice, and carry inherent risks. Read before enrolling in any coaching program on Fitfo.",
  alternates: {
    canonical: "/coaching-disclaimer",
  },
};

export default function CoachingDisclaimerPage() {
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
              Coaching Disclaimer.
            </h1>
            <p className="mt-5 text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
              Please read this disclaimer carefully before enrolling in any
              coaching program on the Fitfo platform.
            </p>
            <p className="mt-3 text-[12px] text-[var(--text-muted)]">
              Effective date: June 29, 2026
            </p>
          </div>
        </section>

        <section>
          <article className="mx-auto max-w-3xl px-5 py-16 sm:px-8 sm:py-20">
            <Prose>
              <H2>1. Creator-led, not clinically supervised</H2>
              <p>
                Coaching programs on Fitfo are created and delivered by
                independent fitness creators, influencers, and personal
                trainers, not by licensed physicians, physical therapists,
                registered dietitians, or mental health professionals. Fitfo
                does not verify, endorse, or supervise any creator&apos;s
                credentials, certifications, or qualifications. You are
                responsible for independently evaluating the suitability of any
                program or creator before enrolling.
              </p>

              <H2>2. Not medical or clinical advice</H2>
              <p>
                Nothing on the Fitfo platform, including workout programs,
                coaching messages, AI-generated content, progress tracking, or
                any communication from a creator, constitutes medical advice,
                diagnosis, treatment, or physical therapy. Content is provided
                for informational and general fitness purposes only. Do not use
                Fitfo as a substitute for professional medical, nutritional, or
                mental health care.
              </p>

              <H2>3. Consult a professional before starting</H2>
              <p>
                Before beginning any new exercise program, including any program
                on Fitfo, you should consult a licensed physician or qualified
                healthcare provider, especially if you:
              </p>
              <ul>
                <li>
                  Have or suspect you may have a medical condition (including
                  cardiovascular, metabolic, orthopedic, or respiratory
                  conditions).
                </li>
                <li>Are pregnant or postpartum.</li>
                <li>Are recovering from an injury, illness, or surgery.</li>
                <li>Are under 18 years of age.</li>
                <li>Have not exercised regularly in the past 12 months.</li>
              </ul>

              <H2>4. Assumption of risk</H2>
              <p>
                Exercise involves inherent risks, including but not limited to
                muscular strain, joint injury, cardiovascular stress, and in
                rare cases serious injury or death. By enrolling in a coaching
                program and following workouts on Fitfo, you voluntarily assume
                all such risks. Fitfo and the program&apos;s creator are not
                liable for any injury or adverse outcome that results from
                following program content.
              </p>

              <H2>5. No guaranteed results</H2>
              <p>
                Fitness and health outcomes vary based on individual factors
                including genetics, consistency, nutrition, sleep, recovery, and
                pre-existing conditions. Fitfo and the creators on our platform
                make no guarantees regarding weight loss, performance
                improvement, muscle gain, or any other health or fitness
                outcome. Testimonials and creator results represent individual
                experiences and are not typical or guaranteed.
              </p>

              <H2>6. AI-generated content</H2>
              <p>
                Some workouts and program content on Fitfo are generated or
                parsed by artificial intelligence from creator videos and social
                media content. This content may be incomplete, inaccurate, or
                unsuitable for your individual fitness level. Always apply your
                own judgment before performing any exercise. If an exercise
                feels unsafe or causes pain, stop immediately and consult a
                professional.
              </p>

              <H2>7. Creator independence</H2>
              <p>
                Creators on the Fitfo platform operate independently. Fitfo
                provides the technology platform but does not supervise, review,
                or approve individual coaching decisions, exercise
                prescriptions, or communications between creators and their
                subscribers. A creator&apos;s advice reflects their own judgment
                and does not represent the position of Vaayu Athletics Inc.
              </p>

              <H2>8. Questions</H2>
              <p>
                If you have questions about this disclaimer or the nature of a
                specific coaching program, email{" "}
                <a href="mailto:support@fitfo.app">support@fitfo.app</a> before
                enrolling. See also our{" "}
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
