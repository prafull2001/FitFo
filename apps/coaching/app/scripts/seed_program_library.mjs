// Seed the coach program library with 6 starter templates per active coach.
//
// Each template is 4 weeks with a real progression arc:
//   W1 Base (2 RIR) -> W2 Build (+1 set on the first lift, closer to failure)
//   -> W3 Push (heavier, top of rep range) -> W4 Deload (half the sets).
//
// Idempotent: skips any (coach, name) template that already exists.
// Run: node scripts/seed_program_library.mjs
//
// Uses the Supabase Management API (same path as the other ops scripts).

const PROJECT = "bafzuretzbspcxcbkobt";
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN || "REPLACE_WITH_YOUR_SUPABASE_ACCESS_TOKEN";
const COACHES = [
  { id: "effe4529-0af5-4850-8b17-12debedc1b4a", handle: "jacob" },
  { id: "b50affa6-8515-4c90-a619-1fce62ed4bb5", handle: "nuno" },
];

async function runSql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT}/database/query`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/537.36",
    },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`SQL ${res.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return text; }
}

// ex(name, sets, reps, notes?) -> exercise object in the canonical weeks shape
const ex = (name, sets, reps, notes) => ({ name, sets, reps, ...(notes ? { notes } : {}) });

// A program is defined once as its base week of days; buildWeeks() derives
// the 4-week arc from that.
function buildWeeks(days) {
  const themes = [
    "Base week: find your working weights. Leave 2 reps in reserve on every set.",
    "Build week: same weights, push each set 1 rep closer to failure. First lift of each day gets one extra set.",
    "Push week: add weight on the first two lifts of each day. Top of the rep range, nothing past RPE 9.",
    "Deload week: every lift drops to 2 working sets at about 60 percent. Move crisp, leave the gym fresh.",
  ];
  return [0, 1, 2, 3].map((w) => ({
    week: w + 1,
    theme: themes[w],
    workouts: days.map((d, i) => ({
      day: w * 7 + i + 1,
      name: d.name,
      duration: d.duration,
      exercises: d.exercises.map((e, ei) => {
        if (w === 1 && ei === 0) return { ...e, sets: e.sets + 1 };
        if (w === 3) return { ...e, sets: Math.max(2, Math.ceil(e.sets / 2)) };
        return { ...e };
      }),
    })),
  }));
}

