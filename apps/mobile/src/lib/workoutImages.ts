import type { ImageSourcePropType } from "react-native";

/**
 * Maps exercise / workout names to hand-drawn custom PNGs in
 * `assets/customImages/`. Accepts any casing; normalises internally.
 *
 * Resolution order:
 *   1. Exact keyword match against the title or first exercise name
 *   2. Fuzzy substring scan (longest match wins)
 *   3. Muscle-group / day-type fallback from the title
 *   4. `null` — caller decides what to render when nothing matches
 */

const IMAGES = {
  "ab wheel":               require("../../assets/customImages/ab-wheel.png"),
  "barbell row":            require("../../assets/customImages/barbell-row.png"),
  "bench press":            require("../../assets/customImages/bench-press.png"),
  "bicep curl":             require("../../assets/customImages/bicep-curl.png"),
  "bulgarian split squat":  require("../../assets/customImages/bulgarian-split-squat.png"),
  "cable crossover":        require("../../assets/customImages/cable-crossover.png"),
  "cable crunch":           require("../../assets/customImages/cable-crunch.png"),
  "calf raise":             require("../../assets/customImages/calf-raise.png"),
  "cardio":                 require("../../assets/customImages/cardio.png"),
  "chest fly":              require("../../assets/customImages/chest-fly.png"),
  "core":                   require("../../assets/customImages/core.png"),
  "crunch":                 require("../../assets/customImages/crunch.png"),
  "cycling":                require("../../assets/customImages/cycling.png"),
  "deadlift":               require("../../assets/customImages/deadlift.png"),
  "dips":                   require("../../assets/customImages/dips.png"),
  "dumbbell press":         require("../../assets/customImages/dumbbell-press.png"),
  "dumbbell row":           require("../../assets/customImages/dumbbell-row.png"),
  "face pull":              require("../../assets/customImages/face-pull.png"),
  "front raise":            require("../../assets/customImages/front-raise.png"),
  "front squat":            require("../../assets/customImages/front-squat.png"),
  "full body":              require("../../assets/customImages/full-body.png"),
  "goblet squat":           require("../../assets/customImages/goblet-squat.png"),
  "hammer curl":            require("../../assets/customImages/hammer-curl.png"),
  "hanging leg raise":      require("../../assets/customImages/hanging-leg-raise.png"),
  "hip thrust":             require("../../assets/customImages/hip-thrust.png"),
  "incline bench press":    require("../../assets/customImages/incline-bench-press.png"),
  "jump rope":              require("../../assets/customImages/jump-rope.png"),
  "lat pulldown":           require("../../assets/customImages/lat-pulldown.png"),
  "lateral raise":          require("../../assets/customImages/lateral-raise.png"),
  "leg curl":               require("../../assets/customImages/leg-curl.png"),
  "leg extension":          require("../../assets/customImages/leg-extension.png"),
  "leg press":              require("../../assets/customImages/leg-press.png"),
  "legs":                   require("../../assets/customImages/legs.png"),
  "lower":                  require("../../assets/customImages/lower.png"),
  "lunges":                 require("../../assets/customImages/lunges.png"),
  "overhead press":         require("../../assets/customImages/overhead-press.png"),
  "plank":                  require("../../assets/customImages/plank.png"),
  "preacher curl":          require("../../assets/customImages/preacher-curl.png"),
  "pull up":                require("../../assets/customImages/pull-up.png"),
  "pull":                   require("../../assets/customImages/pull.png"),
  "push up":                require("../../assets/customImages/push-up.png"),
  "push":                   require("../../assets/customImages/push.png"),
  "rear delt fly":          require("../../assets/customImages/rear-delt-fly.png"),
  "romanian deadlift":      require("../../assets/customImages/romanian-deadlift.png"),
  "rowing":                 require("../../assets/customImages/rowing.png"),
  "russian twist":          require("../../assets/customImages/russian-twist.png"),
  "seated cable row":       require("../../assets/customImages/seated-cable-row.png"),
  "shoulder press":         require("../../assets/customImages/shoulder-press.png"),
  "shrugs":                 require("../../assets/customImages/shrugs.png"),
  "skull crusher":          require("../../assets/customImages/skull-crusher.png"),
  "squat":                  require("../../assets/customImages/squat.png"),
  "treadmill run":          require("../../assets/customImages/treadmill-run.png"),
  "tricep extension":       require("../../assets/customImages/tricep-extension.png"),
  "tricep pushdown":        require("../../assets/customImages/tricep-pushdown.png"),
  "upper":                  require("../../assets/customImages/upper.png"),
} as const satisfies Record<string, ImageSourcePropType>;

