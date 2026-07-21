import { Alert, Linking } from "react-native";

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

export function openCoachingCancelEmail(options: {
  coaching: CoachingCancelEmailDetails;
  profile?: HelpEmailProfile | null;
  capture?: (event: string) => void;
}): void {
  const { coaching, profile } = options;
  const coachLabel = coaching.coachHandle?.trim()
    ? `${coaching.coachName} (@${coaching.coachHandle.trim()})`
    : coaching.coachName;

  const subject = encodeURIComponent(
    `Cancel coaching subscription — ${coaching.planLabel}`,
  );

  const subscriptionLines = [
    `Coach: ${coachLabel}`,
    `Plan: ${coaching.planLabel}`,
    coaching.status ? `Status: ${coaching.status}` : null,
    coaching.periodEndLabel ? `Billing period ends: ${coaching.periodEndLabel}` : null,
    coaching.cancelAtPeriodEnd != null
      ? `Cancel at period end: ${coaching.cancelAtPeriodEnd ? "Yes" : "No"}`
      : null,
    coaching.priceLabel ? `Price: ${coaching.priceLabel}` : null,
    coaching.interval ? `Billing interval: ${coaching.interval}` : null,
    `Entitlement ID: ${coaching.entitlementId}`,
    coaching.coachId ? `Coach ID: ${coaching.coachId}` : null,
  ].filter((line): line is string => Boolean(line));

  const accountLines = buildAccountLines(profile);

  const body = encodeURIComponent(
    [
      "Hi Fitfo team,",
      "",
      `I'd like to cancel my ${coaching.planLabel} coaching plan with ${coaching.coachName}.`,
      "",
      "Please process this cancellation request. Let me know if you need anything else from me.",
      "",
      "---",
      "Subscription details:",
      ...subscriptionLines,
      "",
      ...(accountLines.length > 0 ? ["---", "Account details:", ...accountLines] : []),
    ].join("\n"),
  );

  const recipients = FITFO_HELP_EMAILS.join(",");
  const mailto = `mailto:${recipients}?subject=${subject}&body=${body}`;

  options.capture?.("coaching_cancel_email_opened");
  Linking.openURL(mailto).catch(() => {
    Alert.alert(
      "Email unavailable",
      `Email support@fitfo.app to cancel your coaching subscription and we'll help from there.`,
    );
  });
}
