const PLACEHOLDER_EMAIL_DOMAIN = "@app.fitfo";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function hasRealEmail(email: string | null | undefined): boolean {
  const clean = email?.trim().toLowerCase() ?? "";
  if (!clean || !EMAIL_RE.test(clean)) {
    return false;
  }
  return !clean.endsWith(PLACEHOLDER_EMAIL_DOMAIN);
}

export function isValidEmailInput(email: string): boolean {
  return hasRealEmail(email);
}

export function emailSaveErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (/already linked/i.test(error.message)) {
      return "That email is already linked to another Fitfo account.";
    }
    if (/valid email/i.test(error.message)) {
      return "Enter a valid email address.";
    }
    return error.message;
  }
  return "Couldn't save your email. Try again.";
}