type ImageKey = keyof typeof IMAGES;
const IMAGE_KEYS = Object.keys(IMAGES) as ImageKey[];
const IMAGE_KEYS_BY_LENGTH = [...IMAGE_KEYS].sort((a, b) => b.length - a.length);

const ALIASES: Record<string, ImageKey> = {
  "back squat":             "squat",
  "barbell squat":          "squat",
  "barbell back squat":     "squat",
  "hack squat":             "squat",
  "smith machine bench press": "bench press",
  "smith machine incline bench press": "incline bench press",
  "smith machine squat":    "squat",
  "smith machine shoulder press": "overhead press",
  "smith machine row":      "barbell row",
  "smith machine rdl":      "romanian deadlift",
  "smith machine romanian deadlift": "romanian deadlift",
  "single arm dumbbell row": "dumbbell row",
  "single-arm dumbbell row": "dumbbell row",

  "flat bench press":       "bench press",
  "barbell bench press":    "bench press",
  "db bench press":         "bench press",
  "dumbbell bench press":   "bench press",
  "close grip bench press": "bench press",

  "incline press":          "incline bench press",
  "incline dumbbell press": "incline bench press",
  "incline db press":       "incline bench press",

  "flat press":             "dumbbell press",
  "chest press":            "dumbbell press",
  "machine chest press":    "dumbbell press",

  "lunge":                  "lunges",
  "walking lunge":          "lunges",
  "dumbbell lunge":         "lunges",
  "split squat":            "lunges",

  "rdl":                    "romanian deadlift",
  "stiff leg deadlift":     "romanian deadlift",

  "hamstring curl":         "leg curl",
  "seated hamstring curls":  "leg curl",
  "lying leg curl":         "leg curl",
  "nordic curl":            "leg curl",

  "quad extension":         "leg extension",

  "pull-up":                "pull up",
  "pullup":                 "pull up",
  "chin up":                "pull up",
  "chin-up":                "pull up",

  "push-up":                "push up",
  "pushup":                 "push up",

  "barbell curl":           "bicep curl",
  "curl":                   "bicep curl",
  "curls":                  "bicep curl",
  "ez bar curl":            "bicep curl",
  "cable curl":             "bicep curl",
  "concentration curl":     "bicep curl",

  "standing calf raise":    "calf raise",
  "seated calf raise":      "calf raise",
  "calf raises":            "calf raise",

  "dip":                    "dips",
  "tricep dip":             "dips",
  "bench dip":              "dips",

  "cable fly":              "chest fly",
  "pec deck":               "chest fly",
  "dumbbell fly":           "chest fly",
  "cable flye":             "chest fly",

  "reverse fly":            "rear delt fly",
  "rear fly":               "rear delt fly",
  "machine rear delt fly":  "rear delt fly",

  "cable row":              "seated cable row",
  "low row":                "seated cable row",
  "machine row":            "seated cable row",

  "t bar row":              "barbell row",
  "t-bar row":              "barbell row",
  "bent over row":          "barbell row",
  "pendlay row":            "barbell row",
  "single arm dumbbell row": "dumbbell row",

  "military press":         "overhead press",
  "ohp":                    "overhead press",
  "arnold press":           "shoulder press",
  "dumbbell shoulder press":"shoulder press",

  "face pulls":             "face pull",
  "upright row":            "face pull",

  "side raise":             "lateral raise",
  "side lateral raise":     "lateral raise",

  "front raises":           "front raise",
  "dumbbell front raise":   "front raise",

  "shrug":                  "shrugs",
  "barbell shrug":          "shrugs",
  "dumbbell shrug":         "shrugs",

  "skull crushers":         "skull crusher",
  "lying tricep extension": "skull crusher",

  "tricep kickback":        "tricep extension",
  "overhead tricep extension": "tricep extension",

  "rope pushdown":          "tricep pushdown",
  "cable pushdown":         "tricep pushdown",

  "ab rollout":             "ab wheel",
  "ab wheel rollout":       "ab wheel",

  "sit up":                 "crunch",
  "crunches":               "crunch",
  "sit-ups":                "crunch",

  "plank hold":             "plank",
  "planks":                 "plank",
  "side plank":             "plank",

  "russian twists":         "russian twist",

  "hanging leg raises":     "hanging leg raise",
  "knee raise":             "hanging leg raise",
  "leg raise":              "hanging leg raise",

  "cable crunches":         "cable crunch",
  "kneeling cable crunch":  "cable crunch",

  "barbell hip thrust":     "hip thrust",
  "glute bridge":           "hip thrust",

  "hip adduction":          "legs",
  "hip abduction":          "legs",
  "adductor machine":       "legs",
  "step up":                "legs",

  "run":                    "treadmill run",
  "running":                "treadmill run",
  "treadmill":              "treadmill run",
  "jogging":                "treadmill run",

  "bike":                   "cycling",
  "cycle":                  "cycling",
  "spin":                   "cycling",

  "skipping":               "jump rope",
  "jump roping":            "jump rope",

  "rowing machine":         "rowing",
  "row machine":            "rowing",
  "erg":                    "rowing",

  "hiit":                   "cardio",
  "conditioning":           "cardio",
  "elliptical":             "cardio",
  "stair master":           "cardio",
  "stairs":                 "cardio",
};

