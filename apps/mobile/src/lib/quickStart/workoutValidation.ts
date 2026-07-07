import { bicepFocus, chestVariant, isBucketExercise, isMachineBucketExercise, tricepFocus } from "./exerciseBuckets";
import type { QuickStartCandidate } from "./types";

function hasBucket(
  candidate: QuickStartCandidate,
  slot: string,
  bucket: Parameters<typeof isBucketExercise>[0],
): boolean {
  const pick = candidate.picks.find((entry) => entry.slot === slot);
  return Boolean(pick && isBucketExercise(bucket, pick.exercise));
}

function pick(candidate: QuickStartCandidate, slot: string) {
  return candidate.picks.find((entry) => entry.slot === slot)?.exercise ?? null;
}

function noDuplicateExercises(candidate: QuickStartCandidate): boolean {
  return new Set(candidate.picks.map((entry) => entry.exercise.id)).size === candidate.picks.length;
}

function hasDistinctArmFocus(
  candidate: QuickStartCandidate,
  firstSlot: string,
  secondSlot: string,
  focus: (exercise: NonNullable<ReturnType<typeof pick>>) => string | null,
): boolean {
  const first = pick(candidate, firstSlot);
  const second = pick(candidate, secondSlot);
  if (!first || !second) {
    return false;
  }
  const firstFocus = focus(first);
  const secondFocus = focus(second);
  return Boolean(firstFocus && secondFocus && firstFocus !== secondFocus);
}

function hasMachineBucket(
  candidate: QuickStartCandidate,
  slot: string,
  bucket: Parameters<typeof isMachineBucketExercise>[0],
): boolean {
  const pick = candidate.picks.find((entry) => entry.slot === slot);
  return Boolean(pick && isMachineBucketExercise(bucket, pick.exercise));
}

function hasAtLeastOneIncline(candidate: QuickStartCandidate, slots: string[]): boolean {
  return slots.some((slot) => {
    const exercise = pick(candidate, slot);
    return exercise ? chestVariant(exercise) === "incline" : false;
  });
}

