export type PresaleQuizQuestionId = "goal" | "frequency" | "experience" | "age";

export type PresaleAudienceQuizAnswers = Partial<
  Record<PresaleQuizQuestionId, string>
>;

export type PresaleQuizQuestion = {
  id: PresaleQuizQuestionId;
  prompt: string;
  options: { value: string; label: string }[];
};

/** ~15 sec tap-through — goal, training, experience, age. */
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
      { value: "0_2", label: "0 to 2 days / week" },
      { value: "3_4", label: "3 to 4 days / week" },
      { value: "5_plus", label: "5+ days / week" },
    ],
  },
  {
    id: "experience",
    prompt: "Where are you at with lifting?",
    options: [
      { value: "beginner", label: "Just starting" },
      { value: "intermediate", label: "1 to 2 years in" },
      { value: "advanced", label: "3+ years in" },
    ],
  },
  {
    id: "age",
    prompt: "What's your age range?",
    options: [
      { value: "under_18", label: "Under 18" },
      { value: "18_21", label: "18 to 21" },
      { value: "22_25", label: "22 to 25" },
      { value: "26_29", label: "26 to 29" },
      { value: "30_34", label: "30 to 34" },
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

const QUIZ_ROW_LABELS: Record<PresaleQuizQuestionId, string> = {
  goal: "Main goal",
  frequency: "Training",
  experience: "Experience",
  age: "Age",
};

/** Labeled rows for coach lead detail. */
export function formatPresaleAudienceQuizRows(
  answers: PresaleAudienceQuizAnswers | null | undefined,
): { label: string; value: string }[] {
  if (!answers) return [];
  return PRESALE_AUDIENCE_QUIZ.flatMap((q) => {
    const value = answers[q.id];
    if (!value) return [];
    return [
      {
        label: QUIZ_ROW_LABELS[q.id],
        value: OPTION_LABELS[`${q.id}:${value}`] ?? value,
      },
    ];
  });
}

export type LeadIcpBreakdown = {
  id: PresaleQuizQuestionId;
  label: string;
  top: { value: string; label: string; count: number; pct: number } | null;
  runners: { value: string; label: string; count: number; pct: number }[];
};

export type LeadIcpProfile = {
  sampleSize: number;
  /** One-line “who they are” from the mode of each quiz question. */
  summary: string | null;
  breakdown: LeadIcpBreakdown[];
};

function topCounts(
  tallies: Map<string, number>,
  questionId: PresaleQuizQuestionId,
  sampleSize: number,
): { value: string; label: string; count: number; pct: number }[] {
  return [...tallies.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => ({
      value,
      label: OPTION_LABELS[`${questionId}:${value}`] ?? value,
      count,
      pct: sampleSize > 0 ? Math.round((count / sampleSize) * 100) : 0,
    }));
}

/**
 * Aggregate storefront/quick-quiz answers across leads into a simple ICP snapshot
 * for Growth (goal · training · experience · age).
 */
export function buildLeadIcpProfile(
  quizzes: Array<PresaleAudienceQuizAnswers | null | undefined>,
): LeadIcpProfile {
  const tallies: Record<PresaleQuizQuestionId, Map<string, number>> = {
    goal: new Map(),
    frequency: new Map(),
    experience: new Map(),
    age: new Map(),
  };
  let sampleSize = 0;

  for (const quiz of quizzes) {
    if (!quiz) continue;
    const hasAny = PRESALE_AUDIENCE_QUIZ.some((q) => Boolean(quiz[q.id]?.trim()));
    if (!hasAny) continue;
    sampleSize += 1;
    for (const q of PRESALE_AUDIENCE_QUIZ) {
      const value = quiz[q.id]?.trim();
      if (!value) continue;
      tallies[q.id].set(value, (tallies[q.id].get(value) ?? 0) + 1);
    }
  }

  const breakdown: LeadIcpBreakdown[] = PRESALE_AUDIENCE_QUIZ.map((q) => {
    const ranked = topCounts(tallies[q.id], q.id, sampleSize);
    return {
      id: q.id,
      label: QUIZ_ROW_LABELS[q.id],
      top: ranked[0] ?? null,
      runners: ranked.slice(1, 3),
    };
  });

  const summaryParts = breakdown
    .map((row) => row.top?.label)
    .filter((label): label is string => Boolean(label));

  return {
    sampleSize,
    summary: summaryParts.length ? summaryParts.join(" · ") : null,
    breakdown,
  };
}
