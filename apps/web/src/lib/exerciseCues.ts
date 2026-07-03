/**
 * Coaching cue lookup for the program editor.
 *
 * When a coach swaps an exercise in Review & Edit, the old note (written for
 * the previous exercise) no longer applies — this derives a fresh cue in the
 * same voice as the generated programs (mirrors GROUP_CUES in
 * apps/api/app/services/coaching_dynamic_program.py).
 */

import type { CatalogExercise } from "./exercisesApi";

const CUES: Record<string, string> = {
  squat: "Brace hard, control the descent, drive through mid-foot.",
  lunge: "Controlled step, knee tracks the toes, drive through the front heel.",
  hinge: "Hips back, soft knees, feel the hamstrings, neutral spine.",
  horizontal_push: "Control the lower, press hard, keep the shoulder blades set.",
  incline_push: "Elbows tucked, control the lower, press up and slightly in.",
  vertical_push: "Press straight up to lockout, ribs down, shoulders stable.",
  vertical_pull: "Full stretch at the top, drive the elbows down, no swinging.",
  horizontal_pull: "Pull the elbows back, squeeze the mid-back, no jerking.",
  fly: "Control the stretch, squeeze the chest, smooth arc.",
  lateral_raise: "Lead with the elbows, control the lower, no momentum.",
  rear_delt: "Lead with the elbows, squeeze the rear delts, slow lowering.",
  biceps: "Full stretch at the bottom, no swinging, control the negative.",
  triceps: "Elbows pinned, full lockout, control the return.",
  hamstring: "Control the stretch, squeeze hard at the contraction.",
  quad: "Pause at the top, control the lowering.",
  calf: "Full stretch at the bottom, pause, full squeeze at the top.",
  adductor: "Control the stretch, squeeze closed smoothly.",
  glute: "Full hip lockout, squeeze the glutes hard at the top.",
  core: "Brace, keep a neutral spine, move slowly with control.",
  cardio: "Steady pace you could hold a conversation at — nose breathing where possible.",
  mobility: "Slow, controlled range — breathe into each position, no bouncing.",
};

/** Ordered name-pattern → cue-group rules. First match wins. */
const NAME_RULES: Array<[RegExp, string]> = [
  [/lunge|split squat|step[- ]?up|step[- ]?down/, "lunge"],
  [/deadlift|rdl|romanian|pull[- ]?through|good morning|back extension|hyperextension/, "hinge"],
  [/hip thrust|glute bridge|kickback.*glute|glute kickback|abduction/, "glute"],
  [/squat|leg press/, "squat"],
  [/incline.*(press|push)/, "incline_push"],
  [/(overhead|shoulder|military|arnold|landmine).*press|press.*(overhead|shoulder)/, "vertical_push"],
  [/bench|chest press|push[- ]?up|dip(?!.*tricep)/, "horizontal_push"],
  [/fly|pec deck|crossover/, "fly"],
  [/pulldown|pull[- ]?up|chin[- ]?up/, "vertical_pull"],
  [/face pull|rear delt|reverse (fly|pec)/, "rear_delt"],
  [/row|shrug/, "horizontal_pull"],
  [/lateral raise|side raise|upright row/, "lateral_raise"],
  [/curl.*(leg|hamstring)|(leg|hamstring).*curl|nordic/, "hamstring"],
  [/curl/, "biceps"],
  [/pushdown|tricep|skull ?crusher|extension.*(overhead|tricep)|kickback/, "triceps"],
  [/leg extension/, "quad"],
  [/calf/, "calf"],
  [/adduct/, "adductor"],
  [/plank|crunch|dead bug|bird dog|pallof|ab |ab-|rollout|leg raise|russian twist|woodchop/, "core"],
];

const COARSE_FALLBACK: Record<string, string> = {
  chest: "horizontal_push",
  back: "horizontal_pull",
  shoulders: "lateral_raise",
  arms: "biceps",
  legs: "squat",
  core: "core",
  cardio: "cardio",
  mobility: "mobility",
};

export function cueForExercise(name: string, coarseGroup?: string): string {
  const n = name.trim().toLowerCase();
  if (n) {
    for (const [pattern, group] of NAME_RULES) {
      if (pattern.test(n)) return CUES[group];
    }
  }
  const fallback = COARSE_FALLBACK[(coarseGroup ?? "").toLowerCase()];
  return fallback ? CUES[fallback] : "";
}

export function cueForCatalogExercise(exercise: CatalogExercise): string {
  return cueForExercise(exercise.name, exercise.coarse_group);
}
