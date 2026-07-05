export interface ExerciseSuggestionRow {
  id?: string;
  name: string;
  coarse_group?: string | null;
  primary_muscles?: string[] | null;
  secondary_muscles?: string[] | null;
  muscle_groups: string[] | null;
  equipment: string[] | null;
  movement: string | null;
  unilateral: boolean | null;
  default_sets: number | null;
  default_reps: number | null;
  default_rest_sec: number | null;
  default_duration_sec?: number | null;
  step_instructions: string | null;
  benefits: string | null;
  common_mistakes: string | null;
  about: string | null;
  movement_pattern?: string | null;
  primary_muscle_group?: string | null;
}

export interface SqlFormFields {
  exerciseId: string;
  exerciseName: string;
  coarseGroup: string;
  primaryMuscles: string;
  secondaryMuscles: string;
  equipment: string;
  movement: string;
  defaultSets: string;
  defaultReps: string;
  defaultRestSec: string;
  defaultDurationSec: string;
  unilateral: string;
  benefits: string;
  commonMistakes: string;
  about: string;
  stepInstructionsJson: string;
  movementPattern: string;
  primaryMuscleGroup: string;
}

export const COARSE_GROUPS = [
  "chest",
  "back",
  "shoulders",
  "arms",
  "legs",
  "core",
  "cardio",
  "mobility",
] as const;

export const MOVEMENTS = [
  "compound",
  "isolation",
  "cardio",
  "mobility",
  "stability",
] as const;

export const EQUIPMENT = [
  "barbell",
  "dumbbell",
  "kettlebell",
  "cable",
  "machine",
  "smith machine",
  "ez bar",
  "bench",
  "pull-up bar",
  "dip station",
  "resistance band",
  "bodyweight",
] as const;

export const MOVEMENT_PATTERNS = [
  "horizontal_push",
  "vertical_push",
  "horizontal_pull",
  "vertical_pull",
  "squat",
  "hinge",
  "lunge",
  "hip_extension",
  "knee_flexion",
  "knee_extension",
  "hip_abduction",
  "hip_adduction",
  "elbow_flexion",
  "elbow_extension",
  "shoulder_abduction",
  "shoulder_flexion",
  "shoulder_horizontal_abduction",
  "core_flexion",
  "core_anti_extension",
  "core_rotation",
  "calf_raise",
  "carry",
  "cardio",
] as const;

export const PRIMARY_MUSCLE_GROUPS = [
  "chest",
  "mid_back",
  "lats",
  "traps",
  "lower_back",
  "shoulders",
  "biceps",
  "triceps",
  "forearms",
  "quads",
  "hamstrings",
  "calves",
  "glutes",
  "adductors",
  "abductors",
  "core",
] as const;

const EQUIPMENT_ALIASES: Record<string, string> = {
  bodyweight: "bodyweight",
  dumbbell: "dumbbell",
  barbell: "barbell",
  kettlebell: "kettlebell",
  cable: "cable",
  machine: "machine",
  bands: "resistance band",
  band: "resistance band",
  "resistance band": "resistance band",
  "smith machine": "smith machine",
  "ez bar": "ez bar",
  bench: "bench",
  "pull-up bar": "pull-up bar",
  "dip station": "dip station",
};

function slugifyExerciseId(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "exercise"
  );
}

function normalizeEquipment(raw: string): string {
  const key = raw.trim().toLowerCase();
  return EQUIPMENT_ALIASES[key] ?? key;
}

function mapEquipmentList(values: string[] | null | undefined): string {
  const mapped = (values ?? [])
    .map(normalizeEquipment)
    .filter((item) => item.length > 0);
  return mapped.join(", ");
}

function textToStepInstructionsJson(text: string | null | undefined): string {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return JSON.stringify(parsed);
    }
  } catch {
    /* fall through to line split */
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\d+[\).\:-]\s*/, "").trim())
    .filter(Boolean);
  if (lines.length === 0) return "";
  return JSON.stringify(lines.map((line, index) => ({ step: index + 1, text: line })));
}