export function getQuickStartValidationErrors(
  candidate: QuickStartCandidate,
): string[] {
  const errors: string[] = [];
  if (!noDuplicateExercises(candidate)) {
    errors.push("Exercises must be unique within a workout.");
    return errors;
  }

  switch (candidate.workoutType) {
    case "push": {
      if (!hasBucket(candidate, "chestA", "chestPress")) errors.push("Push needs a chest press.");
      if (
        !hasBucket(candidate, "chestB", "chestPress") &&
        !hasBucket(candidate, "chestB", "chestFly")
      ) {
        errors.push("Push needs a second chest movement.");
      }
      if (!hasAtLeastOneIncline(candidate, ["chestA", "chestB"])) {
        errors.push("Push needs an incline chest movement.");
      }
      const chestVariants = ["chestA", "chestB"].map((slot) => {
        const exercise = pick(candidate, slot);
        return exercise ? chestVariant(exercise) : null;
      });
      if (chestVariants.every((variant) => variant === "flat")) {
        errors.push("Push cannot use two flat chest movements.");
      }
      if (chestVariants.every((variant) => variant === "decline")) {
        errors.push("Push cannot use two decline chest movements.");
      }
      if (!hasBucket(candidate, "tricepA", "triceps")) errors.push("Push needs triceps.");
      const fourth = pick(candidate, "tricepOrPress");
      if (!fourth || (!isBucketExercise("triceps", fourth) && !isBucketExercise("shoulderPress", fourth))) {
        errors.push("Push needs a second tricep or shoulder press.");
      }
      if (
        fourth &&
        isBucketExercise("triceps", fourth) &&
        !hasDistinctArmFocus(candidate, "tricepA", "tricepOrPress", tricepFocus)
      ) {
        errors.push("Push tricep movements must use different focuses.");
      }
      if (!hasBucket(candidate, "lateralRaise", "lateralRaise")) {
        errors.push("Push needs a lateral raise.");
      }
      break;
    }
    case "pull":
      if (!hasBucket(candidate, "verticalBack", "verticalBack")) errors.push("Pull needs a vertical pull.");
      if (!hasBucket(candidate, "horizontalBack", "horizontalBack")) errors.push("Pull needs a row.");
      if (!hasDistinctArmFocus(candidate, "bicepA", "bicepB", bicepFocus)) {
        errors.push("Pull biceps need different curl focuses.");
      }
      if (!hasBucket(candidate, "rearDelt", "rearDelt")) errors.push("Pull needs rear delts.");
      break;
    case "legs":
    case "lower":
      if (!hasBucket(candidate, "lowerPress", "lowerPress")) errors.push("Lower needs a squat or press.");
      if (!hasBucket(candidate, "quadAccessory", "quadAccessory")) errors.push("Lower needs quad accessory work.");
      if (!hasBucket(candidate, "hamstring", "hamstring")) errors.push("Lower needs hamstrings.");
      if (!hasBucket(candidate, "hipGlute", "hipGlute")) errors.push("Lower needs glutes or hips.");
      if (!hasBucket(candidate, "calves", "calves")) errors.push("Lower needs calves.");
      break;
    case "anterior":
      if (
        !hasBucket(candidate, "chest", "chestPress") &&
        !hasBucket(candidate, "chest", "chestIncline")
      ) {
        errors.push("Anterior needs a chest press.");
      }
      if (
        !hasBucket(candidate, "chestAccessory", "chestFly") &&
        !hasBucket(candidate, "chestAccessory", "chestPress")
      ) {
        errors.push("Anterior needs a second chest movement.");
      }
      if (!hasBucket(candidate, "quadCompound", "lowerPress")) {
        errors.push("Anterior needs a quad compound.");
      }
      if (!hasBucket(candidate, "quadAccessory", "quadAccessory")) {
        errors.push("Anterior needs quad accessory work.");
      }
      if (!hasBucket(candidate, "anteriorDelt", "lateralRaise")) {
        errors.push("Anterior needs anterior delt work.");
      }
      break;
    case "posterior":
      if (!hasBucket(candidate, "verticalBack", "verticalBack")) {
        errors.push("Posterior needs a vertical pull.");
      }
      if (!hasBucket(candidate, "horizontalBack", "horizontalBack")) {
        errors.push("Posterior needs a row.");
      }
      if (!hasBucket(candidate, "hamstring", "hamstring")) {
        errors.push("Posterior needs hamstrings.");
      }
      if (!hasBucket(candidate, "hipGlute", "hipGlute")) {
        errors.push("Posterior needs glutes or hips.");
      }
      if (!hasBucket(candidate, "rearDelt", "rearDelt")) {
        errors.push("Posterior needs rear delts.");
      }
      break;
    case "upper":
      if (!hasBucket(candidate, "chest", "chestPress") && !hasBucket(candidate, "chest", "chestFly")) errors.push("Upper needs chest.");
      if (!hasBucket(candidate, "back", "anyBack")) errors.push("Upper needs back.");
      if (!hasBucket(candidate, "tricep", "triceps")) errors.push("Upper needs triceps.");
      if (!hasBucket(candidate, "bicep", "biceps")) errors.push("Upper needs biceps.");
      if (!hasBucket(candidate, "shoulder", "shoulderAccessory")) errors.push("Upper needs shoulders.");
      break;
    case "full_body":
      if (!hasBucket(candidate, "quad", "lowerPress")) errors.push("Full body needs a leg compound.");
      if (!hasBucket(candidate, "hamOrHip", "hamstring") && !hasBucket(candidate, "hamOrHip", "hipGlute")) {
        errors.push("Full body needs hamstring or hip work.");
      }
      if (!hasBucket(candidate, "chest", "chestPress") && !hasBucket(candidate, "chest", "chestFly")) errors.push("Full body needs chest.");
      if (!hasBucket(candidate, "back", "anyBack")) errors.push("Full body needs back.");
      const finish = pick(candidate, "shoulderOrArm");
      if (
        !finish ||
        (!isBucketExercise("shoulderAccessory", finish) &&
          !isBucketExercise("biceps", finish) &&
          !isBucketExercise("triceps", finish))
      ) {
        errors.push("Full body needs a shoulder or arm movement.");
      }
      break;
    case "core":
      if (!hasBucket(candidate, "flexion", "coreFlexion")) errors.push("Core needs flexion.");
      if (!hasBucket(candidate, "rotation", "coreRotation")) errors.push("Core needs rotation.");
      if (!hasBucket(candidate, "stability", "coreStability")) errors.push("Core needs stability.");
      break;
    case "chest_back": {
      const chestSlots = ["chestA", "chestB"];
      if (chestSlots.some((slot) => !hasBucket(candidate, slot, "chestPress") && !hasBucket(candidate, slot, "chestFly"))) {
        errors.push("Chest/Back needs two chest movements.");
      }
      if (!hasAtLeastOneIncline(candidate, chestSlots)) errors.push("Chest/Back needs incline chest work.");
      if (!hasBucket(candidate, "verticalBack", "verticalBack")) errors.push("Chest/Back needs a vertical pull.");
      if (!hasBucket(candidate, "horizontalBack", "horizontalBack")) errors.push("Chest/Back needs a row.");
      if (!hasBucket(candidate, "finisher", "chestFlyOrPullover")) errors.push("Chest/Back needs a fly or pullover.");
      break;
    }
    case "sharms":
      if (!hasBucket(candidate, "shoulderPress", "shoulderPress")) errors.push("Sharms needs shoulder press.");
      if (!hasBucket(candidate, "lateralRaise", "lateralRaise")) errors.push("Sharms needs side delts.");
      if (!hasBucket(candidate, "rearDelt", "rearDelt")) errors.push("Sharms needs rear delts.");
      if (!hasDistinctArmFocus(candidate, "bicepA", "bicepB", bicepFocus)) errors.push("Sharms biceps need different curl focuses.");
      if (!hasDistinctArmFocus(candidate, "tricepA", "tricepB", tricepFocus)) errors.push("Sharms triceps need different tricep focuses.");
      break;
    case "machines": {
      const chestSlots = ["chestA", "chestB"];
      if (
        chestSlots.some(
          (slot) =>
            !hasMachineBucket(candidate, slot, "chestPress") &&
            !hasMachineBucket(candidate, slot, "chestFly"),
        )
      ) {
        errors.push("Machines needs two chest movements.");
      }
      if (!hasAtLeastOneIncline(candidate, chestSlots)) {
        errors.push("Machines needs incline chest work.");
      }
      if (!hasMachineBucket(candidate, "back", "anyBack")) {
        errors.push("Machines needs a back movement.");
      }
      if (!hasMachineBucket(candidate, "shoulderPress", "shoulderPress")) {
        errors.push("Machines needs shoulder press.");
      }
      if (!hasMachineBucket(candidate, "tricep", "triceps")) {
        errors.push("Machines needs triceps.");
      }
      if (!hasMachineBucket(candidate, "quad", "lowerPress")) {
        errors.push("Machines needs a leg press.");
      }
      break;
    }
  }

  return errors;
}

export function isValidQuickStartCandidate(candidate: QuickStartCandidate): boolean {
  return getQuickStartValidationErrors(candidate).length === 0;
}