const PROGRAMS = [
  {
    name: "Push Pull Legs (6-Day)",
    program_type: "hypertrophy",
    sessions_per_week: 6,
    time_per_session: 60,
    equipment: "Full gym",
    description: "The classic high-frequency size builder. Every muscle twice a week, big lifts first, isolation after. For people who can actually train 6 days.",
    nutrition_approach: "Slight surplus on training days, protein at 1g per lb. This volume only grows on enough food.",
    non_negotiables: ["Log every working set.", "Hit the rep target before adding weight.", "If you miss a day, skip it. Never stack two days."],
    tags: ["starter", "hypertrophy", "6-day"],
    days: [
      { name: "Push A (chest focus)", duration: 60, exercises: [
        ex("Barbell Bench Press", 4, "6-8", "RPE 7-8. Same bar path every rep."),
        ex("Seated DB Shoulder Press", 3, "8-10"),
        ex("Incline DB Press", 3, "10-12"),
        ex("Cable Lateral Raise", 3, "12-15"),
        ex("Triceps Rope Pushdown", 3, "10-12"),
        ex("Overhead Cable Extension", 2, "12-15"),
      ]},
      { name: "Pull A (deadlift day)", duration: 60, exercises: [
        ex("Deadlift", 3, "5", "RPE 7. Crisp reps, no grinders."),
        ex("Lat Pulldown", 3, "8-10"),
        ex("Chest-Supported Row", 3, "10-12"),
        ex("Face Pull", 3, "15"),
        ex("EZ-Bar Curl", 3, "10-12"),
        ex("Hammer Curl", 2, "12-15"),
      ]},
      { name: "Legs A (squat focus)", duration: 60, exercises: [
        ex("Back Squat", 4, "6-8", "RPE 7-8. Depth before load."),
        ex("Romanian Deadlift", 3, "8-10"),
        ex("Leg Press", 3, "10-12"),
        ex("Seated Leg Curl", 3, "10-12"),
        ex("Standing Calf Raise", 4, "10-12"),
        ex("Hanging Knee Raise", 3, "12-15"),
      ]},
      { name: "Push B (shoulder focus)", duration: 60, exercises: [
        ex("Standing Overhead Press", 4, "6-8", "Squeeze glutes, no lean-back."),
        ex("Flat DB Press", 3, "8-10"),
        ex("Cable Fly", 3, "12-15"),
        ex("DB Lateral Raise", 3, "12-15"),
        ex("Skullcrusher", 3, "10-12"),
        ex("Dips", 2, "AMRAP", "Bodyweight. Stop 1 rep shy of failure."),
      ]},
      { name: "Pull B (row focus)", duration: 60, exercises: [
        ex("Barbell Row", 4, "6-8", "Strict torso angle. No heaving."),
        ex("Pull-Up or Assisted Pull-Up", 3, "6-10"),
        ex("Single-Arm DB Row", 3, "10-12"),
        ex("Reverse Pec Deck", 3, "12-15"),
        ex("Incline DB Curl", 3, "10-12"),
        ex("Cable Curl", 2, "12-15"),
      ]},
      { name: "Legs B (posterior chain)", duration: 60, exercises: [
        ex("Hack Squat or Front Squat", 4, "6-8"),
        ex("Hip Thrust", 3, "8-10", "Full lockout, 1-second squeeze at the top."),
        ex("Walking Lunge", 3, "10-12", "Per leg."),
        ex("Lying Leg Curl", 3, "10-12"),
        ex("Seated Calf Raise", 4, "12-15"),
        ex("Cable Crunch", 3, "12-15"),
      ]},
    ],
  },
  {
    name: "Upper Lower (4-Day)",
    program_type: "hypertrophy",
    sessions_per_week: 4,
    time_per_session: 60,
    equipment: "Full gym",
    description: "The best balance of size, strength, and recovery for most lifters. Two heavy days, two volume days, three rest days.",
    nutrition_approach: "Maintenance to slight surplus. Protein 0.8 to 1g per lb, carbs around training.",
    non_negotiables: ["Hit protein every day.", "Log every working set.", "10k steps on rest days."],
    tags: ["starter", "hypertrophy", "4-day"],
    days: [
      { name: "Upper A (heavy)", duration: 60, exercises: [
        ex("Barbell Bench Press", 4, "5-6", "RPE 8 on the last set."),
        ex("Barbell Row", 4, "6-8"),
        ex("Standing Overhead Press", 3, "6-8"),
        ex("Lat Pulldown", 3, "8-10"),
        ex("EZ-Bar Curl", 2, "10-12"),
        ex("Triceps Rope Pushdown", 2, "10-12"),
      ]},
      { name: "Lower A (heavy)", duration: 60, exercises: [
        ex("Back Squat", 4, "5-6", "RPE 8 on the last set. Depth first."),
        ex("Romanian Deadlift", 3, "6-8"),
        ex("Leg Press", 3, "8-10"),
        ex("Seated Leg Curl", 3, "8-10"),
        ex("Standing Calf Raise", 4, "8-10"),
        ex("Plank", 3, "45 sec"),
      ]},
      { name: "Upper B (volume)", duration: 60, exercises: [
        ex("Incline DB Press", 4, "8-10"),
        ex("Chest-Supported Row", 4, "8-10"),
        ex("Seated DB Shoulder Press", 3, "10-12"),
        ex("Cable Fly", 2, "12-15"),
        ex("Face Pull", 3, "15"),
        ex("DB Lateral Raise", 2, "12-15"),
      ]},
      { name: "Lower B (volume)", duration: 60, exercises: [
        ex("Deadlift", 3, "5", "RPE 7-8. Reset every rep."),
        ex("Hip Thrust", 3, "8-10"),
        ex("Bulgarian Split Squat", 3, "10-12", "Per leg. Rear foot elevated."),
        ex("Leg Extension", 3, "12-15"),
        ex("Seated Calf Raise", 4, "12-15"),
        ex("Hanging Leg Raise", 3, "10-15"),
      ]},
    ],
  },
  {
    name: "Full Body (3-Day)",
    program_type: "beginner",
    sessions_per_week: 3,
    time_per_session: 45,
    equipment: "Full gym",
    description: "Three focused 45-minute sessions. The right starting point for new clients, busy schedules, or anyone coming back from a layoff.",
    nutrition_approach: "Keep it simple: protein at every meal, vegetables twice a day, water before coffee.",
    non_negotiables: ["Never miss two sessions in a row.", "Log every working set.", "Walk every day."],
    tags: ["starter", "beginner", "3-day"],
    days: [
      { name: "Day 1 (squat focus)", duration: 45, exercises: [
        ex("Back Squat", 3, "6-8", "Learn the pattern before chasing load."),
        ex("Flat DB Press", 3, "8-10"),
        ex("Chest-Supported Row", 3, "10-12"),
        ex("DB Lateral Raise", 2, "12-15"),
        ex("Plank", 3, "30-45 sec"),
      ]},
      { name: "Day 2 (hinge focus)", duration: 45, exercises: [
        ex("Romanian Deadlift", 3, "6-8", "Push hips back, soft knees, flat back."),
        ex("Standing Overhead Press", 3, "6-8"),
        ex("Lat Pulldown", 3, "8-10"),
        ex("Walking Lunge", 2, "10-12", "Per leg."),
        ex("Cable Crunch", 3, "12-15"),
      ]},
      { name: "Day 3 (volume day)", duration: 45, exercises: [
        ex("Leg Press", 3, "10-12"),
        ex("Incline DB Press", 3, "8-10"),
        ex("Single-Arm DB Row", 3, "10-12"),
        ex("EZ-Bar Curl", 2, "10-12"),
        ex("Triceps Rope Pushdown", 2, "10-12"),
        ex("Standing Calf Raise", 3, "10-12"),
      ]},
    ],
  },
  {
    name: "Strength Foundations (4-Day)",
    program_type: "strength",
    sessions_per_week: 4,
    time_per_session: 70,
    equipment: "Barbell + rack",
    description: "One main lift per day: squat, bench, deadlift, press. Linear weekly jumps while they last, smart accessories behind each lift.",
    nutrition_approach: "Eat at maintenance or above. Strength does not move on a crash diet.",
    non_negotiables: ["Warm up to the bar weight, never skip ramp sets.", "Video your top set once a week.", "If a rep grinds, the next session repeats the weight."],
    tags: ["starter", "strength", "4-day"],
    days: [
      { name: "Squat day", duration: 70, exercises: [
        ex("Back Squat", 5, "5", "Start near 75 percent of max. Add 5 lbs each week while bar speed holds."),
        ex("Pause Squat", 3, "3", "2-second pause. About 80 percent of today's top weight."),
        ex("Leg Press", 3, "8"),
        ex("Seated Leg Curl", 3, "10"),
        ex("Ab Wheel Rollout", 3, "10"),
      ]},
      { name: "Bench day", duration: 70, exercises: [
        ex("Barbell Bench Press", 5, "5", "Start near 75 percent of max. Add 5 lbs each week while bar speed holds."),
        ex("Close-Grip Bench Press", 3, "6"),
        ex("Seated DB Shoulder Press", 3, "8"),
        ex("Chest-Supported Row", 4, "8"),
        ex("Triceps Rope Pushdown", 3, "10"),
      ]},
      { name: "Deadlift day", duration: 70, exercises: [
        ex("Deadlift", 5, "3", "Work between 75 and 85 percent. Dead stop every rep."),
        ex("Romanian Deadlift", 3, "6"),
        ex("Barbell Row", 4, "6"),
        ex("Lat Pulldown", 3, "8"),
        ex("Hanging Leg Raise", 3, "10"),
      ]},
      { name: "Press day", duration: 70, exercises: [
        ex("Standing Overhead Press", 5, "5", "Strict. Brace before every rep."),
        ex("Incline Bench Press", 3, "6"),
        ex("DB Lateral Raise", 3, "12"),
        ex("Face Pull", 3, "15"),
        ex("EZ-Bar Curl", 3, "10"),
      ]},
    ],
  },
  {
    name: "Lower Body + Glute Focus (4-Day)",
    program_type: "hypertrophy",
    sessions_per_week: 4,
    time_per_session: 60,
    equipment: "Full gym",
    description: "Lower body twice a week with a glute emphasis, plus two upper days to keep everything balanced. Built around hip thrusts, squats, and hinges.",
    nutrition_approach: "Slight surplus if building, high protein either way. Glutes grow on progressive load plus food, not on burnout finishers.",
    non_negotiables: ["Full lockout on every hip thrust rep.", "Log every working set.", "Hit protein every day."],
    tags: ["starter", "glutes", "4-day"],
    days: [
      { name: "Lower A (glute strength)", duration: 60, exercises: [
        ex("Hip Thrust", 4, "6-8", "Heavy. 1-second squeeze at lockout."),
        ex("Back Squat", 3, "6-8"),
        ex("Romanian Deadlift", 3, "8-10"),
        ex("Cable Kickback", 3, "12-15", "Per leg."),
        ex("Standing Calf Raise", 3, "10-12"),
      ]},
      { name: "Upper A (push + pull)", duration: 60, exercises: [
        ex("Flat DB Press", 3, "8-10"),
        ex("Lat Pulldown", 3, "8-10"),
        ex("Seated DB Shoulder Press", 3, "10-12"),
        ex("Face Pull", 3, "15"),
        ex("EZ-Bar Curl", 2, "12"),
        ex("Triceps Rope Pushdown", 2, "12"),
      ]},
      { name: "Lower B (volume)", duration: 60, exercises: [
        ex("Bulgarian Split Squat", 3, "10-12", "Per leg. Long stride biases glutes."),
        ex("Hip Thrust", 3, "10-12", "Lighter than Lower A, perfect reps."),
        ex("Leg Extension", 3, "12-15"),
        ex("Lying Leg Curl", 3, "12-15"),
        ex("Hip Abduction Machine", 3, "15-20"),
        ex("Seated Calf Raise", 3, "12-15"),
      ]},
      { name: "Full Pull (hinge day)", duration: 60, exercises: [
        ex("Deadlift", 3, "5", "RPE 7-8."),
        ex("Incline DB Press", 3, "10-12"),
        ex("Chest-Supported Row", 3, "10-12"),
        ex("DB Lateral Raise", 3, "12-15"),
        ex("Cable Crunch", 3, "12-15"),
      ]},
    ],
  },
  {
    name: "Dumbbell Only (Home, 4-Day)",
    program_type: "home",
    sessions_per_week: 4,
    time_per_session: 45,
    equipment: "Dumbbells (adjustable ideal), bench optional",
    description: "A real program for a pair of dumbbells and 45 minutes. No machines, no excuses. Floor press variations work if there is no bench.",
    nutrition_approach: "Same rules as the gym crowd: protein first, mostly whole foods, plan the weekend before it happens.",
    non_negotiables: ["Set a fixed training time, home workouts die without one.", "Log every working set.", "Walk every day."],
    tags: ["starter", "home", "4-day"],
    days: [
      { name: "Upper A", duration: 45, exercises: [
        ex("Flat DB Press", 4, "8-10", "Floor press if no bench."),
        ex("Single-Arm DB Row", 4, "10-12", "Per arm."),
        ex("Seated DB Shoulder Press", 3, "10-12"),
        ex("DB Lateral Raise", 3, "12-15"),
        ex("DB Curl", 2, "10-12"),
        ex("Overhead DB Extension", 2, "10-12"),
      ]},
      { name: "Lower A", duration: 45, exercises: [
        ex("Goblet Squat", 4, "10-12"),
        ex("DB Romanian Deadlift", 4, "8-10"),
        ex("Reverse Lunge", 3, "10-12", "Per leg."),
        ex("Single-Leg Calf Raise", 3, "12-15", "Per leg."),
        ex("Weighted Sit-Up", 3, "12-15"),
      ]},
      { name: "Upper B", duration: 45, exercises: [
        ex("Incline DB Press", 4, "10-12", "Floor press at a slight angle if no bench."),
        ex("Renegade Row", 3, "8-10", "Per side. Hips stay square."),
        ex("Arnold Press", 3, "10-12"),
        ex("DB Pullover", 3, "12-15"),
        ex("Hammer Curl", 2, "12-15"),
        ex("Lying DB Triceps Extension", 2, "12-15"),
      ]},
      { name: "Lower B", duration: 45, exercises: [
        ex("Bulgarian Split Squat", 4, "8-10", "Per leg. Use a chair or couch."),
        ex("DB Hip Thrust", 4, "10-12", "Shoulders on the couch, squeeze at the top."),
        ex("Step-Up", 3, "10-12", "Per leg."),
        ex("DB Swing", 3, "15"),
        ex("Side Plank", 3, "30 sec", "Per side."),
      ]},
    ],
  },
];

