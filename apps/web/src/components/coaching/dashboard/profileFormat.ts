/**
 * Pure formatting helpers shared by the redesigned client profile page.
 *
 * These mirror the small helpers historically defined inline in
 * `CoachDashboard.tsx`; they are extracted here so `ClientProfilePage`
 * can reuse the same real-data parsing without pulling in the monolith.
 */

/** Read an arbitrary field off a record-ish value. */
export function gv(row: unknown, key: string): unknown {
  return row && typeof row === "object" ? (row as Record<string, unknown>)[key] : undefined;
}

/** Read a field as a string ("" when missing). */
export function gstr(row: unknown, key: string): string {
  const v = gv(row, key);
  return v == null ? "" : String(v);
}

/** Read a field as a finite number (null when missing/NaN). */
export function gnum(row: unknown, key: string): number | null {
  const v = gv(row, key);
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** "Jul 14, 2026" style date, or em dash / raw when unparseable. */
export function fmtDate(v: unknown): string {
  const s = v == null ? "" : String(v);
  if (!s) return "—";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Whole-percent label, or em dash. */
export function pctLabel(v: number | null): string {
  return v == null ? "—" : `${Math.round(v)}%`;
}

/** Title-case a snake/kebab value. */
export function prettify(value: unknown): string {
  return String(value ?? "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Two-letter initials from a display name. */
export function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

/** "5m ago" / "3h ago" / "2d ago" relative label. */
export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const mins = Math.floor((Date.now() - t) / 60000);
  if (mins < 60) return `${Math.max(0, mins)}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** Preferred display name for a client-ish record. */
export function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

/** Progress photos and short videos on a check-in row. */
export function checkinPhotoEntries(row: unknown): {
  url: string;
  label: string;
  kind: "photo" | "video";
  durationSec?: number;
}[] {
  const urls = gv(row, "photo_urls");
  const out: {
    url: string;
    label: string;
    kind: "photo" | "video";
    durationSec?: number;
  }[] = [];
  const angleLabel = (angle: unknown, index: number, kind: "photo" | "video") => {
    if (kind === "video") return "Progress video";
    const raw = typeof angle === "string" ? angle.trim().toLowerCase() : "";
    if (raw === "front") return "Front";
    if (raw === "side") return "Side";
    if (raw === "back") return "Back";
    return `Photo ${index + 1}`;
  };
  if (Array.isArray(urls)) {
    urls.forEach((item, index) => {
      if (typeof item === "string" && item.length > 0) {
        out.push({ url: item, label: angleLabel(null, index, "photo"), kind: "photo" });
        return;
      }
      if (item && typeof item === "object") {
        const url = gstr(item, "url");
        if (!url) return;
        const kindRaw = gstr(item, "kind").toLowerCase();
        const kind = kindRaw === "video" ? "video" : "photo";
        const duration = gnum(item, "duration_sec");
        out.push({
          url,
          label: angleLabel(gv(item, "angle"), index, kind),
          kind,
          durationSec: duration ?? undefined,
        });
      }
    });
    return out;
  }
  const legacy = gstr(row, "photo_url");
  return legacy ? [{ url: legacy, label: "Photo 1", kind: "photo" }] : [];
}

/** Just the URLs from {@link checkinPhotoEntries}. */
export function checkinPhotoUrls(row: unknown): string[] {
  return checkinPhotoEntries(row).map((entry) => entry.url);
}

/** ISO string for when a weekly check-in was submitted, if known. */
export function checkinDateIso(row: unknown): string | null {
  return (
    (gstr(row, "submitted_at") || null) ??
    (gstr(row, "week_start") || null) ??
    (gstr(row, "week_start_date") || null)
  );
}
