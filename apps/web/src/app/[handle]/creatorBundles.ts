/**
 * v1 creator matching: buying one coach also unlocks access to the creators
 * they're bundled with. These are hand-matched for launch — to add a pairing,
 * key it by the coach's storefront handle (lowercase, no leading "@") and list
 * who they come with. Photos live in /public/assets/team.
 */
export type BundledCreator = {
  name: string;
  /** Instagram handle, e.g. "@nunoliftz". */
  handle: string;
  role?: string;
  /** Public path or absolute URL, e.g. "/assets/team/nuno.png". */
  photoUrl?: string;
  /** Optional override link; defaults to the IG profile from `handle`. */
  href?: string;
};

export const CREATOR_BUNDLES: Record<string, BundledCreator[]> = {
  jesse: [
    {
      name: "Nuno",
      handle: "@nunoliftz",
      role: "Coach",
      photoUrl: "/assets/team/nuno.png",
    },
    {
      name: "Jacob",
      handle: "@jacoboestreichercoaching",
      role: "Coach",
      photoUrl: "/assets/team/jacob.jpg",
    },
  ],
};

/** IG profile URL from a handle like "@nunoliftz". */
export function instagramUrlFromHandle(handle: string): string {
  const clean = handle.replace(/^@/, "").trim();
  return `https://instagram.com/${clean}`;
}

/** The creators a given coach handle is bundled with (empty when none). */
export function bundledCreatorsFor(handle: string | null | undefined): BundledCreator[] {
  const key = (handle || "").replace(/^@/, "").toLowerCase();
  return CREATOR_BUNDLES[key] ?? [];
}
