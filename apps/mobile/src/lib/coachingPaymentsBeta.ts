const CONNECT_BETA_HANDLES = new Set([
  "jacob",
  "nuno",
  "jacoboestreichercoaching",
  "nunoliftz",
  "arjunkulkarni",
  "ethanwolk",
  "ethan",
]);

const CONNECT_BETA_EMAILS = new Set([
  "jacob@fitfo.app",
  "nuno@fitfo.app",
  "arjun@fitfo.app",
  "ethan@fitfo.app",
]);

export const COACHING_PAYMENTS_BETA_MESSAGE =
  "Do not tap — coaching payments are in beta testing right now. Only Jacob, Nuno, Ethan, and Arjun can test checkout; everyone else please wait.";

export function isJacobOrNunoUser(profile: {
  email?: string | null;
  username?: string | null;
} | null): boolean {
  if (!profile) {
    return false;
  }

  const username = profile.username?.trim().toLowerCase().replace(/^@/, "") ?? "";
  if (username && CONNECT_BETA_HANDLES.has(username)) {
    return true;
  }

  const email = profile.email?.trim().toLowerCase() ?? "";
  return Boolean(email && CONNECT_BETA_EMAILS.has(email));
}
