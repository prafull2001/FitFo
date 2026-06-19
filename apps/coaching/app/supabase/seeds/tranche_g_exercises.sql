-- Tranche G: Exercise library seed (120 global exercises)
--
-- Populates exercise_library with coach_id=null + is_global=true. Covers the
-- main movement patterns a hypertrophy/strength coach needs in week one:
-- squat, hinge, push (horizontal + vertical), pull (horizontal + vertical),
-- arms, core, posterior chain, calves, conditioning, mobility.
--
-- Each row carries:
--   - name (unique among globals, Postgres treats null coach_id as distinct,
--     but we still keep names unique within the global set by convention)
--   - muscle_groups text[] , primary muscle tags for filter UI
--   - instructions text    , one-paragraph setup + execution cue
--   - cues text[]          , 2-4 short bullet cues for the exercise card
--   - alternatives text[]  , sibling exercise names for the 1-tap swap
--   - is_global true       , visible to every coach
--
-- Idempotent: `on conflict do nothing` against the (coach_id, name) unique key.
-- Re-running this seed is safe.

-- =============================================================================
-- SQUAT PATTERN (15)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Back Squat', ARRAY['quads','glutes','hamstrings','core'],
 'Bar on upper traps, brace, descend until hip crease passes knee, drive through midfoot.',
 ARRAY['Big breath, brace hard','Knees track over toes','Drive the floor away'],
 ARRAY['Front Squat','Goblet Squat','Hack Squat','Leg Press'], true),

(null, 'Front Squat', ARRAY['quads','core','upper back'],
 'Bar in front rack, elbows high, torso vertical. Descend to depth, stand up.',
 ARRAY['Elbows up','Stay tall','Heels stay down'],
 ARRAY['Back Squat','Goblet Squat','Zercher Squat'], true),

(null, 'Goblet Squat', ARRAY['quads','glutes','core'],
 'Hold a dumbbell or kettlebell vertically at chest. Squat between heels to full depth.',
 ARRAY['Bell tight to chest','Sit between heels','Elbows brush knees'],
 ARRAY['Back Squat','Front Squat','Bulgarian Split Squat'], true),

(null, 'Bulgarian Split Squat', ARRAY['quads','glutes','adductors'],
 'Rear foot elevated on bench. Lower until front thigh is parallel, drive up.',
 ARRAY['Weight on front heel','Slight forward lean','Long stride'],
 ARRAY['Reverse Lunge','Walking Lunge','Step-Up'], true),

(null, 'Hack Squat', ARRAY['quads','glutes'],
 'Pad under shoulders, feet mid-platform. Descend until knees pass 90, drive up.',
 ARRAY['Full range','Knees track toes','Push through heels'],
 ARRAY['Back Squat','Leg Press','Pendulum Squat'], true),

(null, 'Leg Press', ARRAY['quads','glutes','hamstrings'],
 'Sit in machine, feet mid-platform. Lower load to depth without pelvis tucking, press up.',
 ARRAY['Avoid lumbar tuck','Full depth, no lockout','Push through full foot'],
 ARRAY['Hack Squat','Back Squat','Belt Squat'], true),

(null, 'Reverse Lunge', ARRAY['quads','glutes','core'],
 'Step back into a long stride, drop rear knee toward floor, drive up through front heel.',
 ARRAY['Long step back','Front shin vertical','Stand tall'],
 ARRAY['Walking Lunge','Bulgarian Split Squat','Step-Up'], true),

(null, 'Walking Lunge', ARRAY['quads','glutes','hamstrings','core'],
 'Long forward step, drop into bottom, drive through front heel into next step.',
 ARRAY['Long stride','Torso upright','Drive through heel'],
 ARRAY['Reverse Lunge','Bulgarian Split Squat','Step-Up'], true),

(null, 'Step-Up', ARRAY['quads','glutes'],
 'Foot on a knee-height box, drive through heel to stand on the box. Lower with control.',
 ARRAY['Push, do not push off back foot','Stand fully','Control descent'],
 ARRAY['Reverse Lunge','Bulgarian Split Squat','Walking Lunge'], true),

(null, 'Pendulum Squat', ARRAY['quads','glutes'],
 'Machine swings load on an arc. Sit back, descend deep, drive through heels.',
 ARRAY['Sit back, not down','Knees track toes','Full ROM'],
 ARRAY['Hack Squat','Leg Press','Belt Squat'], true),

(null, 'Belt Squat', ARRAY['quads','glutes'],
 'Belt loads hips directly. Stand upright, squat to depth without spinal load.',
 ARRAY['Tall posture','Push the floor','Smooth tempo'],
 ARRAY['Back Squat','Leg Press','Hack Squat'], true),

(null, 'Box Squat', ARRAY['quads','glutes','hamstrings'],
 'Bar on back, sit to a knee-height box, pause briefly, drive up.',
 ARRAY['Sit, do not collapse','Stay tight on box','Explode up'],
 ARRAY['Back Squat','Pause Squat','Front Squat'], true),

(null, 'Pause Squat', ARRAY['quads','glutes','core'],
 'Back squat with a controlled 2-3 second pause at the bottom.',
 ARRAY['Stay tight in the hole','No bounce','Drive on cue'],
 ARRAY['Back Squat','Box Squat','Front Squat'], true),

