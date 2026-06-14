import { Alert, Linking } from "react-native";

export const FITFO_HELP_EMAILS = ["nirv@fitfo.app", "arjun@fitfo.app"] as const;

type HelpEmailProfile = {
  email?: string | null;
  full_name?: string | null;
  id?: string | null;
  username?: string | null;
};

export function openHelpEmail(options?: {
  capture?: (event: string) => void;
  profile?: HelpEmailProfile | null;
}): void {
  const subject = encodeURIComponent("Fitfo help request");
  const accountLines: string[] = [];

  if (options?.profile?.username) {
    accountLines.push(`Username: @${options.profile.username}`);
  }
  if (options?.profile?.full_name?.trim()) {
    accountLines.push(`Name: ${options.profile.full_name.trim()}`);
  }
  if (options?.profile?.email?.trim()) {
    accountLines.push(`Email: ${options.profile.email.trim()}`);
  }
  if (options?.profile?.id) {
    accountLines.push(`User ID: ${options.profile.id}`);
  }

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
