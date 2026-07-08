export type ShareFieldId =
  | "title"
  | "duration"
  | "volume"
  | "sets"
  | "exerciseCount"
  | "exercises"
  | "topLift"
  | "prBadge"
  | "calories"
  | "username";

export type ShareTemplateId =
  | "classic-stats"
  | "exercise-list"
  | "muscle-radar"
  | "body-map"
  | "stats-grid"
  | "minimal-stack";

export interface ShareTemplateDefinition {
  id: ShareTemplateId;
  label: string;
  isPro: boolean;
  defaultFields: ShareFieldId[];
  availableFields: ShareFieldId[];
}

export const SHARE_FIELD_LABELS: Record<ShareFieldId, string> = {
  title: "Workout title",
  duration: "Duration",
  volume: "Volume",
  sets: "Sets",
  exerciseCount: "Exercise count",
  exercises: "Exercise list",
  topLift: "Top set",
  prBadge: "PR badge",
  calories: "Calories",
  username: "Username",
};

export const WORKOUT_SHARE_TEMPLATES: readonly ShareTemplateDefinition[] = [
  {
    id: "classic-stats",
    label: "Classic",
    isPro: false,
    defaultFields: ["title", "duration", "volume", "sets", "username"],
    availableFields: ["title", "duration", "volume", "sets", "topLift", "username"],
  },
  {
    id: "exercise-list",
    label: "Exercise list",
    isPro: true,
    defaultFields: ["title", "duration", "volume", "sets", "exercises", "username"],
    availableFields: [
      "title",
      "duration",
      "volume",
      "sets",
      "exercises",
      "topLift",
      "prBadge",
      "username",
    ],
  },
  {
    id: "muscle-radar",
    label: "Muscle radar",
    isPro: true,
    defaultFields: ["duration", "volume", "sets", "username"],
    availableFields: ["title", "duration", "volume", "sets", "prBadge", "username"],
  },
  {
    id: "body-map",
    label: "Body map",
    isPro: true,
    defaultFields: ["title", "duration", "volume", "sets", "username"],
    availableFields: ["title", "duration", "volume", "sets", "prBadge", "username"],
  },
  {
    id: "stats-grid",
    label: "Stats grid",
    isPro: true,
    defaultFields: ["title", "duration", "volume", "exerciseCount", "sets", "username"],
    availableFields: [
      "title",
      "duration",
      "volume",
      "exerciseCount",
      "sets",
      "calories",
      "prBadge",
      "username",
    ],
  },
  {
    id: "minimal-stack",
    label: "Minimal",
    isPro: true,
    defaultFields: ["duration", "volume", "sets", "username"],
    availableFields: [
      "duration",
      "volume",
      "sets",
      "exerciseCount",
      "calories",
      "topLift",
      "username",
    ],
  },
] as const;

export const WORKOUT_SHARE_CARD_WIDTH = 320;
export const WORKOUT_SHARE_CARD_HEIGHT = 380;

export function getShareTemplate(id: ShareTemplateId): ShareTemplateDefinition {
  return (
    WORKOUT_SHARE_TEMPLATES.find((template) => template.id === id) ??
    WORKOUT_SHARE_TEMPLATES[0]
  );
}

export function getDefaultVisibleFields(templateId: ShareTemplateId): ShareFieldId[] {
  return [...getShareTemplate(templateId).defaultFields];
}

export function isFieldVisible(
  visibleFields: readonly ShareFieldId[],
  field: ShareFieldId,
): boolean {
  return visibleFields.includes(field);
}
