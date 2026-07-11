import type { ProgramMessageNote, ProgramMessageNoteCategory } from "./coachingApi";

export const NOTE_CATEGORY_LABELS: Record<ProgramMessageNoteCategory, string> = {
  split: "Split",
  schedule: "Schedule",
  focus: "Focus",
  exercise_pref: "Exercise",
  injury: "Injury",
  nutrition: "Nutrition",
  other: "Note",
};

// Display order: training structure first, then constraints, then nutrition.
export const NOTE_CATEGORY_ORDER: ProgramMessageNoteCategory[] = [
  "split",
  "schedule",
  "focus",
  "exercise_pref",
  "injury",
  "nutrition",
  "other",
];

export interface ProgramMessageNoteGroup {
  category: ProgramMessageNoteCategory;
  label: string;
  items: ProgramMessageNote[];
}

/**
 * Group notes by category in a stable display order, preserving each note's
 * relative order within its category. Empty categories are omitted.
 */
export function groupProgramMessageNotes(
  notes: ProgramMessageNote[],
): ProgramMessageNoteGroup[] {
  const map = new Map<ProgramMessageNoteCategory, ProgramMessageNote[]>();
  for (const note of notes) {
    const list = map.get(note.category) ?? [];
    list.push(note);
    map.set(note.category, list);
  }
  return NOTE_CATEGORY_ORDER.filter((c) => map.has(c)).map((c) => ({
    category: c,
    label: NOTE_CATEGORY_LABELS[c],
    items: map.get(c)!,
  }));
}
