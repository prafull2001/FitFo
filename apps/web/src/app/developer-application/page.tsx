import type { Metadata } from "next";

import { DeveloperApplicationForm } from "./DeveloperApplicationForm";

export const metadata: Metadata = {
  title: "Developer Application",
  description:
    "Apply to join FitFo's developer team. Applications close Friday, July 24 at 11:59 PM Eastern Time.",
  alternates: { canonical: "/developer-application" },
  robots: { index: false, follow: false },
  openGraph: {
    title: "Developer Application · FitFo",
    description:
      "Build the future of creator-led fitness with FitFo. Applications close Friday at 11:59 PM ET.",
    url: "/developer-application",
  },
};

export default function DeveloperApplicationPage() {
  return <DeveloperApplicationForm />;
}
