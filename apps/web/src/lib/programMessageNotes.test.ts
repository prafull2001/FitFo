import { describe, expect, it } from "vitest";

import { groupProgramMessageNotes, NOTE_CATEGORY_LABELS } from "./programMessageNotes";
import type { ProgramMessageNote } from "./coachingApi";

function note(text: string, category: ProgramMessageNote["category"]): ProgramMessageNote {
  return { text, category, source_message_id: null, source_excerpt: null };
}

describe("groupProgramMessageNotes", () => {
  it("groups by category in the fixed display order", () => {
    const groups = groupProgramMessageNotes([
      note("Protein ~180g", "nutrition"),
      note("Wants PPLPPL", "split"),
      note("Focus back, triceps, chest", "focus"),
      note("Rest day Saturday", "schedule"),
    ]);
    expect(groups.map((g) => g.category)).toEqual(["split", "schedule", "focus", "nutrition"]);
    expect(groups[0].label).toBe(NOTE_CATEGORY_LABELS.split);
  });

  it("keeps multiple notes within a category in input order", () => {
    const groups = groupProgramMessageNotes([
      note("Rest day Saturday", "schedule"),
      note("Lifts before work — keep short", "schedule"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map((n) => n.text)).toEqual([
      "Rest day Saturday",
      "Lifts before work — keep short",
    ]);
  });

  it("omits empty categories and returns nothing for no notes", () => {
    expect(groupProgramMessageNotes([])).toEqual([]);
    const groups = groupProgramMessageNotes([note("just a note", "other")]);
    expect(groups.map((g) => g.category)).toEqual(["other"]);
  });
});
