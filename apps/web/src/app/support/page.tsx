import type { Metadata } from "next";
import type { ReactNode } from "react";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";
import {
  SupportPageClient,
  type SupportCategory,
} from "@/components/site/SupportPageClient";
import { FITFO_PRODUCT_FAQ } from "@/content/fitfoProductFaq";
import { APP_STORE_URL, PLAY_STORE_URL } from "@/lib/siteUrls";

export const metadata: Metadata = {
  title: "FitFo Support",
  description:
    "FitFo help center: video imports, logging, Pro billing, SMS sign-in, account deletion, creator takedowns, and privacy.",
  alternates: {
    canonical: "/support",
  },
};

function plain(q: string, a: string, id: string) {
  return {
    id,
    q,
    a: <p>{a}</p>,
    searchText: `${q} ${a}`,
  };
}

function rich(q: string, a: ReactNode, searchText: string, id: string) {
  return { id, q, a, searchText: `${q} ${searchText}` };
}

function product(questionIncludes: string, id: string) {
  const item = FITFO_PRODUCT_FAQ.find((f) => f.question.includes(questionIncludes));
  if (!item) {
    return plain(questionIncludes, "", id);
  }
  if (item.question.includes("Android")) {
    return rich(
      item.question,
      <p>
        Yes. FitFo is on{" "}
        <a
          href={PLAY_STORE_URL}
          className="text-primary-bright underline underline-offset-2"
          target="_blank"
          rel="noopener noreferrer"
        >
          Google Play
        </a>{" "}
        for Android and on the{" "}
        <a
          href={APP_STORE_URL}
          className="text-primary-bright underline underline-offset-2"
          target="_blank"
          rel="noopener noreferrer"
        >
          App Store
        </a>{" "}
        for iPhone.
      </p>,
      item.answer,
      id,
    );
  }
  return plain(item.question, item.answer, id);
}

