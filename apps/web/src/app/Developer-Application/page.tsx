import type { Metadata } from "next";

import { DeveloperApplicationForm } from "./DeveloperApplicationForm";

export const metadata: Metadata = {
  title: "Developer Application",
  description:
    "Apply to join FitFo's developer team. Applications close Thursday, July 23 at 11:59 PM Eastern Time.",
  alternates: { canonical: "/Developer-Application" },
  robots: { index: false, follow: false },
  openGraph: {
    title: "Developer Application · FitFo",
    description:
      "Build the future of creator-led fitness with FitFo. Applications close Thursday at 11:59 PM ET.",
    url: "/Developer-Application",
  },
};

export default function DeveloperApplicationPage() {
  return <DeveloperApplicationForm />;
}
