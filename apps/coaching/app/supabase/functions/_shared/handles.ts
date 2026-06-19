// Normalize social handles. Users paste these every which way:
//   "@nuno"
//   "nuno"
//   "instagram.com/nuno"
//   "https://www.instagram.com/nuno/?hl=en"
//   "tiktok.com/@nuno"
//
// We store just the handle, lowercase, no leading @.

export function normalizeInstagramHandle(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (!trimmed) return null;
  // Try URL extraction first
  const urlMatch = trimmed.match(/(?:instagram\.com|instagr\.am)\/(?:@)?([A-Za-z0-9._]+)/i);
  if (urlMatch) return urlMatch[1].toLowerCase();
  // Else strip leading @, strip non-handle chars
  const clean = trimmed.replace(/^@+/, "").replace(/[^A-Za-z0-9._]/g, "");
  if (!clean) return null;
  return clean.toLowerCase();
}

export function normalizeTiktokHandle(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/tiktok\.com\/@?([A-Za-z0-9._]+)/i);
  if (urlMatch) return urlMatch[1].toLowerCase();
  const clean = trimmed.replace(/^@+/, "").replace(/[^A-Za-z0-9._]/g, "");
  if (!clean) return null;
  return clean.toLowerCase();
}