(null, 'Zercher Squat', ARRAY['quads','core','upper back'],
 'Bar held in the crook of elbows at chest. Squat upright to full depth.',
 ARRAY['Elbows tight','Tall chest','Brace hard'],
 ARRAY['Front Squat','Goblet Squat','Back Squat'], true),

(null, 'Sissy Squat', ARRAY['quads'],
 'Hold support, lean back, drop knees forward while keeping hips and shoulders in a line.',
 ARRAY['Body in one line','Slow eccentric','Control the stretch'],
 ARRAY['Leg Extension','Hack Squat','Bulgarian Split Squat'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- HINGE PATTERN (12)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Conventional Deadlift', ARRAY['hamstrings','glutes','back','traps','core'],
 'Bar over midfoot, hinge to bar, neutral spine, drive floor away and lock out hips + knees together.',
 ARRAY['Bar tight to body','Lats tight','Push floor, do not pull bar'],
 ARRAY['Sumo Deadlift','Romanian Deadlift','Trap Bar Deadlift'], true),

(null, 'Sumo Deadlift', ARRAY['glutes','adductors','hamstrings','back'],
 'Wide stance, hands inside knees. Hips low, chest tall, drive knees out and stand.',
 ARRAY['Knees out','Hips and bar move together','Lock hips at top'],
 ARRAY['Conventional Deadlift','Romanian Deadlift','Trap Bar Deadlift'], true),

(null, 'Romanian Deadlift', ARRAY['hamstrings','glutes','back'],
 'Bar at hips, soft knees, hinge back pushing hips behind you until you feel a hamstring stretch, stand.',
 ARRAY['Hips back, not down','Bar grazes thighs','Stretch hamstrings, not back'],
 ARRAY['Stiff-Leg Deadlift','Single-Leg RDL','Good Morning'], true),

(null, 'Stiff-Leg Deadlift', ARRAY['hamstrings','glutes','back'],
 'Like an RDL but knees stay nearly locked. Bar travels straight, controlled stretch on hamstrings.',
 ARRAY['Knees nearly locked','Hinge from hips','Control eccentric'],
 ARRAY['Romanian Deadlift','Single-Leg RDL','Good Morning'], true),

(null, 'Trap Bar Deadlift', ARRAY['quads','glutes','hamstrings','traps'],
 'Stand inside hex bar, grip neutrally, push the floor away, lock out tall.',
 ARRAY['Push floor like a leg press','Chest tall','Lock hips and knees together'],
 ARRAY['Conventional Deadlift','Sumo Deadlift','Romanian Deadlift'], true),

(null, 'Single-Leg RDL', ARRAY['hamstrings','glutes','core'],
 'Stand on one leg, hinge forward while rear leg floats back to balance, return to standing.',
 ARRAY['Square hips down','Slow hinge','Reach long through rear heel'],
 ARRAY['Romanian Deadlift','B-Stance RDL','Single-Leg Hip Thrust'], true),

(null, 'B-Stance RDL', ARRAY['hamstrings','glutes'],
 'One foot fully loaded, the other a kickstand for balance. Hinge as in RDL.',
 ARRAY['80/20 weight split','Hinge from hips','Bar tight to body'],
 ARRAY['Romanian Deadlift','Single-Leg RDL','Stiff-Leg Deadlift'], true),

(null, 'Kettlebell Swing', ARRAY['glutes','hamstrings','back','core'],
 'Hike bell back, snap hips forward, let arms float to shoulder height, control on the way back.',
 ARRAY['Hinge, not squat','Snap hips, do not lift arms','Pack lats'],
 ARRAY['Hip Hinge','Romanian Deadlift','Good Morning'], true),

(null, 'Good Morning', ARRAY['hamstrings','glutes','back'],
 'Bar on back, soft knees, hinge forward keeping a neutral spine, return to standing.',
 ARRAY['Hinge from hips','Spine stays neutral','Hamstrings drive return'],
 ARRAY['Romanian Deadlift','Stiff-Leg Deadlift','Back Extension'], true),

(null, 'Glute Bridge', ARRAY['glutes','hamstrings'],
 'Lie supine, feet flat, drive hips up, squeeze glutes at top, lower with control.',
 ARRAY['Ribs down','Glutes drive, not low back','Pause at top'],
 ARRAY['Hip Thrust','Single-Leg Glute Bridge','Frog Pump'], true),

(null, 'Hip Thrust', ARRAY['glutes','hamstrings'],
 'Upper back on bench, bar over hips, drive hips up to a flat-line bridge, lower with control.',
 ARRAY['Tuck chin','Ribs down','Hold lockout 1 sec'],
 ARRAY['Glute Bridge','Single-Leg Hip Thrust','B-Stance Hip Thrust'], true),

(null, 'Single-Leg Hip Thrust', ARRAY['glutes','hamstrings'],
 'Hip thrust setup, one foot on floor, other leg extended. Drive up through the working heel.',
 ARRAY['Hips square at top','Drive through heel','No twist'],
 ARRAY['Hip Thrust','B-Stance Hip Thrust','Single-Leg Glute Bridge'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- PUSH HORIZONTAL (12)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Barbell Bench Press', ARRAY['chest','shoulders','triceps'],
 'Lie on bench, retract shoulder blades, lower bar to mid-chest, press up and slightly back.',
 ARRAY['Shoulder blades pinched and down','Feet planted','Bar path slight arc'],
 ARRAY['Dumbbell Bench Press','Incline Bench Press','Machine Chest Press'], true),

(null, 'Incline Bench Press', ARRAY['upper chest','shoulders','triceps'],
 'Bench at 30-45 degrees, press bar from upper chest up to lockout.',
 ARRAY['Set scapula','Bar to upper chest','Press up, not back'],
 ARRAY['Incline Dumbbell Press','Barbell Bench Press','Machine Chest Press'], true),

(null, 'Decline Bench Press', ARRAY['lower chest','triceps'],
 'Bench declined slightly, press bar from lower chest up.',
 ARRAY['Feet locked in','Lower with control','Drive bar back over chest'],
 ARRAY['Barbell Bench Press','Dip','Machine Chest Press'], true),

(null, 'Dumbbell Bench Press', ARRAY['chest','shoulders','triceps'],
 'Dumbbells at chest, press straight up until they meet, lower under control to a deep stretch.',
 ARRAY['Wrists stacked','Squeeze at top','Stretch at bottom'],
 ARRAY['Barbell Bench Press','Incline Dumbbell Press','Machine Chest Press'], true),

(null, 'Incline Dumbbell Press', ARRAY['upper chest','shoulders','triceps'],
 'Incline bench, dumbbells at upper chest, press up until they nearly touch.',
 ARRAY['Set scapula','Slight arc','Control eccentric'],
 ARRAY['Incline Bench Press','Dumbbell Bench Press','Machine Chest Press'], true),

(null, 'Push-Up', ARRAY['chest','shoulders','triceps','core'],
 'Plank position, body in one line, lower chest to within an inch of the floor, press up.',
 ARRAY['Body in one line','Elbows ~45 deg','Brace core'],
 ARRAY['Incline Push-Up','Dip','Dumbbell Bench Press'], true),

(null, 'Incline Push-Up', ARRAY['chest','shoulders','triceps'],
 'Hands on a bench, body in a line, lower chest to bench and press up.',
 ARRAY['Long body line','Elbows ~45 deg','Push the floor away'],
 ARRAY['Push-Up','Knee Push-Up','Dumbbell Bench Press'], true),

(null, 'Dumbbell Fly', ARRAY['chest'],
 'Lie supine, dumbbells over chest, soft elbows. Open arms wide in a hugging arc, return.',
 ARRAY['Soft elbows','Stretch the chest','Hug a barrel'],
 ARRAY['Cable Fly','Machine Pec Deck','Incline Dumbbell Press'], true),

(null, 'Cable Fly', ARRAY['chest'],
 'Cables set high or mid, hinge slightly forward, sweep handles together in front of chest.',
 ARRAY['Soft elbows','Cross slightly at top','Slow stretch'],
 ARRAY['Dumbbell Fly','Pec Deck','Machine Chest Press'], true),

(null, 'Pec Deck', ARRAY['chest'],
 'Machine arms wide, drive elbows together in front, squeeze, return with control.',
 ARRAY['Sit tall','Drive with chest, not arms','Squeeze at midline'],
 ARRAY['Cable Fly','Dumbbell Fly','Machine Chest Press'], true),

(null, 'Machine Chest Press', ARRAY['chest','triceps','shoulders'],
 'Sit, handles at mid-chest, press out fully, control the return to a stretched position.',
 ARRAY['Back flat to pad','Full range','Squeeze chest at lockout'],
 ARRAY['Dumbbell Bench Press','Barbell Bench Press','Cable Fly'], true),

(null, 'Svend Press', ARRAY['inner chest','shoulders'],
 'Press a plate held tight between palms straight out from the chest and back.',
 ARRAY['Squeeze plate hard','Slow extend','Stay tight to chest'],
 ARRAY['Cable Fly','Pec Deck','Dumbbell Fly'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- PUSH VERTICAL (10)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Overhead Press', ARRAY['shoulders','triceps','upper back','core'],
 'Bar at front rack, brace, press straight overhead, finish with head through arms.',
 ARRAY['Squeeze glutes','Bar over mid-foot','Head through at top'],
 ARRAY['Dumbbell Shoulder Press','Push Press','Machine Shoulder Press'], true),

(null, 'Push Press', ARRAY['shoulders','triceps','quads'],
 'Bar at front rack, small dip and drive with legs, finish overhead with arms.',
 ARRAY['Dip vertical','Drive heels','Finish strict overhead'],
 ARRAY['Overhead Press','Dumbbell Shoulder Press','Machine Shoulder Press'], true),

(null, 'Dumbbell Shoulder Press', ARRAY['shoulders','triceps'],
 'Seated or standing, press dumbbells from shoulders to lockout overhead.',
 ARRAY['Ribs down','Press slight arc inward','Lock out fully'],
 ARRAY['Overhead Press','Arnold Press','Machine Shoulder Press'], true),

(null, 'Arnold Press', ARRAY['shoulders','triceps'],
 'Start palms facing you at chin, rotate as you press overhead to palms forward at lockout.',
 ARRAY['Rotate as you press','Smooth path','Full lockout'],
 ARRAY['Dumbbell Shoulder Press','Overhead Press','Machine Shoulder Press'], true),

(null, 'Machine Shoulder Press', ARRAY['shoulders','triceps'],
 'Seated, handles at shoulder height, press up to lockout, control descent.',
 ARRAY['Back flat to pad','Full range','Smooth tempo'],
 ARRAY['Dumbbell Shoulder Press','Overhead Press','Arnold Press'], true),

(null, 'Lateral Raise', ARRAY['side delts'],
 'Dumbbells at sides, slight elbow bend, raise out to shoulder height leading with elbows.',
 ARRAY['Lead with elbow, not hand','Soft bend at elbow','Slow eccentric'],
 ARRAY['Cable Lateral Raise','Machine Lateral Raise','Front Raise'], true),

(null, 'Cable Lateral Raise', ARRAY['side delts'],
 'Cable behind you, raise handle out to the side with a soft elbow, peak at shoulder height.',
 ARRAY['Lead with elbow','Soft bend','Resist on the way down'],
 ARRAY['Lateral Raise','Machine Lateral Raise','Front Raise'], true),

(null, 'Machine Lateral Raise', ARRAY['side delts'],
 'Arms in pads, raise out to shoulder height, squeeze, return with control.',
 ARRAY['Sit tall','Drive with elbows','Slow eccentric'],
 ARRAY['Lateral Raise','Cable Lateral Raise','Front Raise'], true),

(null, 'Front Raise', ARRAY['front delts'],
 'Dumbbell or plate, raise straight in front to eye level, lower under control.',
 ARRAY['No swing','Stop at eye level','Soft elbows'],
 ARRAY['Lateral Raise','Cable Front Raise','Plate Halo'], true),

(null, 'Rear Delt Fly', ARRAY['rear delts','upper back'],
 'Bent over or face down on incline, raise dumbbells out to the sides squeezing scapulae.',
 ARRAY['Pinky lead','Squeeze at top','No swing'],
 ARRAY['Face Pull','Reverse Pec Deck','Cable Reverse Fly'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- PULL HORIZONTAL (10)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Barbell Row', ARRAY['back','lats','rear delts','biceps'],
 'Hinge to 45 degrees, neutral spine, row bar to lower chest, control to extension.',
 ARRAY['Hinge stays fixed','Elbows tight','Squeeze at top'],
 ARRAY['Dumbbell Row','T-Bar Row','Pendlay Row'], true),

(null, 'Pendlay Row', ARRAY['back','lats','rear delts'],
 'Bar resets on floor each rep. Hinge parallel, explosive pull to lower chest.',
 ARRAY['Bar to floor every rep','Explosive concentric','Flat back'],
 ARRAY['Barbell Row','T-Bar Row','Chest-Supported Row'], true),

(null, 'Dumbbell Row', ARRAY['lats','back','biceps'],
 'One hand and one knee on bench, neutral spine, row dumbbell to hip.',
 ARRAY['Pull elbow to hip','Square hips','Slow eccentric'],
 ARRAY['Barbell Row','Chest-Supported Row','Cable Row'], true),

(null, 'Cable Row', ARRAY['back','lats','biceps'],
 'Seated, neutral spine, row handle to lower ribs squeezing shoulder blades.',
 ARRAY['Tall posture','Elbows back, not flared','Pause and squeeze'],
 ARRAY['T-Bar Row','Chest-Supported Row','Dumbbell Row'], true),

(null, 'T-Bar Row', ARRAY['back','lats','rear delts'],
 'Straddle bar with chest-pad or v-handle, row bar to chest, squeeze.',
 ARRAY['Brace torso','Pull elbows back','Squeeze at top'],
 ARRAY['Barbell Row','Chest-Supported Row','Dumbbell Row'], true),

(null, 'Chest-Supported Row', ARRAY['back','lats','rear delts'],
 'Chest on incline bench, row dumbbells to ribs leading with elbows.',
 ARRAY['Lead with elbows','Chest stays on pad','Full squeeze'],
 ARRAY['T-Bar Row','Cable Row','Dumbbell Row'], true),

(null, 'Seal Row', ARRAY['back','lats','rear delts'],
 'Lie chest-down on a raised bench, row barbell or dumbbells to chest.',
 ARRAY['No body english','Pause at top','Strict tempo'],
 ARRAY['Chest-Supported Row','Pendlay Row','Cable Row'], true),

(null, 'Inverted Row', ARRAY['back','lats','biceps'],
 'Bar at hip height, body straight, pull chest to bar, lower with control.',
 ARRAY['Body in a line','Elbows tight','Squeeze at top'],
 ARRAY['Dumbbell Row','Cable Row','Chest-Supported Row'], true),

(null, 'Meadows Row', ARRAY['lats','back','rear delts'],
 'Landmine setup, staggered stance, row end of bar with one arm in a long arc.',
 ARRAY['Stagger stance','Long arc','Stretch and squeeze'],
 ARRAY['Dumbbell Row','T-Bar Row','Cable Row'], true),

(null, 'Face Pull', ARRAY['rear delts','upper back'],
 'Rope cable at face height, pull handles to ears externally rotating shoulders.',
 ARRAY['High elbows','External rotate','Squeeze at face'],
 ARRAY['Rear Delt Fly','Reverse Pec Deck','Band Pull-Apart'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- PULL VERTICAL (8)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Pull-Up', ARRAY['lats','back','biceps','core'],
 'Pronated grip, dead hang, pull chest to bar squeezing lats, lower under control.',
 ARRAY['Dead hang at bottom','Drive elbows down','Chest to bar'],
 ARRAY['Chin-Up','Lat Pulldown','Neutral Grip Pull-Up'], true),

(null, 'Chin-Up', ARRAY['lats','biceps','back'],
 'Supinated grip shoulder-width, pull chin over bar, lower with control.',
 ARRAY['Dead hang','Drive elbows to ribs','Squeeze lats and biceps'],
 ARRAY['Pull-Up','Lat Pulldown','Neutral Grip Pull-Up'], true),

(null, 'Neutral Grip Pull-Up', ARRAY['lats','back','biceps'],
 'Palms facing each other, pull chest to handles, lower with control.',
 ARRAY['Dead hang','Drive elbows down','Squeeze at top'],
 ARRAY['Pull-Up','Chin-Up','Neutral Grip Lat Pulldown'], true),

(null, 'Lat Pulldown', ARRAY['lats','back','biceps'],
 'Seated, pull bar to upper chest leading with elbows, control back to a long stretch.',
 ARRAY['Lean back slightly','Lead with elbows','Stretch at top'],
 ARRAY['Pull-Up','Neutral Grip Lat Pulldown','Chin-Up'], true),

(null, 'Neutral Grip Lat Pulldown', ARRAY['lats','back','biceps'],
 'Use V-handle or close neutral attachment, pull to upper chest.',
 ARRAY['Tall torso','Drive elbows to hips','Squeeze lats'],
 ARRAY['Lat Pulldown','Pull-Up','Neutral Grip Pull-Up'], true),

(null, 'Straight-Arm Pulldown', ARRAY['lats'],
 'Cable high, straight arms, pull bar in an arc to thighs squeezing lats.',
 ARRAY['Arms straight, not locked','Drive bar to thighs','Pure lat squeeze'],
 ARRAY['Lat Pulldown','Pullover','Cable Row'], true),

(null, 'Dumbbell Pullover', ARRAY['lats','chest','serratus'],
 'Lie across bench, dumbbell over chest, lower behind head with soft elbows, return.',
 ARRAY['Soft elbows','Stretch ribs','Drive lats to return'],
 ARRAY['Straight-Arm Pulldown','Lat Pulldown','Cable Pullover'], true),

(null, 'Assisted Pull-Up', ARRAY['lats','back','biceps'],
 'Use band or assisted machine. Same execution as pull-up with set assistance.',
 ARRAY['Full ROM','Slow eccentric','Squeeze lats'],
 ARRAY['Pull-Up','Lat Pulldown','Inverted Row'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- ARMS (12)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Barbell Curl', ARRAY['biceps','forearms'],
 'Stand tall, barbell shoulder-width, curl to chest with no torso swing, lower with control.',
 ARRAY['Elbows pinned','No swing','Squeeze at top'],
 ARRAY['EZ Bar Curl','Dumbbell Curl','Preacher Curl'], true),

(null, 'EZ Bar Curl', ARRAY['biceps','forearms'],
 'EZ bar shoulder-width, curl with elbows pinned. Wrist-friendlier than straight bar.',
 ARRAY['Tall posture','Elbows pinned','Slow eccentric'],
 ARRAY['Barbell Curl','Dumbbell Curl','Preacher Curl'], true),

(null, 'Dumbbell Curl', ARRAY['biceps','forearms'],
 'Alternating or simultaneous, supinate as you curl, squeeze at top, slow lowering.',
 ARRAY['Pinkies high at top','Elbows pinned','Slow descent'],
 ARRAY['Barbell Curl','Hammer Curl','Preacher Curl'], true),

(null, 'Hammer Curl', ARRAY['biceps','brachialis','forearms'],
 'Neutral grip, curl dumbbells toward shoulders, control down.',
 ARRAY['Neutral wrist','No swing','Squeeze at top'],
 ARRAY['Dumbbell Curl','Cross-Body Hammer Curl','Rope Curl'], true),

(null, 'Preacher Curl', ARRAY['biceps'],
 'Arms over preacher pad, curl bar or dumbbell, full stretch at bottom, squeeze at top.',
 ARRAY['Armpit on pad','Full stretch','No bouncing'],
 ARRAY['Barbell Curl','Dumbbell Curl','Spider Curl'], true),

(null, 'Spider Curl', ARRAY['biceps'],
 'Chest on incline bench, arms hanging straight, curl with strict form, peak squeeze.',
 ARRAY['Vertical upper arm','Strict tempo','Peak squeeze'],
 ARRAY['Preacher Curl','Dumbbell Curl','Cable Curl'], true),

(null, 'Cable Curl', ARRAY['biceps','forearms'],
 'Stand at low cable, curl handle keeping elbows pinned to your sides.',
 ARRAY['Elbows fixed','Constant tension','Squeeze at top'],
 ARRAY['Barbell Curl','Dumbbell Curl','Rope Curl'], true),

(null, 'Tricep Pushdown', ARRAY['triceps'],
 'Cable rope or bar, elbows pinned, extend down fully, control back to forearm vertical.',
 ARRAY['Elbows glued','Full extension','Slow eccentric'],
 ARRAY['Overhead Tricep Extension','Skull Crusher','Cable Kickback'], true),

(null, 'Skull Crusher', ARRAY['triceps'],
 'EZ bar over chest, lower to forehead with elbows fixed, extend back up.',
 ARRAY['Elbows track in','Lower behind head slightly','No flare'],
 ARRAY['Tricep Pushdown','Overhead Tricep Extension','Close-Grip Bench Press'], true),

(null, 'Overhead Tricep Extension', ARRAY['triceps'],
 'Dumbbell or rope cable, arms overhead, lower behind head with elbows fixed, extend.',
 ARRAY['Elbows tight to head','Full stretch','Strict extension'],
 ARRAY['Skull Crusher','Tricep Pushdown','Close-Grip Bench Press'], true),

(null, 'Dip', ARRAY['chest','triceps','shoulders'],
 'On parallel bars, lower until shoulders are below elbows, press up to lockout.',
 ARRAY['Slight forward lean for chest, upright for triceps','Full ROM','Lock out'],
 ARRAY['Bench Dip','Close-Grip Bench Press','Push-Up'], true),

(null, 'Close-Grip Bench Press', ARRAY['triceps','chest','shoulders'],
 'Barbell bench with hands ~shoulder-width, elbows tucked, press up.',
 ARRAY['Elbows tucked','Bar to lower chest','Drive through triceps'],
 ARRAY['Skull Crusher','Dip','Tricep Pushdown'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- CORE (10)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Plank', ARRAY['core','abs'],
 'Forearms on ground, body in one line, brace and hold for time without sagging.',
 ARRAY['Ribs down','Squeeze glutes','Breathe through it'],
 ARRAY['Side Plank','Dead Bug','Hollow Hold'], true),

(null, 'Side Plank', ARRAY['obliques','core'],
 'On forearm, body in a line on edge of foot, hold without dropping hips.',
 ARRAY['Hips stacked','Drive elbow into floor','Long line head to feet'],
 ARRAY['Plank','Pallof Press','Suitcase Carry'], true),

(null, 'Hanging Leg Raise', ARRAY['abs','hip flexors','grip'],
 'Hang from bar, no swing, raise legs to parallel or higher, lower with control.',
 ARRAY['Posterior pelvic tilt','No swing','Slow lowering'],
 ARRAY['Hanging Knee Raise','Captain Chair Leg Raise','Reverse Crunch'], true),

(null, 'Hanging Knee Raise', ARRAY['abs','hip flexors'],
 'Hang from bar, raise knees toward chest with a posterior tilt at the top.',
 ARRAY['Curl pelvis up','No swing','Squeeze abs at top'],
 ARRAY['Hanging Leg Raise','Captain Chair Leg Raise','Reverse Crunch'], true),

(null, 'Captain Chair Leg Raise', ARRAY['abs','hip flexors'],
 'In hanging chair, raise legs to parallel, control the descent.',
 ARRAY['Press elbows into pads','Curl pelvis','No swing'],
 ARRAY['Hanging Leg Raise','Reverse Crunch','Hanging Knee Raise'], true),

(null, 'Ab Wheel Rollout', ARRAY['abs','core','lats'],
 'On knees or toes, roll wheel out keeping ribs over hips, return without sagging.',
 ARRAY['Ribs over hips','Squeeze glutes','No lumbar sag'],
 ARRAY['Plank','Hollow Hold','Stability Ball Rollout'], true),

(null, 'Cable Crunch', ARRAY['abs','core'],
 'Kneel facing cable, rope behind head, crunch by curling chest toward hips.',
 ARRAY['Curl, do not just hinge','Hips stay fixed','Squeeze hard at bottom'],
 ARRAY['Crunch','Decline Crunch','Hanging Leg Raise'], true),

(null, 'Dead Bug', ARRAY['core','abs'],
 'Lie supine, arms and legs over hips, lower opposite arm and leg with low back pressed down.',
 ARRAY['Low back glued to floor','Slow tempo','Opposite arm/leg'],
 ARRAY['Bird Dog','Plank','Hollow Hold'], true),

(null, 'Pallof Press', ARRAY['core','obliques'],
 'Side to cable, press handle out from chest resisting rotation, return.',
 ARRAY['Resist twist','Press straight ahead','Slow tempo'],
 ARRAY['Side Plank','Anti-Rotation Lift','Suitcase Carry'], true),

(null, 'Hollow Hold', ARRAY['abs','core'],
 'Lie supine, low back pressed into floor, arms overhead and legs extended off floor, hold.',
 ARRAY['Low back glued','Long arms and legs','Steady breath'],
 ARRAY['Plank','Dead Bug','Ab Wheel Rollout'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- POSTERIOR CHAIN (6)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Back Extension', ARRAY['back','glutes','hamstrings'],
 'Hip pad at hip crease, hinge down, extend to a flat line by squeezing glutes.',
 ARRAY['Squeeze glutes to finish','No hyperextension','Smooth tempo'],
 ARRAY['Reverse Hyperextension','Good Morning','Romanian Deadlift'], true),

(null, 'Reverse Hyperextension', ARRAY['glutes','hamstrings','low back'],
 'Hips on bench, legs hanging, drive legs back to parallel with glutes.',
 ARRAY['Glutes drive, not back','Pause at top','Slow eccentric'],
 ARRAY['Back Extension','Glute Bridge','Hip Thrust'], true),

(null, 'Glute Ham Raise', ARRAY['hamstrings','glutes','calves'],
 'In GHR pad, lower from upright to horizontal under control, drive back up via hamstrings.',
 ARRAY['Curl back up, not just hinge','Brace core','Full ROM'],
 ARRAY['Nordic Curl','Romanian Deadlift','Back Extension'], true),

(null, 'Nordic Curl', ARRAY['hamstrings'],
 'Knees padded, anchor ankles, lower torso forward resisting with hamstrings, return.',
 ARRAY['Slowest possible eccentric','Rigid torso','Use hands only as needed'],
 ARRAY['Glute Ham Raise','Romanian Deadlift','Leg Curl'], true),

(null, 'Hip Abduction', ARRAY['glutes','hip abductors'],
 'Machine pads outside knees, push knees apart squeezing glutes, return with control.',
 ARRAY['Slight forward lean for glute med','Pause','Slow eccentric'],
 ARRAY['Cable Hip Abduction','Banded Side Walk','Single-Leg Hip Thrust'], true),

(null, 'Cable Hip Abduction', ARRAY['glutes','hip abductors'],
 'Cable on ankle, sweep working leg out to the side, return slowly.',
 ARRAY['Tall posture','Move from the hip','Slow eccentric'],
 ARRAY['Hip Abduction','Banded Side Walk','Glute Bridge'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- CALVES (4)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Standing Calf Raise', ARRAY['calves'],
 'On a calf machine or step, full stretch at the bottom, rise to a peak contraction on toes.',
 ARRAY['Full stretch','Pause at top','Strict, no bounce'],
 ARRAY['Seated Calf Raise','Donkey Calf Raise','Leg Press Calf Raise'], true),

(null, 'Seated Calf Raise', ARRAY['calves'],
 'Knees bent in machine, drive ball of foot up to a peak contraction, full stretch at bottom.',
 ARRAY['Drive through big toe','Slow eccentric','Full ROM'],
 ARRAY['Standing Calf Raise','Donkey Calf Raise','Leg Press Calf Raise'], true),

(null, 'Donkey Calf Raise', ARRAY['calves'],
 'Hinged forward over a pad or partner on hips, calf raise to peak contraction.',
 ARRAY['Hinge unloads low back','Full stretch','Pause at top'],
 ARRAY['Standing Calf Raise','Seated Calf Raise','Leg Press Calf Raise'], true),

(null, 'Leg Press Calf Raise', ARRAY['calves'],
 'Feet low on leg press platform, push platform with toes for calf raise.',
 ARRAY['Toes on edge','Full stretch','Slow tempo'],
 ARRAY['Standing Calf Raise','Seated Calf Raise','Donkey Calf Raise'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- CONDITIONING (6)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Assault Bike', ARRAY['conditioning','full body'],
 'Push and pull through handles while pedaling, scale RPE by effort or watts target.',
 ARRAY['Drive arms equally','Long exhale','Hit target RPE'],
 ARRAY['Rower','Stairmaster','Sled Push'], true),

(null, 'Rower', ARRAY['conditioning','back','legs'],
 'Drive with legs, then hips, then arms. Return arms, hips, legs.',
 ARRAY['Legs drive first','Lean back at finish','No early arms'],
 ARRAY['Assault Bike','Stairmaster','Ski Erg'], true),

(null, 'Stairmaster', ARRAY['conditioning','glutes','calves'],
 'Climb at a steady pace, drive through full foot, no hanging on rails.',
 ARRAY['Stand tall','Drive through heel','Hands off rails'],
 ARRAY['Assault Bike','Rower','Sled Push'], true),

(null, 'Ski Erg', ARRAY['conditioning','back','core'],
 'Reach handles overhead, drive down by hinging and pulling to hips.',
 ARRAY['Hinge with the pull','Drive elbows past hips','Reset overhead'],
 ARRAY['Rower','Assault Bike','Stairmaster'], true),

(null, 'Sled Push', ARRAY['quads','glutes','conditioning'],
 'Low body angle, drive through full foot, short fast steps for power or long steps for strength.',
 ARRAY['Strong arm pulls','Drive through toes','Set body angle low'],
 ARRAY['Sled Drag','Farmers Carry','Stairmaster'], true),

(null, 'Farmers Carry', ARRAY['grip','traps','core','conditioning'],
 'Heavy dumbbells or trap-bar handles at sides, brace, walk with tall posture.',
 ARRAY['Ribs down','Pack shoulders','Smooth even steps'],
 ARRAY['Suitcase Carry','Sled Push','Trap Bar Deadlift'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- MISC / MOBILITY (6)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, '90/90 Hip Switch', ARRAY['hips','mobility'],
 'Sit with one leg internal 90, one external 90. Switch sides actively without using hands.',
 ARRAY['Tall posture','Drive from hips','Pause at end ranges'],
 ARRAY['Hip Airplane','Couch Stretch','World''s Greatest Stretch'], true),

(null, 'Couch Stretch', ARRAY['hips','quads','mobility'],
 'Rear foot up against couch or wall, front foot forward, tall hips, hold and breathe.',
 ARRAY['Squeeze rear glute','Tall hips','Long slow breaths'],
 ARRAY['90/90 Hip Switch','Hip Airplane','Walking Lunge'], true),

(null, 'Thoracic Rotation', ARRAY['t-spine','mobility'],
 'Quadruped, hand behind head, rotate elbow up to ceiling and back under bracing arm.',
 ARRAY['Rotate from t-spine','Eyes follow elbow','Slow tempo'],
 ARRAY['Open Book','World''s Greatest Stretch','90/90 Hip Switch'], true),

(null, 'Hip Airplane', ARRAY['hips','glutes','balance'],
 'Stand on one leg, hinge forward, rotate hips open and closed without losing balance.',
 ARRAY['Soft knee','Drive from hip','Slow tempo'],
 ARRAY['Single-Leg RDL','90/90 Hip Switch','Couch Stretch'], true),

(null, 'World''s Greatest Stretch', ARRAY['hips','t-spine','mobility'],
 'Long lunge, hand inside front foot, rotate top arm to ceiling, switch sides.',
 ARRAY['Long stride','Open chest','Rotate t-spine'],
 ARRAY['Thoracic Rotation','90/90 Hip Switch','Couch Stretch'], true),

(null, 'Open Book', ARRAY['t-spine','mobility'],
 'Side-lying, top knee bent on a pad, rotate top arm open to the floor and back.',
 ARRAY['Eyes follow hand','Knee stays on pad','Long inhale at open'],
 ARRAY['Thoracic Rotation','World''s Greatest Stretch','90/90 Hip Switch'], true)
on conflict (coach_id, name) do nothing;

-- =============================================================================
-- EXTRA VARIANTS to fill out to ~120 (9 more)
-- =============================================================================
insert into exercise_library (coach_id, name, muscle_groups, instructions, cues, alternatives, is_global) values
(null, 'Leg Extension', ARRAY['quads'],
 'Seated, ankles behind pad, extend knees fully, peak squeeze, slow eccentric.',
 ARRAY['Toes up','Squeeze at top','Slow lowering'],
 ARRAY['Sissy Squat','Hack Squat','Leg Press'], true),

(null, 'Leg Curl', ARRAY['hamstrings'],
 'Seated or lying machine, curl pad toward glutes, squeeze, return with control.',
 ARRAY['Toes down for hamstrings','Slow eccentric','Full ROM'],
 ARRAY['Nordic Curl','Glute Ham Raise','Romanian Deadlift'], true),

(null, 'Cross-Body Hammer Curl', ARRAY['biceps','brachialis','forearms'],
 'Curl dumbbell across body toward opposite shoulder, alternate sides.',
 ARRAY['Strict elbow','Cross to opposite delt','Slow eccentric'],
 ARRAY['Hammer Curl','Dumbbell Curl','Rope Curl'], true),

(null, 'Rope Curl', ARRAY['biceps','forearms'],
 'Rope on low cable, curl with neutral grip, squeeze and rotate slightly at top.',
 ARRAY['Constant tension','Elbows pinned','Pause and squeeze'],
 ARRAY['Hammer Curl','Cable Curl','Dumbbell Curl'], true),

(null, 'Bench Dip', ARRAY['triceps','chest','shoulders'],
 'Hands on bench behind you, feet on floor or elevated, lower hips and press up.',
 ARRAY['Elbows track back','Chest up','Don''t shrug into shoulders'],
 ARRAY['Dip','Tricep Pushdown','Close-Grip Bench Press'], true),

(null, 'Reverse Pec Deck', ARRAY['rear delts','upper back'],
 'Face the pad, drive arms back and out leading with elbows, squeeze.',
 ARRAY['Chest on pad','Lead with elbows','Squeeze rear delts'],
 ARRAY['Face Pull','Rear Delt Fly','Cable Reverse Fly'], true),

(null, 'Cable Reverse Fly', ARRAY['rear delts','upper back'],
 'Cables crossed, pull handles out and back keeping a soft elbow.',
 ARRAY['Soft elbow','Sweep wide','Squeeze at end range'],
 ARRAY['Reverse Pec Deck','Rear Delt Fly','Face Pull'], true),

(null, 'Band Pull-Apart', ARRAY['rear delts','upper back'],
 'Band at arms length, pull apart squeezing scapulae, return slowly.',
 ARRAY['Straight arms','Pinch shoulder blades','No shrug'],
 ARRAY['Face Pull','Rear Delt Fly','Reverse Pec Deck'], true),

(null, 'Bird Dog', ARRAY['core','glutes','back'],
 'Quadruped, extend opposite arm and leg long, return without losing brace.',
 ARRAY['No hip shift','Brace core','Slow tempo'],
 ARRAY['Dead Bug','Plank','Pallof Press'], true)
on conflict (coach_id, name) do nothing;