const TITLE_KEYWORDS: [RegExp, ImageKey][] = [
  [/\bfull\s*body\b/i,     "full body"],
  [/\bupper\b/i,           "upper"],
  [/\blower\b/i,           "lower"],
  [/\bpush\s*day\b/i,      "push"],
  [/\bpull\s*day\b/i,      "pull"],
  [/\bpush\b/i,            "push"],
  [/\bpull\b/i,            "pull"],
  [/\bleg\s*day\b/i,       "legs"],
  [/\blegs?\b/i,           "legs"],
  [/\bchest\b/i,           "bench press"],
  [/\bback\b/i,            "pull"],
  [/\bshoulder/i,          "shoulder press"],
  [/\barm/i,               "bicep curl"],
  [/\bbicep/i,             "bicep curl"],
  [/\btricep/i,            "tricep extension"],
  [/\bcore\b/i,            "core"],
  [/\babs?\b/i,            "core"],
  [/\bcardio\b/i,          "cardio"],
];

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Resolve the best custom image for a workout.
 *
 * @param title      Workout title (e.g. "Push Day", "Leg Day")
 * @param exercises  Array of exercise names from the plan's first block
 */
export function getWorkoutImage(
  title: string | null | undefined,
  exercises?: (string | null | undefined)[] | null,
): ImageSourcePropType | null {
  const norm = normalize(title ?? "");

  if (norm && ALIASES[norm] != null) return IMAGES[ALIASES[norm]];
  if (norm && norm in IMAGES) return IMAGES[norm as ImageKey];

  const firstExercise = normalize((exercises ?? [])[0] ?? "");
  if (firstExercise && ALIASES[firstExercise] != null) return IMAGES[ALIASES[firstExercise]];
  if (firstExercise && firstExercise in IMAGES) return IMAGES[firstExercise as ImageKey];

  for (const exercise of (exercises ?? []).slice(0, 5)) {
    const n = normalize(exercise ?? "");
    if (!n) continue;
    if (ALIASES[n] != null) return IMAGES[ALIASES[n]];
    if (n in IMAGES) return IMAGES[n as ImageKey];
  }

  for (const key of IMAGE_KEYS_BY_LENGTH) {
    if (norm.includes(key)) return IMAGES[key];
  }

  for (const exercise of (exercises ?? []).slice(0, 5)) {
    const n = normalize(exercise ?? "");
    if (!n) continue;
    for (const key of IMAGE_KEYS_BY_LENGTH) {
      if (n.includes(key)) return IMAGES[key];
    }
  }

  for (const [pattern, key] of TITLE_KEYWORDS) {
    if (pattern.test(title ?? "")) return IMAGES[key];
  }

  return null;
}

/**
 * Resolve image for a single exercise name (for exercise-level thumbnails).
 */
export function getExerciseImage(
  name: string | null | undefined,
): ImageSourcePropType | null {
  return getWorkoutImage(null, [name]);
}
