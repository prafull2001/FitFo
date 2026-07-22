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

export const COACHING_PAYOUTS_BETA_MESSAGE =
  "Do not click — payouts are in beta testing right now. Only Jacob, Nuno, Ethan, and Arjun are testing Stripe setup; everyone else please wait.";

export function isJacobOrNunoCoach(coach: {
  handle?: string | null;
  email?: string | null;
}): boolean {
  const handle = coach.handle?.trim().toLowerCase().replace(/^@/, "") ?? "";
  if (handle && CONNECT_BETA_HANDLES.has(handle)) {
    return true;
  }

  const email = coach.email?.trim().toLowerCase() ?? "";
  return Boolean(email && CONNECT_BETA_EMAILS.has(email));
}