function sqlLiteral(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

async function main() {
  for (const coach of COACHES) {
    for (const p of PROGRAMS) {
      const weeks = buildWeeks(p.days);
      const row = {
        coach_id: coach.id,
        name: p.name,
        description: p.description,
        program_type: p.program_type,
        sessions_per_week: p.sessions_per_week,
        time_per_session: p.time_per_session,
        equipment: p.equipment,
        nutrition_approach: p.nutrition_approach,
        non_negotiables: p.non_negotiables,
        tags: p.tags,
        est_weeks: 4,
        weeks,
      };
      const nonNeg = `array[${row.non_negotiables.map(sqlLiteral).join(",")}]::text[]`;
      const tags = `array[${row.tags.map(sqlLiteral).join(",")}]::text[]`;
      const weeksJson = JSON.stringify(weeks).replace(/'/g, "''");
      const q = `
insert into programs (coach_id, name, description, program_type, sessions_per_week, time_per_session, equipment, nutrition_approach, non_negotiables, tags, est_weeks, weeks, is_template, client_id, parent_program_id, status)
select ${sqlLiteral(row.coach_id)}::uuid, ${sqlLiteral(row.name)}, ${sqlLiteral(row.description)}, ${sqlLiteral(row.program_type)}, ${row.sessions_per_week}, ${row.time_per_session}, ${sqlLiteral(row.equipment)}, ${sqlLiteral(row.nutrition_approach)}, ${nonNeg}, ${tags}, 4, '${weeksJson}'::jsonb, true, null, null, 'active'
where not exists (
  select 1 from programs where coach_id = ${sqlLiteral(row.coach_id)}::uuid and name = ${sqlLiteral(row.name)} and is_template = true
);`;
      const out = await runSql(q);
      console.log(`${coach.handle} :: ${p.name} ->`, JSON.stringify(out).slice(0, 80));
    }
  }
  const count = await runSql("select c.handle, count(*) from programs p join coaches c on c.id = p.coach_id where p.is_template = true group by c.handle;");
  console.log("template counts:", JSON.stringify(count));
}

main().catch((e) => { console.error(e); process.exit(1); });