export function deriveSqlFormFields(suggestion: ExerciseSuggestionRow): SqlFormFields {
  const coarseGroup =
    suggestion.coarse_group ??
    (suggestion.muscle_groups ?? []).find((group) =>
      (COARSE_GROUPS as readonly string[]).includes(group),
    ) ??
    "";
  const primaryMuscles =
    (suggestion.primary_muscles ?? []).join(", ") ||
    (suggestion.muscle_groups ?? [])
      .filter((group) => group !== coarseGroup)
      .join(", ");
  const secondaryMuscles = (suggestion.secondary_muscles ?? []).join(", ");
  return {
    exerciseId: slugifyExerciseId(suggestion.name || ""),
    exerciseName: suggestion.name || "",
    coarseGroup,
    primaryMuscles,
    secondaryMuscles,
    equipment: mapEquipmentList(suggestion.equipment),
    movement: suggestion.movement ?? "",
    defaultSets:
      suggestion.default_sets != null ? String(suggestion.default_sets) : "",
    defaultReps:
      suggestion.default_reps != null ? String(suggestion.default_reps) : "",
    defaultRestSec:
      suggestion.default_rest_sec != null
        ? String(suggestion.default_rest_sec)
        : "",
    defaultDurationSec:
      suggestion.default_duration_sec != null
        ? String(suggestion.default_duration_sec)
        : "null",
    unilateral:
      suggestion.unilateral == null ? "" : suggestion.unilateral ? "true" : "false",
    benefits: suggestion.benefits ?? "",
    commonMistakes: suggestion.common_mistakes ?? "",
    about: suggestion.about?.trim() ? suggestion.about.trim() : "NONE",
    stepInstructionsJson: textToStepInstructionsJson(suggestion.step_instructions),
    movementPattern: suggestion.movement_pattern?.trim() || "NONE",
    primaryMuscleGroup: suggestion.primary_muscle_group?.trim() || "NONE",
  };
}

function sqlQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function sqlTextArray(raw: string): string {
  const items = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (items.length === 0) return "array[]::text[]";
  return `array[${items.map((item) => sqlQuote(item)).join(", ")}]`;
}

function parsePositiveInt(raw: string, field: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function parseOptionalDuration(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "null" || trimmed === "") return "null";
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  if (value <= 0) return null;
  return String(value);
}