const CATEGORIES: SupportCategory[] = [
  {
    id: "getting-started",
    title: "Getting started",
    icon: "phone",
    articles: [
      product("Android", "android"),
      product("Is Fitfo free", "free"),
      product("different from Hevy", "vs-loggers"),
      product("What kind of workouts work best", "best-workouts"),
    ],
  },
  {
    id: "imports",
    title: "Video imports",
    icon: "video",
    articles: [
      product("TikTok or Instagram workout", "import-how"),
      product("TikTok and Instagram Reels", "tiktok-ig"),
      product("How accurate is the AI", "accuracy"),
      product("edit the workout after", "edit-import"),
      rich(
        "My video import failed or the workout came out wrong.",
        <>
          <p>
            Fitfo uses audio transcription and on-screen text OCR to extract
            workouts, so short, heavily-edited, or music-only videos can be tough.
          </p>
          <ul>
            <li>Make sure the source post is public (TikTok or Instagram Reels).</li>
            <li>
              Longer videos with clear voice-over or visible text work best.
            </li>
            <li>
              You can always edit the parsed workout: tap the title, exercise
              names, sets, reps, or notes and change them inline.
            </li>
            <li>
              If a specific video consistently parses wrong, tap &ldquo;Report an
              issue&rdquo; on the workout card and we&apos;ll get the link.
            </li>
          </ul>
        </>,
        "import failed wrong parse OCR report issue",
        "import-failed",
      ),
    ],
  },
  {
    id: "training",
    title: "Training & logging",
    icon: "grid",
    articles: [
      product("log my sets, reps, and weights", "logging"),
      product("schedule workouts", "schedule"),
      product("AI coach actually do", "ai-coach"),
      product("analyze my form", "form"),
    ],
  },
  {
    id: "billing",
    title: "Payments & billing",
    icon: "card",
    articles: [
      product("Is Fitfo free", "billing-free"),
      rich(
        "How do I cancel FitFo Pro or get a refund?",
        <p>
          Manage or cancel FitFo Pro in the App Store or Google Play subscription
          settings on your device. For refund questions, see our{" "}
          <a href="/refund-policy">Refund Policy</a> or email{" "}
          <a href="mailto:support@fitfo.app">support@fitfo.app</a>.
        </p>,
        "cancel refund pro subscription app store google play",
        "cancel-refund",
      ),
      rich(
        "How do I cancel coaching?",
        <p>
          Cancel coaching on the{" "}
          <a href="/coaching/cancel">coaching cancel form</a>. Fill it out and
          we&apos;ll process the cancellation and follow up once it&apos;s
          confirmed. You keep access until the end of your current billing
          period.
        </p>,
        "cancel coaching subscription membership 1-on-1 2-on-1",
        "cancel-coaching",
      ),
    ],
  },
  {
    id: "account",
    title: "Manage your account",
    icon: "user",
    articles: [
      rich(
        "I'm not receiving my SMS sign-in code.",
        <>
          <p>
            SMS codes are sent via Twilio Verify and usually arrive within 10
            seconds. If yours hasn&apos;t shown up after a minute:
          </p>
          <ul>
            <li>Confirm the phone number includes your country code (e.g. +1 for US).</li>
            <li>Check your carrier isn&apos;t filtering short-code messages.</li>
            <li>Tap &ldquo;Send code&rdquo; again after a 60-second wait.</li>
            <li>
              Still nothing? Email us at{" "}
              <a href="mailto:support@fitfo.app">support@fitfo.app</a> with the
              number you tried and we&apos;ll fix it.
            </li>
          </ul>
        </>,
        "sms code sign in twilio phone",
        "sms-code",
      ),
      rich(
        "How do I delete my account and my data?",
        <>
          <p>
            Open the Fitfo app → <strong>Profile</strong> tab →{" "}
            <strong>Delete Account</strong>. This permanently removes your
            profile, every saved and scheduled workout, every logged session, and
            any body-weight entries. For users signed in with Apple we also
            revoke the Apple Sign-In refresh token.
          </p>
          <p className="mt-3">
            Can&apos;t sign in to delete? Email{" "}
            <a href="mailto:support@fitfo.app">support@fitfo.app</a> from the
            email associated with your account and we&apos;ll action it within 72
            hours.
          </p>
        </>,
        "delete account data privacy apple",
        "delete-account",
      ),
    ],
  },
  {
    id: "privacy",
    title: "Privacy & creators",
    icon: "lock",
    articles: [
      rich(
        "Is my data private? What do you collect?",
        <p>
          Fitfo collects only what it needs to run the app: your phone number
          (for sign-in), name/email (if you use Apple Sign-In), the workouts
          you save, the sessions you log, and body-weight entries you add. We
          do not sell data, share it with advertisers, or run third-party ad
          SDKs. Full details are on our <a href="/privacy">Privacy Policy</a>.
        </p>,
        "privacy data collect sell advertisers",
        "privacy",
      ),
      rich(
        "Do Fitfo workouts belong to the original creator?",
        <p>
          Yes. Fitfo does not host or redistribute any third-party video
          content. When you share a video into Fitfo, we extract factual
          exercise data and always link back to the original post. If you&apos;re a
          creator and want your content removed, email{" "}
          <a href="mailto:support@fitfo.app">support@fitfo.app</a> with the URL.
        </p>,
        "creator takedown copyright original video",
        "creators",
      ),
      rich(
        "Does Fitfo give medical or training advice?",
        <p>
          No. Fitfo turns the content of videos into structured data. Workouts
          parsed from videos are labeled <strong>AI-Parsed</strong> and may
          contain errors, so always verify sets, reps, and weights before
          training and talk to a doctor or qualified coach if you have concerns.
        </p>,
        "medical advice disclaimer ai-parsed",
        "medical",
      ),
    ],
  },
];

export default function SupportPage() {
  return (
    <>
      <Nav />
      <SupportPageClient categories={CATEGORIES} />
      <Footer />
    </>
  );
}
