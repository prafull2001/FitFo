import { Alert, Linking } from "react-native";

import { COACHING_CANCEL_URL } from "./legal";

export const FITFO_HELP_EMAILS = ["support@fitfo.app"] as const;

type HelpEmailProfile = {
  email?: string | null;
  full_name?: string | null;
  id?: string | null;
  username?: string | null;
};

export type CoachingCancelEmailDetails = {
  coachName: string;
  coachHandle?: string | null;
  coachId?: string | null;
  planLabel: string;
  entitlementId: string;
  status?: string | null;
  periodEndLabel?: string | null;
  cancelAtPeriodEnd?: boolean;
  priceLabel?: string | null;
  interval?: string | null;
};

export function openHelpEmail(options?: {
  capture?: (event: string) => void;
  profile?: HelpEmailProfile | null;
}): void {
  const subject = encodeURIComponent("Fitfo help request");
  const accountLines = buildAccountLines(options?.profile);

  const body = encodeURIComponent(
    [
      "Hi Fitfo team,",
      "",
      "How can we help?",
      "",
      "[Your message here]",
      "",
      ...(accountLines.length > 0
        ? ["---", ...accountLines]
        : []),
    ].join("\n"),
  );

  const recipients = FITFO_HELP_EMAILS.join(",");
  const mailto = `mailto:${recipients}?subject=${subject}&body=${body}`;

  options?.capture?.("help_email_opened");
  Linking.openURL(mailto).catch(() => {
    Alert.alert(
      "Email unavailable",
      `Send us a note anytime at ${FITFO_HELP_EMAILS.join(" or ")} and we'll get back to you.`,
    );
  });
}

function buildAccountLines(profile?: HelpEmailProfile | null): string[] {
  const accountLines: string[] = [];

  if (profile?.username) {
    accountLines.push(`Username: @${profile.username}`);
  }
  if (profile?.full_name?.trim()) {
    accountLines.push(`Name: ${profile.full_name.trim()}`);
  }
  if (profile?.email?.trim()) {
    accountLines.push(`Email: ${profile.email.trim()}`);
  }
  if (profile?.id) {
    accountLines.push(`User ID: ${profile.id}`);
  }

  return accountLines;
}

/** Opens the canonical web coaching cancel interview at /coaching/cancel. */
export function openCoachingCancelForm(options?: {
  capture?: (event: string) => void;
}): void {
  options?.capture?.("coaching_cancel_form_opened");
  Linking.openURL(COACHING_CANCEL_URL).catch(() => {
    Alert.alert(
      "Couldn't open cancel form",
      "Open fitfo.app/coaching/cancel in a browser to cancel coaching, or email support@fitfo.app.",
    );
  });
}

/** @deprecated Prefer openCoachingCancelForm. Kept for any remaining callers. */
export function openCoachingCancelEmail(options: {
  coaching: CoachingCancelEmailDetails;
  profile?: HelpEmailProfile | null;
  capture?: (event: string) => void;
}): void {
  openCoachingCancelForm({ capture: options.capture });
}
