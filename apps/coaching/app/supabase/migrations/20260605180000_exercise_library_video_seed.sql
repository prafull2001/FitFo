-- Seed exercise_library with global (coach_id null, is_global true) entries
-- for the ~60 most common lifts Claude prescribes in program-generate.
-- video_url is a YouTube search URL keyed to "exercise name proper form" so
-- it always lands on a valid page. Future iterations can replace these with
-- curated single-video URLs per exercise (Squat University, AthleanX, etc).
--
-- The me-client lookup is case-insensitive on name, so capitalization in
-- this seed has to match what the program-generate prompt produces. We
-- store names in Title Case which is what Claude emits.

insert into exercise_library (name, video_url, is_global, coach_id) values
-- Lower body, compound
('Back Squat',          'https://www.youtube.com/results?search_query=back+squat+proper+form', true, null),
('Front Squat',         'https://www.youtube.com/results?search_query=front+squat+proper+form', true, null),
('Goblet Squat',        'https://www.youtube.com/results?search_query=goblet+squat+proper+form', true, null),
('Bulgarian Split Squat','https://www.youtube.com/results?search_query=bulgarian+split+squat+proper+form', true, null),
('Walking Lunge',       'https://www.youtube.com/results?search_query=walking+lunge+proper+form', true, null),
('Reverse Lunge',       'https://www.youtube.com/results?search_query=reverse+lunge+proper+form', true, null),
('Step-Up',             'https://www.youtube.com/results?search_query=step+up+exercise+proper+form', true, null),
('Conventional Deadlift','https://www.youtube.com/results?search_query=conventional+deadlift+proper+form', true, null),
('Sumo Deadlift',       'https://www.youtube.com/results?search_query=sumo+deadlift+proper+form', true, null),
('Romanian Deadlift',   'https://www.youtube.com/results?search_query=romanian+deadlift+proper+form', true, null),
('Trap Bar Deadlift',   'https://www.youtube.com/results?search_query=trap+bar+deadlift+proper+form', true, null),
('Single Leg RDL',      'https://www.youtube.com/results?search_query=single+leg+rdl+proper+form', true, null),
('Hip Thrust',          'https://www.youtube.com/results?search_query=hip+thrust+proper+form', true, null),
('Glute Bridge',        'https://www.youtube.com/results?search_query=glute+bridge+proper+form', true, null),
('Leg Press',           'https://www.youtube.com/results?search_query=leg+press+proper+form', true, null),
('Leg Curl',            'https://www.youtube.com/results?search_query=lying+leg+curl+proper+form', true, null),
('Leg Extension',       'https://www.youtube.com/results?search_query=leg+extension+proper+form', true, null),
('Standing Calf Raise', 'https://www.youtube.com/results?search_query=standing+calf+raise+proper+form', true, null),
('Seated Calf Raise',   'https://www.youtube.com/results?search_query=seated+calf+raise+proper+form', true, null),

-- Upper body push, compound + accessory
('Barbell Bench Press', 'https://www.youtube.com/results?search_query=barbell+bench+press+proper+form', true, null),
('Bench Press',         'https://www.youtube.com/results?search_query=bench+press+proper+form', true, null),
('Incline Bench Press', 'https://www.youtube.com/results?search_query=incline+bench+press+proper+form', true, null),
('Incline Dumbbell Press','https://www.youtube.com/results?search_query=incline+dumbbell+press+proper+form', true, null),
('Dumbbell Bench Press','https://www.youtube.com/results?search_query=dumbbell+bench+press+proper+form', true, null),
('Overhead Press',      'https://www.youtube.com/results?search_query=overhead+press+proper+form', true, null),
('Seated Dumbbell Press','https://www.youtube.com/results?search_query=seated+dumbbell+press+proper+form', true, null),
('Landmine Press',      'https://www.youtube.com/results?search_query=landmine+press+proper+form', true, null),
('Push-Up',             'https://www.youtube.com/results?search_query=push+up+proper+form', true, null),
('Dip',                 'https://www.youtube.com/results?search_query=dip+proper+form', true, null),
('Lateral Raises',      'https://www.youtube.com/results?search_query=lateral+raise+proper+form', true, null),
('Front Raises',        'https://www.youtube.com/results?search_query=front+raise+proper+form', true, null),
('Cable Lateral Raise', 'https://www.youtube.com/results?search_query=cable+lateral+raise+proper+form', true, null),
('Tricep Pushdown',     'https://www.youtube.com/results?search_query=tricep+pushdown+proper+form', true, null),
('Skull Crusher',       'https://www.youtube.com/results?search_query=skull+crusher+proper+form', true, null),
('Overhead Tricep Extension','https://www.youtube.com/results?search_query=overhead+tricep+extension+proper+form', true, null),