function parseStepInstructions(raw: string): unknown[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    for (const entry of parsed) {
      if (
        !entry ||
        typeof entry !== "object" ||
        !("step" in entry) ||
        !("text" in entry) ||
        typeof (entry as { step: unknown }).step !== "number" ||
        typeof (entry as { text: unknown }).text !== "string" ||
        !(entry as { text: string }).text.trim()
      ) {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface SqlValidationResult {
  valid: boolean;
  errors: Partial<Record<keyof SqlFormFields, string>>;
  exerciseIdAvailable: boolean | null;
}

export function validateSqlFormFields(
  fields: SqlFormFields,
  exerciseIdAvailable: boolean | null,
): SqlValidationResult {
  const errors: Partial<Record<keyof SqlFormFields, string>> = {};

  const exerciseId = fields.exerciseId.trim().toLowerCase();
  if (!exerciseId) {
    errors.exerciseId = "Required.";
  } else if (!/^[a-z0-9_]+$/.test(exerciseId)) {
    errors.exerciseId = "Lowercase letters, numbers, and underscores only.";
  } else if (exerciseIdAvailable === false) {
    errors.exerciseId = "An exercise with this id already exists.";
  } else if (exerciseIdAvailable === null) {
    errors.exerciseId = "Checking id availability…";
  }

  if (!fields.exerciseName.trim()) errors.exerciseName = "Required.";

  const coarseGroup = fields.coarseGroup.trim().toLowerCase();
  if (!coarseGroup) {
    errors.coarseGroup = "Required.";
  } else if (!(COARSE_GROUPS as readonly string[]).includes(coarseGroup)) {
    errors.coarseGroup = `Must be one of: ${COARSE_GROUPS.join(", ")}.`;
  }

  const primaryMuscles = fields.primaryMuscles
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (primaryMuscles.length === 0) {
    errors.primaryMuscles = "Add at least one muscle.";
  }

  const equipmentItems = fields.equipment
    .split(",")
    .map((item) => normalizeEquipment(item))
    .filter(Boolean);
  if (equipmentItems.length === 0) {
    errors.equipment = "Add at least one item.";
  } else {
    const invalid = equipmentItems.filter(
      (item) => !(EQUIPMENT as readonly string[]).includes(item),
    );
    if (invalid.length > 0) {
      errors.equipment = `Unknown: ${invalid.join(", ")}.`;
    }
  }

  const movement = fields.movement.trim().toLowerCase();
  if (!movement) {
    errors.movement = "Required.";
  } else if (!(MOVEMENTS as readonly string[]).includes(movement)) {
    errors.movement = `Must be one of: ${MOVEMENTS.join(", ")}.`;
  }

  if (parsePositiveInt(fields.defaultSets, "defaultSets") == null) {
    errors.defaultSets = "Enter a whole number greater than 0.";
  }
  if (parsePositiveInt(fields.defaultReps, "defaultReps") == null) {
    errors.defaultReps = "Enter a whole number greater than 0.";
  }
  if (parseNonNegativeInt(fields.defaultRestSec) == null) {
    errors.defaultRestSec = "Enter 0 or a positive whole number.";
  }

  const duration = parseOptionalDuration(fields.defaultDurationSec);
  if (duration == null) {
    errors.defaultDurationSec = 'Use "null" or a positive whole number.';
  }

  const unilateral = fields.unilateral.trim().toLowerCase();
  if (unilateral !== "true" && unilateral !== "false") {
    errors.unilateral = 'Enter "true" or "false".';
  }

  const about = fields.about.trim();
  if (!about) {
    errors.about = 'Required — use "NONE" to skip.';
  } else if (about !== "NONE" && about.includes("<")) {
    errors.about = "Remove placeholder text or use NONE.";
  }

  if (!parseStepInstructions(fields.stepInstructionsJson)) {
    errors.stepInstructionsJson =
      'Required JSON array like [{"step":1,"text":"Set up..."}].';
  }

  const movementPattern = fields.movementPattern.trim();
  if (!movementPattern) {
    errors.movementPattern = 'Required — use "NONE" to skip.';
  } else if (
    movementPattern !== "NONE" &&
    !(MOVEMENT_PATTERNS as readonly string[]).includes(movementPattern)
  ) {
    errors.movementPattern = `Use NONE or one of the allowed patterns.`;
  }

  const primaryMuscleGroup = fields.primaryMuscleGroup.trim();
  if (!primaryMuscleGroup) {
    errors.primaryMuscleGroup = 'Required — use "NONE" to skip.';
  } else if (
    primaryMuscleGroup !== "NONE" &&
    !(PRIMARY_MUSCLE_GROUPS as readonly string[]).includes(primaryMuscleGroup)
  ) {
    errors.primaryMuscleGroup = `Use NONE or one of the allowed groups.`;
  }

  const valid =
    Object.keys(errors).length === 0 && exerciseIdAvailable === true;

  return { valid, errors, exerciseIdAvailable };
}

export function buildExerciseInsertSql(fields: SqlFormFields): string {
  const exerciseId = fields.exerciseId.trim().toLowerCase();
  const coarseGroup = fields.coarseGroup.trim().toLowerCase();
  const movement = fields.movement.trim().toLowerCase();
  const unilateral = fields.unilateral.trim().toLowerCase();
  const about = fields.about.trim();
  const movementPattern = fields.movementPattern.trim();
  const primaryMuscleGroup = fields.primaryMuscleGroup.trim();
  const duration = parseOptionalDuration(fields.defaultDurationSec) ?? "null";
  const stepJson = JSON.stringify(parseStepInstructions(fields.stepInstructionsJson));

  return `do $$
declare
  ------------------------------------------------------------------------
  -- FILL THESE IN — replace only the text inside <ANGLE_BRACKETS>,
  -- keeping any quote marks that surround it. Leave everything below
  -- the "internal working variables" line untouched.
  ------------------------------------------------------------------------
  v_id                   text    := ${sqlQuote(exerciseId)};
  v_name                 text    := ${sqlQuote(fields.exerciseName.trim())};
  v_coarse_group         text    := ${sqlQuote(coarseGroup)};
  v_primary_muscles      text[]  := ${sqlTextArray(fields.primaryMuscles)};
  v_secondary_muscles    text[]  := ${sqlTextArray(fields.secondaryMuscles)};
  v_equipment            text[]  := ${sqlTextArray(fields.equipment.split(",").map(normalizeEquipment).join(","))};
  v_movement             text    := ${sqlQuote(movement)};
  v_default_sets         int     := ${parsePositiveInt(fields.defaultSets, "defaultSets")};
  v_default_reps         int     := ${parsePositiveInt(fields.defaultReps, "defaultReps")};
  v_default_rest_sec     int     := ${parseNonNegativeInt(fields.defaultRestSec)};
  v_default_duration_sec int     := ${duration};
  v_unilateral           boolean := ${unilateral};
  v_benefits             text[]  := ${sqlTextArray(fields.benefits)};
  v_common_mistakes      text[]  := ${sqlTextArray(fields.commonMistakes)};
  v_about                text    := ${sqlQuote(about)};
  v_step_instructions    jsonb   := ${sqlQuote(stepJson)}::jsonb;
  v_movement_pattern     text    := ${sqlQuote(movementPattern)};
  v_primary_muscle_group text    := ${sqlQuote(primaryMuscleGroup)};

  ------------------------------------------------------------------------
  -- internal working variables — do not edit anything below this line
  ------------------------------------------------------------------------
  v_allowed_coarse_groups text[] := array['chest','back','shoulders','arms','legs','core','cardio','mobility'];
  v_allowed_movements     text[] := array['compound','isolation','cardio','mobility','stability'];
  v_allowed_equipment     text[] := array['barbell','dumbbell','kettlebell','cable','machine','smith machine','ez bar','bench','pull-up bar','dip station','resistance band','bodyweight'];
  v_allowed_patterns      text[] := array['horizontal_push','vertical_push','horizontal_pull','vertical_pull','squat','hinge','lunge','hip_extension','knee_flexion','knee_extension','hip_abduction','hip_adduction','elbow_flexion','elbow_extension','shoulder_abduction','shoulder_flexion','shoulder_horizontal_abduction','core_flexion','core_anti_extension','core_rotation','calf_raise','carry','cardio'];
  v_allowed_muscle_groups text[] := array['chest','mid_back','lats','traps','lower_back','shoulders','biceps','triceps','forearms','quads','hamstrings','calves','glutes','adductors','abductors','core'];
  v_equip text;
  v_step  jsonb;
begin
  -- id
  if v_id is null or trim(v_id) = '' or v_id like '%<%' then
    raise exception 'Format not matching: EXERCISE_ID is missing or still has the <placeholder> in it.';
  end if;
  if v_id !~ '^[a-z0-9_]+$' then
    raise exception 'Format not matching: EXERCISE_ID "%" must be lowercase letters, numbers, and underscores only.', v_id;
  end if;
  if exists (select 1 from public.exercises where id = v_id) then
    raise exception 'Cannot add: an exercise with id "%" already exists. Pick a different id or edit that row instead.', v_id;
  end if;

  -- name
  if v_name is null or trim(v_name) = '' or v_name like '%<%' then
    raise exception 'Format not matching: EXERCISE_NAME is missing or still has the <placeholder> in it.';
  end if;

  -- coarse_group
  if not (v_coarse_group = any(v_allowed_coarse_groups)) then
    raise exception 'Format not matching: COARSE_GROUP "%" is invalid. Must be one of: %', v_coarse_group, array_to_string(v_allowed_coarse_groups, ', ');
  end if;

  -- primary_muscles
  if v_primary_muscles is null or array_length(v_primary_muscles, 1) is null then
    raise exception 'Format not matching: PRIMARY_MUSCLES must list at least one muscle.';
  end if;

  -- equipment
  if v_equipment is null or array_length(v_equipment, 1) is null then
    raise exception 'Format not matching: EQUIPMENT must list at least one item.';
  end if;
  foreach v_equip in array v_equipment loop
    if not (v_equip = any(v_allowed_equipment)) then
      raise exception 'Format not matching: EQUIPMENT value "%" is not recognized. Must be one of: %', v_equip, array_to_string(v_allowed_equipment, ', ');
    end if;
  end loop;

  -- movement
  if not (v_movement = any(v_allowed_movements)) then
    raise exception 'Format not matching: MOVEMENT "%" is invalid. Must be one of: %', v_movement, array_to_string(v_allowed_movements, ', ');
  end if;

  -- numeric fields
  if v_default_sets is null or v_default_sets <= 0 then
    raise exception 'Format not matching: DEFAULT_SETS must be a whole number greater than 0.';
  end if;
  if v_default_reps is null or v_default_reps <= 0 then
    raise exception 'Format not matching: DEFAULT_REPS must be a whole number greater than 0.';
  end if;
  if v_default_rest_sec is null or v_default_rest_sec < 0 then
    raise exception 'Format not matching: DEFAULT_REST_SEC must be 0 or greater.';
  end if;
  if v_default_duration_sec is not null and v_default_duration_sec <= 0 then
    raise exception 'Format not matching: DEFAULT_DURATION_SEC must be greater than 0, or left as null.';
  end if;

  -- unilateral
  if v_unilateral is null then
    raise exception 'Format not matching: UNILATERAL must be true or false, not left blank.';
  end if;

  -- step_instructions
  if v_step_instructions is null or jsonb_typeof(v_step_instructions) is distinct from 'array' or jsonb_array_length(v_step_instructions) = 0 then
    raise exception 'Format not matching: STEP_INSTRUCTIONS must be a JSON array with at least one step, shaped like [{"step":1,"text":"..."}].';
  end if;
  for v_step in select * from jsonb_array_elements(v_step_instructions) loop
    if not (v_step ? 'step') or not (v_step ? 'text') then
      raise exception 'Format not matching: every STEP_INSTRUCTIONS entry needs a "step" number and a "text" string. Bad entry: %', v_step;
    end if;
    if jsonb_typeof(v_step->'step') <> 'number' then
      raise exception 'Format not matching: "step" must be a number. Bad entry: %', v_step;
    end if;
    if jsonb_typeof(v_step->'text') <> 'string' or trim(both '"' from (v_step->'text')::text) = '' then
      raise exception 'Format not matching: "text" must be a non-empty string. Bad entry: %', v_step;
    end if;
  end loop;

  -- optional text fields (NONE sentinel -> null)
  if v_about = 'NONE' then
    v_about := null;
  elsif v_about like '%<%' or trim(v_about) = '' then
    raise exception 'Format not matching: ABOUT is blank or still has a <placeholder>. Use NONE (exactly) to skip it.';
  end if;

  if v_movement_pattern = 'NONE' then
    v_movement_pattern := null;
  elsif not (v_movement_pattern = any(v_allowed_patterns)) then
    raise exception 'Format not matching: MOVEMENT_PATTERN "%" is invalid. Use NONE to skip, or one of: %', v_movement_pattern, array_to_string(v_allowed_patterns, ', ');
  end if;

  if v_primary_muscle_group = 'NONE' then
    v_primary_muscle_group := null;
  elsif not (v_primary_muscle_group = any(v_allowed_muscle_groups)) then
    raise exception 'Format not matching: PRIMARY_MUSCLE_GROUP "%" is invalid. Use NONE to skip, or one of: %', v_primary_muscle_group, array_to_string(v_allowed_muscle_groups, ', ');
  end if;

  ------------------------------------------------------------------------
  -- All checks passed — this is the only place anything gets written.
  ------------------------------------------------------------------------
  insert into public.exercises (
    id, name, coarse_group, primary_muscles, secondary_muscles, equipment,
    movement, default_sets, default_reps, default_rest_sec, default_duration_sec,
    unilateral, status, sort_order, benefits, step_instructions, common_mistakes,
    about, movement_pattern, primary_muscle_group, catalog_source, catalog_visible
  ) values (
    v_id, v_name, v_coarse_group, v_primary_muscles, v_secondary_muscles, v_equipment,
    v_movement, v_default_sets, v_default_reps, v_default_rest_sec, v_default_duration_sec,
    v_unilateral, 'approved', 0, v_benefits, v_step_instructions, v_common_mistakes,
    v_about, v_movement_pattern, v_primary_muscle_group, 'legacy', true
  );

  raise notice 'Success: exercise "%" (id: %) was added and is now live in the app.', v_name, v_id;
end $$;`;
}

export const SQL_FIELD_DEFS: {
  key: keyof SqlFormFields;
  label: string;
  hint?: string;
  example?: string;
  mono?: boolean;
}[] = [
  {
    key: "exerciseId",
    label: "Exercise ID",
    hint: "Unique slug — lowercase, numbers, underscores only.",
    example: "incline_dumbbell_press",
  },
  {
    key: "exerciseName",
    label: "Exercise name",
    hint: "Display name shown in the app.",
    example: "Incline Dumbbell Press",
  },
  {
    key: "coarseGroup",
    label: "Coarse group",
    hint: "One bucket — where the exercise lives in the library.",
    example: "chest",
  },
  {
    key: "primaryMuscles",
    label: "Primary muscles",
    hint: "Main muscles worked. Comma-separated free text.",
    example: "chest, shoulders",
  },
  {
    key: "secondaryMuscles",
    label: "Secondary muscles",
    hint: "Helper muscles. Leave empty if none.",
    example: "triceps",
  },
  {
    key: "equipment",
    label: "Equipment",
    hint: `Pick from: ${EQUIPMENT.join(", ")}`,
    example: "dumbbell, bench",
  },
  {
    key: "movement",
    label: "Movement type",
    hint: "compound = multi-joint, isolation = single muscle focus.",
    example: "compound",
  },
  { key: "defaultSets", label: "Default sets", hint: "Typical starting sets.", example: "3" },
  { key: "defaultReps", label: "Default reps", hint: "Typical reps per set.", example: "10" },
  {
    key: "defaultRestSec",
    label: "Default rest (sec)",
    hint: "Rest between sets in seconds.",
    example: "90",
  },
  {
    key: "defaultDurationSec",
    label: "Default duration (sec)",
    hint: "Only for timed moves (plank, cardio). Otherwise null.",
    example: "null",
  },
  {
    key: "unilateral",
    label: "Unilateral",
    hint: "One side at a time?",
    example: "false",
  },
  {
    key: "benefits",
    label: "Benefits",
    hint: "Short phrases, comma-separated. Leave empty to skip.",
    example: "Targets upper chest, Allows independent arm loading",
  },
  {
    key: "commonMistakes",
    label: "Common mistakes",
    hint: "Short phrases, comma-separated. Leave empty to skip.",
    example: "Flaring elbows too wide, Bench angle too steep",
  },
  {
    key: "about",
    label: "About",
    hint: "One paragraph of context, or NONE to skip.",
    example: "NONE",
  },
  {
    key: "stepInstructionsJson",
    label: "Step instructions JSON",
    hint: "Numbered steps as JSON. At least one step required.",
    example:
      '[{"step":1,"text":"Set an incline bench to 30–45°."},{"step":2,"text":"Press dumbbells up until arms are extended."},{"step":3,"text":"Lower with control to chest level."}]',
    mono: true,
  },
  {
    key: "movementPattern",
    label: "Movement pattern",
    hint: `Biomechanics tag. Use NONE if unsure. e.g. ${MOVEMENT_PATTERNS.slice(0, 4).join(", ")}…`,
    example: "horizontal_push",
  },
  {
    key: "primaryMuscleGroup",
    label: "Primary muscle group",
    hint: `Finer taxonomy than coarse group. Use NONE if unsure. e.g. ${PRIMARY_MUSCLE_GROUPS.slice(0, 6).join(", ")}…`,
    example: "chest",
  },
];

/** Reference values for admin docs / the SQL modal example panel. */
export const INCLINE_DUMBBELL_PRESS_EXAMPLE: SqlFormFields = {
  exerciseId: "incline_dumbbell_press",
  exerciseName: "Incline Dumbbell Press",
  coarseGroup: "chest",
  primaryMuscles: "chest, shoulders",
  secondaryMuscles: "triceps",
  equipment: "dumbbell, bench",
  movement: "compound",
  defaultSets: "3",
  defaultReps: "10",
  defaultRestSec: "90",
  defaultDurationSec: "null",
  unilateral: "false",
  benefits: "Targets upper chest, Allows independent arm loading",
  commonMistakes: "Flaring elbows too wide, Bench angle too steep",
  about: "NONE",
  stepInstructionsJson:
    '[{"step":1,"text":"Set an incline bench to 30–45° and sit with a dumbbell in each hand."},{"step":2,"text":"Press the dumbbells up until your arms are extended."},{"step":3,"text":"Lower with control until dumbbells reach chest level, then repeat."}]',
  movementPattern: "horizontal_push",
  primaryMuscleGroup: "chest",
};
