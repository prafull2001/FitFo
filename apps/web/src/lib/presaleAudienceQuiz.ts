export type PresaleQuizQuestionId = "goal" | "frequency" | "experience" | "blocker";

export type PresaleAudienceQuizAnswers = Partial<
  Record<PresaleQuizQuestionId, string>
>;

export type PresaleQuizQuestion = {
  id: PresaleQuizQuestionId;
  prompt: string;
  options: { value: string; label: string }[];
};

/** ~15 sec tap-through — goal, training, experience, blocker. */
export const PRESALE_AUDIENCE_QUIZ: PresaleQuizQuestion[] = [
  {
    id: "goal",
    prompt: "What's your main goal right now?",
    options: [
      { value: "build_muscle", label: "Build muscle" },
      { value: "lose_fat", label: "Lose fat" },
      { value: "get_stronger", label: "Get stronger" },
      { value: "general_fitness", label: "All-around fitness" },
    ],
  },
  {
    id: "frequency",
    prompt: "How often do you train?",
    options: [
      { value: "0_2", label: "0–2 days / week" },
      { value: "3_4", label: "3–4 days / week" },
      { value: "5_plus", label: "5+ days / week" },
    ],
  },
  {
    id: "experience",
    prompt: "Where are you at with lifting?",
    options: [
      { value: "beginner", label: "Just starting" },
      { value: "intermediate", label: "1–2 years in" },
      { value: "advanced", label: "3+ years in" },
    ],
  },
  {
    id: "blocker",
    prompt: "What's holding you back most?",
    options: [
      { value: "need_plan", label: "Need a plan" },
      { value: "consistency", label: "Staying consistent" },
      { value: "nutrition", label: "Nutrition" },
      { value: "not_sure", label: "Not sure where to start" },
    ],
  },
];

const OPTION_LABELS: Record<string, string> = Object.fromEntries(
  PRESALE_AUDIENCE_QUIZ.flatMap((q) =>
    q.options.map((o) => [`${q.id}:${o.value}`, o.label]),
  ),
);

export function isPresaleAudienceQuizComplete(
  answers: PresaleAudienceQuizAnswers,
): answers is Record<PresaleQuizQuestionId, string> {
  return PRESALE_AUDIENCE_QUIZ.every((q) => Boolean(answers[q.id]?.trim()));
}

export function formatPresaleAudienceQuizSummary(
  answers: PresaleAudienceQuizAnswers | null | undefined,
): string | null {
  if (!answers) return null;
  const parts = PRESALE_AUDIENCE_QUIZ.map((q) => {
    const value = answers[q.id];
    if (!value) return null;
    return OPTION_LABELS[`${q.id}:${value}`] ?? value;
  }).filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
