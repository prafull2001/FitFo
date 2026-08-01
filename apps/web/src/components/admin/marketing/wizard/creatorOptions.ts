/**
 * "Who is this for?" options for step 1 of the wizard (campaigns-ux-spec §2.0).
 *
 * `Campaign.coach_id` is a single nullable foreign key — a campaign can only
 * ever belong to one coach row, or none (platform-wide). Jacob & Nuno are two
 * separate coach rows that the rest of the codebase already treats as one
 * community: `coaching_2on1_launch.py` and `coaching_cohort.py` both document
 * that the shared community is "owned by Jacob with Nuno added as co-coach".
 * This module mirrors that exact convention rather than inventing a new one —
 * picking the combined "Jacob & Nuno" option resolves `coach_id` to whichever
 * member is the group's designated primary (Jacob), while `memberIds` still
 * carries both, because list/lead-source eligibility (§2.3 step 3) is scoped
 * to "either of this pair", not just the primary.
 *
 * This pairing is a UI-only convenience (spec §2.0: "not a backend concept"),
 * so it is a small named list precisely so a future fifth combined duo is a
 * one-line addition here, not a scattered find-and-replace.
 */

export type CoachOption = { id: string; name: string; handle?: string | null };

export type CreatorOption = {
  /** coach_id to store on the campaign; null means FitFo platform-wide. */
  id: string | null;
  label: string;
  handle?: string | null;
  /** Every coach_id this option's audience/lead-source scoping should include. */
  memberIds: string[];
};

export const PLATFORM_WIDE_OPTION: CreatorOption = {
  id: null,
  label: "FitFo (platform-wide)",
  memberIds: [],
};

type CombinedGroup = {
  label: string;
  isMember: (coach: CoachOption) => boolean;
  isPrimary: (coach: CoachOption) => boolean;
};

const COMBINED_CREATOR_GROUPS: CombinedGroup[] = [
  {
    label: "Jacob & Nuno",
    isMember: (c) => /jacob/i.test(c.name) || /jacob/i.test(c.handle ?? "") || /nuno/i.test(c.name) || /nuno/i.test(c.handle ?? ""),
    isPrimary: (c) => /jacob/i.test(c.name) || /jacob/i.test(c.handle ?? ""),
  },
];

/** Builds the 5-ish creator buttons for step 1, plus FitFo, from the raw coach list. */
export function buildCreatorOptions(coaches: CoachOption[]): CreatorOption[] {
  const consumed = new Set<string>();
  const options: CreatorOption[] = [];

  for (const group of COMBINED_CREATOR_GROUPS) {
    const members = coaches.filter((c) => group.isMember(c));
    if (members.length < 2) continue; // both halves must actually exist in this dataset
    const primary = members.find((c) => group.isPrimary(c)) ?? members[0];
    members.forEach((m) => consumed.add(m.id));
    options.push({
      id: primary.id,
      label: group.label,
      handle: primary.handle,
      memberIds: members.map((m) => m.id),
    });
  }

  for (const coach of coaches) {
    if (consumed.has(coach.id)) continue;
    options.push({ id: coach.id, label: coach.name, handle: coach.handle, memberIds: [coach.id] });
  }

  options.push(PLATFORM_WIDE_OPTION);
  return options;
}

export function findCreatorOption(options: CreatorOption[], id: string | null): CreatorOption | null {
  return options.find((o) => o.id === id) ?? null;
}
