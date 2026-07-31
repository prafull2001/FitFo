import type { ExperienceLevel } from "../types";

export type OnboardingEnergyWindow =
  | "morning"
  | "midday"
  | "evening"
  | "varies";
export type OnboardingTrainingFriction =
  | "schedule"
  | "energy"
  | "plan"
  | "recovery";
export type OnboardingMotivation =
  | "progress"
  | "competition"
  | "accountability"
  | "feeling";
export type OnboardingSetbackResponse =
  | "reset"
  | "double"
  | "drift"
  | "nudge";
export type OnboardingMinimumCommitment =
  | "ten"
  | "twenty"
  | "full"
  | "decide";

export interface OnboardingPersonalityAnswers {
  energyWindow: OnboardingEnergyWindow | null;
  friction: OnboardingTrainingFriction | null;
  motivation: OnboardingMotivation | null;
  setback: OnboardingSetbackResponse | null;
  minimumCommitment: OnboardingMinimumCommitment | null;
}

export type TrainingProfileAxis =
  | "consistency"
  | "drive"
  | "structure"
  | "recovery"
  | "accountability";

export interface TrainingProfile {
  archetype: string;
  edge: string;
  focus: string;
  scores: Record<TrainingProfileAxis, number>;
}

export const TRAINING_PROFILE_AXES: Array<{
  key: TrainingProfileAxis;
  label: string;
}> = [
  { key: "consistency", label: "Consistency" },
  { key: "drive", label: "Drive" },
  { key: "structure", label: "Structure" },
  { key: "recovery", label: "Recovery" },
  { key: "accountability", label: "Support" },
];

const PROFILE_COPY: Record<
  TrainingProfileAxis,
  { archetype: string; edge: string; focus: string }
> = {
  consistency: {
    archetype: "The Momentum Builder",
    edge: "You are strongest when small wins stack quickly.",
    focus: "Protect a repeatable weekly rhythm.",
  },
  drive: {
    archetype: "The Competitive Climber",
    edge: "Visible progress gives you another gear.",
    focus: "Channel intensity into steady progression.",
  },
  structure: {
    archetype: "The Structured Striver",
    edge: "A clear plan removes friction and keeps you moving.",
    focus: "Know the next session before the day starts.",
  },
  recovery: {
    archetype: "The Recovery Rebuilder",
    edge: "You notice when training and recovery are in balance.",
    focus: "Use rest as part of the plan, not a detour.",
  },
  accountability: {
    archetype: "The Team-Powered Athlete",
    edge: "Feedback and shared momentum help you show up.",
    focus: "Keep progress visible to people in your corner.",
  },
};

function add(
  scores: Record<TrainingProfileAxis, number>,
  changes: Partial<Record<TrainingProfileAxis, number>>,
) {
  for (const axis of TRAINING_PROFILE_AXES) {
    scores[axis.key] += changes[axis.key] ?? 0;
  }
}

function clampScore(score: number) {
  return Math.max(35, Math.min(92, Math.round(score)));
}

export function buildTrainingProfile({
  answers,
  daysPerWeek,
  experienceLevel,
}: {
  answers: OnboardingPersonalityAnswers;
  daysPerWeek: number;
  experienceLevel: ExperienceLevel;
}): TrainingProfile {
  const scores: Record<TrainingProfileAxis, number> = {
    consistency: 42,
    drive: 42,
    structure: 42,
    recovery: 42,
    accountability: 42,
  };

  const energyChanges: Record<
    OnboardingEnergyWindow,
    Partial<Record<TrainingProfileAxis, number>>
  > = {
    morning: { consistency: 14, structure: 10 },
    midday: { consistency: 9, structure: 8 },
    evening: { consistency: 7, drive: 11 },
    varies: { recovery: 8, accountability: 8 },
  };
  const frictionChanges: Record<
    OnboardingTrainingFriction,
    Partial<Record<TrainingProfileAxis, number>>
  > = {
    schedule: { structure: 18 },
    energy: { recovery: 18 },
    plan: { structure: 14, accountability: 7 },
    recovery: { recovery: 18, structure: 5 },
  };
  const motivationChanges: Record<
    OnboardingMotivation,
    Partial<Record<TrainingProfileAxis, number>>
  > = {
    progress: { drive: 14, structure: 8 },
    competition: { drive: 18, accountability: 6 },
    accountability: { accountability: 20, consistency: 6 },
    feeling: { recovery: 11, consistency: 10 },
  };
  const setbackChanges: Record<
    OnboardingSetbackResponse,
    Partial<Record<TrainingProfileAxis, number>>
  > = {
    reset: { consistency: 16 },
    double: { drive: 16, recovery: -4 },
    drift: { accountability: 14, structure: 10 },
    nudge: { accountability: 18, consistency: 6 },
  };
  const commitmentChanges: Record<
    OnboardingMinimumCommitment,
    Partial<Record<TrainingProfileAxis, number>>
  > = {
    ten: { consistency: 18 },
    twenty: { consistency: 14, drive: 6 },
    full: { drive: 16, structure: 6 },
    decide: { structure: 10, accountability: 10 },
  };

  if (answers.energyWindow) add(scores, energyChanges[answers.energyWindow]);
  if (answers.friction) add(scores, frictionChanges[answers.friction]);
  if (answers.motivation) add(scores, motivationChanges[answers.motivation]);
  if (answers.setback) add(scores, setbackChanges[answers.setback]);
  if (answers.minimumCommitment) {
    add(scores, commitmentChanges[answers.minimumCommitment]);
  }

  if (daysPerWeek <= 3) {
    add(scores, { consistency: 5, recovery: 10 });
  } else if (daysPerWeek === 4) {
    add(scores, { consistency: 7, structure: 7 });
  } else {
    add(scores, { consistency: 6, drive: 10 });
  }

  if (experienceLevel === "beginner") {
    add(scores, { accountability: 8, structure: 10 });
  } else if (experienceLevel === "intermediate") {
    add(scores, { consistency: 7 });
  } else {
    add(scores, { drive: 10, recovery: 5 });
  }

  for (const axis of TRAINING_PROFILE_AXES) {
    scores[axis.key] = clampScore(scores[axis.key]);
  }

  const strongestAxis = TRAINING_PROFILE_AXES.reduce((strongest, candidate) =>
    scores[candidate.key] > scores[strongest.key] ? candidate : strongest,
  ).key;
  const copy = PROFILE_COPY[strongestAxis];

  return {
    archetype: copy.archetype,
    edge: copy.edge,
    focus: copy.focus,
    scores,
  };
}