-- Upper body pull
('Pull-Up',             'https://www.youtube.com/results?search_query=pull+up+proper+form', true, null),
('Pull-Ups',            'https://www.youtube.com/results?search_query=pull+ups+proper+form', true, null),
('Chin-Up',             'https://www.youtube.com/results?search_query=chin+up+proper+form', true, null),
('Lat Pulldown',        'https://www.youtube.com/results?search_query=lat+pulldown+proper+form', true, null),
('Barbell Row',         'https://www.youtube.com/results?search_query=barbell+row+proper+form', true, null),
('Pendlay Row',         'https://www.youtube.com/results?search_query=pendlay+row+proper+form', true, null),
('Dumbbell Row',        'https://www.youtube.com/results?search_query=dumbbell+row+proper+form', true, null),
('Seated Cable Row',    'https://www.youtube.com/results?search_query=seated+cable+row+proper+form', true, null),
('Chest Supported Row', 'https://www.youtube.com/results?search_query=chest+supported+row+proper+form', true, null),
('T-Bar Row',           'https://www.youtube.com/results?search_query=t+bar+row+proper+form', true, null),
('Face Pulls',          'https://www.youtube.com/results?search_query=face+pull+proper+form', true, null),
('Hammer Curls',        'https://www.youtube.com/results?search_query=hammer+curl+proper+form', true, null),
('Barbell Curl',        'https://www.youtube.com/results?search_query=barbell+curl+proper+form', true, null),
('Dumbbell Curl',       'https://www.youtube.com/results?search_query=dumbbell+curl+proper+form', true, null),
('Preacher Curl',       'https://www.youtube.com/results?search_query=preacher+curl+proper+form', true, null),

-- Core
('Plank',               'https://www.youtube.com/results?search_query=plank+proper+form', true, null),
('Side Plank',          'https://www.youtube.com/results?search_query=side+plank+proper+form', true, null),
('Hanging Leg Raise',   'https://www.youtube.com/results?search_query=hanging+leg+raise+proper+form', true, null),
('Ab Wheel Rollout',    'https://www.youtube.com/results?search_query=ab+wheel+rollout+proper+form', true, null),
('Cable Crunch',        'https://www.youtube.com/results?search_query=cable+crunch+proper+form', true, null),
('Russian Twist',       'https://www.youtube.com/results?search_query=russian+twist+proper+form', true, null),

-- Cardio + conditioning (linked since program-generate now requires cardio)
('Assault Bike Intervals','https://www.youtube.com/results?search_query=assault+bike+interval+workout', true, null),
('Sled Push',           'https://www.youtube.com/results?search_query=sled+push+proper+form', true, null),
('Farmer Carry',        'https://www.youtube.com/results?search_query=farmer+carry+proper+form', true, null),
('Rower Intervals',     'https://www.youtube.com/results?search_query=rowing+machine+interval+form', true, null),
('Treadmill Incline Walk','https://www.youtube.com/results?search_query=incline+walk+treadmill+zone+2', true, null),
('Zone 2 Cycle',        'https://www.youtube.com/results?search_query=zone+2+cycling+form', true, null),
('Stairmaster',         'https://www.youtube.com/results?search_query=stairmaster+proper+technique', true, null)
on conflict do nothing;
