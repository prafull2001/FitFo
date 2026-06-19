// Edge function: me-client
//
// One-shot dashboard hydrator. Called every time the client opens the app.
// Returns everything needed to render the Today / Workouts / Nutrition / Body
// / Community / Sessions / Messages / Progress surfaces. Single round-trip.
//
// Auth: client signed token (X-Client-Token header or ?client_token=)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";
import { requireClient } from "../_shared/auth.js";

Deno.serve(async (req) => {
  // R24b (Priya P0): top-level try/catch. Client app hits me-client on
  // every mount; HTML gateway error would crash res.json() and trap the
  // client on "Loading…" until they hard-refresh.
  try {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;
  const clientId = auth.clientId;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // --- Identity ----------------------------------------------------------
  // Fix A: pull program_generation_{scheduled_at,state} so the SPA can
  // render the "your coach is finalizing your program, check back in ~3h"
  // copy instead of an empty workouts surface while the tick is pending.
  const { data: client } = await supabase
    .from("clients")
    .select("id, name, preferred_name, email, timezone, status, is_founder, coach_id, assigned_coach_id, tier, tier_started_at, intake_completed_at, goal_statement, goal_trigger, opt_in_push_at, opt_in_sms_at, password_set_at, program_generation_scheduled_at, program_generation_state, training_maxes, self_program, training_days")
    .eq("id", clientId)
    .single();
  if (!client) return json({ error: "client_not_found" }, 404);

  // --- Coaches the client can talk to ------------------------------------
  // Solo Jacob: all active coaches are platform coaches.
  let coachIds: string[] = [];
  {
    const { data: allCoaches } = await supabase
      .from("coaches")
      .select("id")
      .eq("active", true);
    coachIds = (allCoaches ?? []).map((c: any) => c.id);
  }
  const { data: coachesList } = await supabase
    .from("coaches")
    .select("id, name, handle, bio, photo_url, timezone")
    .in("id", coachIds.length ? coachIds : ["00000000-0000-0000-0000-000000000000"])
    .eq("active", true);

  // --- Channels visible to this client's tier ----------------------------
  // 6 tiers. Higher rank = more access. Channels with min_tier <= my tier
  // are visible; posting permission is per-feature below.
  const tierRank: Record<string, number> = {
    free: 1,
    app: 2,
    app_calls: 2,
    solo: 3,
    solo_calls: 3,
    group: 4,
  };
  const myRank = tierRank[client.tier] || 1;

  function tierHasFeature(tier: string, feature: string): boolean {
    const F: Record<string, Set<string>> = {
      free: new Set(["community_read"]),
      app: new Set(["community_read"]),
      app_calls: new Set(["community_read", "call_listen"]),
      solo: new Set(["community_read", "group_chat_read"]),
      solo_calls: new Set(["community_read", "group_chat_read", "call_listen"]),
      group: new Set([
        "community_read", "group_chat_read", "group_chat_write",
        "call_listen", "call_speak", "form_check_submit",
        "coach_dm", "win_of_week",
      ]),
    };
    return F[tier]?.has(feature) ?? false;
  }

  const { data: allChannels } = await supabase
    .from("community_channels")
    .select("id, slug, name, description, min_tier, can_post_min_tier, is_default, sort_order")
    .eq("archived", false)
    .order("sort_order", { ascending: true });
  const channels = (allChannels ?? []).map((ch: any) => {
    const minR = tierRank[ch.min_tier] || 1;
    // Read gate. Group-restricted channels open to any tier with group_chat_read
    // (solo + solo_calls have it even though their numeric rank is below group),
    // so they are not locked out of channels their tier entitles them to view.
    // Other channels use the numeric rank ladder.
    const canViewR = ch.min_tier === "group"
      ? tierHasFeature(client.tier, "group_chat_read")
      : myRank >= minR;
    // POST: coach_only channels never client-postable. Otherwise we use the
    // feature check: if the channel's min_tier is 'group', writing requires
    // group_chat_write. Otherwise any tier that can view can also post.
    let canPost: boolean;
    if (ch.can_post_min_tier === "coach_only") {
      canPost = false;
    } else if (ch.can_post_min_tier === "group") {
      canPost = tierHasFeature(client.tier, "group_chat_write");
    } else {
      const postR = tierRank[ch.can_post_min_tier] || 1;
      canPost = canViewR && myRank >= postR;
    }
    return {
      ...ch,
      can_view: canViewR,
      can_post: canPost,
      locked: !canViewR,
    };
  });
  const readableChannelIds = channels.filter((c: any) => c.can_view).map((c: any) => c.id);

  // --- Active cycle ------------------------------------------------------
  // Date basis is the CLIENT's timezone, not the edge runtime's UTC. Using UTC
  // rolled the date forward in the evening for negative-offset users, shifting
  // "today" (and the weekday-anchored workout, check-in, water, steps lookups
  // that share this constant) onto the wrong day.
  const tz = (client.timezone && String(client.timezone)) || "America/New_York";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date()); // YYYY-MM-DD in client tz
  const { data: cycle } = await supabase
    .from("client_cycles")
    .select("id, cycle_number, start_date, end_date, programmed_workouts, earned_free_month, evaluated_at, program_id")
    .eq("client_id", clientId)
    .lte("start_date", today)
    .gte("end_date", today)
    .order("cycle_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  // P1-39: cap is tightened to the program's actual length once it loads (below)
  // so the final day(s) of a cycle never render a phantom "Rest day". 30 is just
  // a pre-program safety ceiling.
  let cycleDay = cycle
    ? Math.min(30, Math.floor((Date.now() - new Date(cycle.start_date).getTime()) / 86400000) + 1)
    : null;

  // --- Adherence + free-month status -------------------------------------
  let adherence: any = null;
  if (cycle) {
    const { data } = await supabase
      .from("client_adherence")
      .select("days_checked_in, workout_adherence_pct, review_submitted, programmed_workouts")
      .eq("cycle_id", cycle.id)
      .maybeSingle();
    adherence = data;
  }

  // --- Today's workout ---------------------------------------------------
  let program: any = null;
  let todayWorkout: any = null;
  if (cycle?.program_id) {
    const { data: prog } = await supabase
      .from("programs")
      .select("id, name, sessions_per_week, time_per_session, nutrition_approach, non_negotiables, weeks")
      .eq("id", cycle.program_id)
      .maybeSingle();
    program = prog;
    // P1-17: two day-numbering conventions coexist: AI programs use absolute
    // cycle days (week 2 starts at day 8) while the coach editor caps day at 1-7
    // per week. Normalize EVERY returned workout to carry an absolute `_abs_day`
    // so the SPA's Cardio tab / This-week card / week strip (which compare day
    // to the absolute cycleDay) render the right "today" + past markers in weeks
    // 2 to 4 of a coach-built program, not a fully greyed-out week.
    if (prog?.weeks && Array.isArray(prog.weeks)) {
      program = {
        ...prog,
        weeks: (prog.weeks as any[]).map((w: any, wi: number) => ({
          ...w,
          workouts: (w.workouts || []).map((wo: any) => ({
            ...wo,
            _abs_day: (typeof wo.day === "number" && wo.day >= 1 && wo.day <= 7) ? wi * 7 + wo.day : wo.day,
          })),
        })),
      };
      // P1-39: clamp cycleDay to the program's real length so the last day(s)
      // of the cycle map to a real workout instead of a phantom Rest day.
      const programDays = (prog.weeks as any[]).length * 7;
      if (programDays > 0 && cycleDay) cycleDay = Math.min(cycleDay, programDays);
    }
    if (program?.weeks && cycleDay) {
      const allWorkouts = (program.weeks as any[]).flatMap((w: any) => (w.workouts || []));
      todayWorkout = allWorkouts.find((w: any) => w._abs_day === cycleDay || w.day === cycleDay) ?? null;
    }
  }

  // --- Weekday-anchored scheduling --------------------------------------
  // When the client has chosen specific training weekdays at intake, lay the
  // program's sessions onto THOSE weekdays instead of consecutive cycle days.
  // The i-th training day of a week gets the i-th workout of that program week.
  // Non-training weekdays are rest. Falls back to the cycle-day model above
  // when no training_days are set (older clients), so nothing breaks.
  const WEEK_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const trainingDays: string[] = WEEK_ORDER.filter((d) => Array.isArray(client.training_days) && client.training_days.includes(d));
  let planned_workouts: any[] = [];
  if (trainingDays.length && program?.weeks && cycle?.start_date) {
    const weeks = program.weeks as any[];
    const sortedWeekWorkouts = (wk: any) => (wk?.workouts || []).slice().sort((a: any, b: any) => (a._abs_day ?? a.day ?? 0) - (b._abs_day ?? b.day ?? 0));
    // Anchor every date at NOON UTC so formatting it in the client's tz always
    // lands on the right calendar day regardless of offset.
    const noonMs = (ymd: string) => Date.parse(ymd + "T12:00:00Z");
    const startMs = noonMs(cycle.start_date);
    const todayMs = noonMs(today);
    const fmtDate = new Intl.DateTimeFormat("en-CA", { timeZone: tz });            // -> YYYY-MM-DD
    const fmtWeekday = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }); // -> Mon/Tue/...
    const slugForMs = (dMs: number) => fmtWeekday.format(new Date(dMs)).toLowerCase().slice(0, 3);
    // Per program week, distribute ALL of that week's workouts across the chosen
    // training days (round-robin by training-day position). When workouts <= days
    // this is 1:1 (extra days are rest); when workouts > days the surplus doubles
    // onto the earliest day(s) so NO session is silently dropped (the coach can
    // re-balance on approval). Returns the list of workouts due on a given date.
    const workoutsForDate = (dMs: number): any[] => {
      const dayInCycle = Math.round((dMs - startMs) / 86400000) + 1; // 1-based, noon-anchored
      if (dayInCycle < 1) return [];
      const weekIdx = Math.min(weeks.length, Math.ceil(dayInCycle / 7)); // clamp to deload
      const wk = weeks[weekIdx - 1];
      if (!wk) return [];
      const pos = trainingDays.indexOf(slugForMs(dMs));
      if (pos < 0) return []; // rest day
      const list = sortedWeekWorkouts(wk);
      const out: any[] = [];
      for (let i = 0; i < list.length; i++) {
        if (i % trainingDays.length === pos) out.push({ week: weekIdx, session_index: i, weekday: slugForMs(dMs), workout: list[i] });
      }
      return out;
    };
    // Today's workout(s), anchored to the weekday (overrides the cycle-day pick).
    const todayHits = workoutsForDate(todayMs);
    todayWorkout = todayHits[0]?.workout ?? null;
    // Planned schedule: today through the end of the cycle (cap ~21 days out),
    // for the Calendar to place future workouts on the right dates.
    const endMs = cycle.end_date ? noonMs(cycle.end_date) : startMs + 27 * 86400000;
    const horizonMs = Math.min(endMs, todayMs + 20 * 86400000);
    for (let dMs = todayMs; dMs <= horizonMs; dMs += 86400000) {
      const hits = workoutsForDate(dMs);
      const dateStr = fmtDate.format(new Date(dMs));
      for (const hit of hits) {
        planned_workouts.push({
          date: dateStr,
          week: hit.week,
          weekday: hit.weekday,
          name: hit.workout?.name ?? `Day ${hit.session_index + 1}`,
          is_today: dMs === todayMs,
        });
      }
    }
  }

  // --- Today's check-in (if any) ----------------------------------------
  // Surface phase timestamps so the SPA can render Morning/Nightly state.
  const { data: todayCheckin } = await supabase
    .from("daily_checkins")
    .select("date, workout_completed, nutrition_on_plan, mood, sleep_hours, sleep_quality, energy, soreness, stress, journal_tags, notes, water_oz, daily_steps, morning_completed_at, nightly_completed_at")
    .eq("client_id", clientId)
    .eq("date", today)
    .maybeSingle();

  // --- Today's water + steps --------------------------------------------
  const [{ data: water }, { data: steps }, { data: weightToday }] = await Promise.all([
    supabase.from("water_logs").select("glasses").eq("client_id", clientId).eq("date", today).maybeSingle(),
    supabase.from("steps_logs").select("steps").eq("client_id", clientId).eq("date", today).maybeSingle(),
    supabase.from("weight_logs").select("weight_lbs").eq("client_id", clientId).eq("date", today).maybeSingle(),
  ]);

  // --- Last 30 check-ins for Trends history -----------------------------
  const { data: recentCheckins } = await supabase
    .from("daily_checkins")
    .select("date, workout_completed, nutrition_on_plan, mood, sleep_hours, sleep_quality, energy, soreness, stress, journal_tags, notes, water_oz, daily_steps, morning_completed_at, nightly_completed_at")
    .eq("client_id", clientId)
    .order("date", { ascending: false })
    .limit(30);

  // --- PR goals (active + recently-achieved, for calendar surface) ------
  const { data: prGoals } = await supabase
    .from("pr_goals")
    .select("id, exercise_name, target_weight_lbs, target_reps, target_date, notes, achieved_at, achieved_weight_lbs, achieved_reps")
    .eq("client_id", clientId)
    .order("target_date", { ascending: true });

  // --- Exercise demo videos (lookup by lowercase name) ------------------
  // We send a small map { 'bench press': 'https://...', ... } so each
  // ExerciseBlock can render a "Demo" link without a per-exercise fetch.
  // Source: exercise_library where is_global=true OR coach_id matches
  // the assigned coach. Fallback in the SPA is a YouTube search URL.
  const exerciseVideos: Record<string, string> = {};
  try {
    const assignedCoachIdForVideos = client.assigned_coach_id ?? client.coach_id;
    const { data: libRows } = await supabase
      .from("exercise_library")
      .select("name, video_url, coach_id, is_global")
      .or(assignedCoachIdForVideos
        ? `is_global.eq.true,coach_id.eq.${assignedCoachIdForVideos}`
        : `is_global.eq.true`);
    for (const row of (libRows ?? [])) {
      if (!row?.name || !row?.video_url) continue;
      // Coach-specific entries win over global if both exist for the same name.
      const key = String(row.name).toLowerCase();
      if (!exerciseVideos[key] || row.coach_id) {
        exerciseVideos[key] = row.video_url;
      }
    }
  } catch (e) {
    console.warn("exercise_videos_lookup_failed", e);
  }

  // --- Nutrition targets + today's totals -------------------------------
  const [{ data: nTargets }, { data: nDaily }] = await Promise.all([
    supabase.from("nutrition_targets").select("*").eq("client_id", clientId).maybeSingle(),
    supabase.from("nutrition_daily").select("*").eq("client_id", clientId).eq("date", today).maybeSingle(),
  ]);

  // --- Recent workout sessions + active session -------------------------
  const { data: recentSessions } = await supabase
    .from("workout_sessions")
    .select("id, day, scheduled_for, started_at, completed_at, duration_min, rating")
    .eq("client_id", clientId)
    .order("day", { ascending: false })
    .limit(10);

  const { data: activeSession } = await supabase
    .from("workout_sessions")
    .select("id, day, started_at")
    .eq("client_id", clientId)
    .is("completed_at", null)
    .not("started_at", "is", null)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // --- Manually logged cardio (most recent 60) --------------------------
  const { data: cardioLogs } = await supabase
    .from("cardio_logs")
    .select("id, date, modality, duration_min, distance, distance_unit, intensity, avg_hr, calories, notes, created_at")
    .eq("client_id", clientId)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(60);

  // --- 7-day weight trend -----------------------------------------------
  const { data: weightTrend7d } = await supabase
    .from("weight_trend")
    .select("date, weight_lbs, rolling_7day_lbs")
    .eq("client_id", clientId)
    .order("date", { ascending: false })
    .limit(30);

  // --- Body measurements (last 4 entries) -------------------------------
  const { data: measurements } = await supabase
    .from("body_measurements")
    .select("*")
    .eq("client_id", clientId)
    .order("date", { ascending: false })
    .limit(4);

  // --- Progress photos (most recent per angle) --------------------------
  const { data: photos } = await supabase
    .from("progress_photos")
    .select("id, taken_at, storage_path, angle, shareable")
    .eq("client_id", clientId)
    .order("taken_at", { ascending: false })
    .limit(20);

  // Generate signed URLs for photos so the SPA can render them.
  // P1 (latency): one batch createSignedUrls call for the whole page of
  // photos instead of one storage round-trip per row. Zip the signed URLs
  // back to their rows by index (createSignedUrls preserves input order).
  const photoRows = photos ?? [];
  const photoPaths = photoRows.map((p) => p.storage_path);
  let photoSigned: any[] = [];
  if (photoPaths.length > 0) {
    const { data: signedList } = await supabase.storage
      .from("progress-photos")
      .createSignedUrls(photoPaths, 3600);
    photoSigned = signedList ?? [];
  }
  const photosWithUrls = photoRows.map((p, i) => ({
    ...p,
    url: photoSigned[i]?.signedUrl ?? null,
  }));

  // --- PRs --------------------------------------------------------------
  const { data: prs } = await supabase
    .from("client_prs")
    .select("exercise_name, top_weight_lbs, top_bodyweight_reps, last_lifted_at")
    .eq("client_id", clientId)
    .order("last_lifted_at", { ascending: false })
    .limit(20);

  // --- Community feed -----------------------------------------------------
  // P1-20: fetch the latest posts PER readable channel instead of one global
  // limit-30 blob. The old global cap meant a chatty Group Chat consumed the
  // whole window, so Wins / Form Checks rendered "no messages yet" even when
  // posts existed, and a member's just-sent post could fall outside the 30-row
  // window and read as a dead send. Per-channel fetch guarantees each channel
  // shows its own recent history. Platform-wide community, tier-gated by channel.
  const POSTS_PER_CHANNEL = 50;
  const POST_SELECT = `
      id, client_id, coach_id, channel_id, body, photo_url, post_type, pinned, is_announcement, created_at, metadata,
      author_client:clients(preferred_name, name, tier),
      author_coach:coaches(name, handle, photo_url)
    `;
  let feed: any[] = [];
  if (readableChannelIds.length > 0) {
    const perChannel = await Promise.all(readableChannelIds.map(async (cid: string) => {
      const { data } = await supabase
        .from("community_posts")
        .select(POST_SELECT)
        .eq("hidden", false)
        .eq("channel_id", cid)
        .order("pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(POSTS_PER_CHANNEL);
      return data ?? [];
    }));
    feed = perChannel.flat();
  }

  // Hydrate comment counts + reactions in batched parallel queries
  const postIds = (feed ?? []).map((p: any) => p.id);
  let commentCounts: Record<string, number> = {};
  let reactionsByPost: Record<string, Array<{ emoji: string; count: number; mine: boolean }>> = {};
  if (postIds.length > 0) {
    const [{ data: commentRows }, { data: reactionRows }] = await Promise.all([
      supabase.from("community_comments").select("post_id").in("post_id", postIds).eq("hidden", false),
      supabase.from("community_reactions").select("post_id, emoji, client_id").in("post_id", postIds),
    ]);
    (commentRows ?? []).forEach((r: any) => {
      commentCounts[r.post_id] = (commentCounts[r.post_id] || 0) + 1;
    });
    (reactionRows ?? []).forEach((r: any) => {
      const list = reactionsByPost[r.post_id] || (reactionsByPost[r.post_id] = []);
      const existing = list.find((x) => x.emoji === r.emoji);
      if (existing) {
        existing.count++;
        if (r.client_id === clientId) existing.mine = true;
      } else {
        list.push({ emoji: r.emoji, count: 1, mine: r.client_id === clientId });
      }
    });
  }
  const feedHydrated = (feed ?? []).map((p: any) => ({
    ...p,
    comment_count: commentCounts[p.id] || 0,
    reactions: reactionsByPost[p.id] || [],
  }));

  // --- Upcoming + recent sessions ---------------------------------------
  // Group calls = visible to everyone on the group tier.
  // Client-scoped sessions (rare) are only visible to that client.
  const { data: sessions } = await supabase
    .from("sessions")
    .select(`
      id, coach_id, type, title, description, scheduled_for, duration_min, join_url, recording_url, client_id,
      coach:coaches(name, handle, photo_url),
      attendees:session_attendees(client_id, rsvp, attended)
    `)
    .or(`type.eq.group,client_id.eq.${clientId}`)
    .eq("cancelled", false)
    .gte("scheduled_for", new Date(Date.now() - 30 * 86400_000).toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(20);

  // --- Coach DMs (last 50) ----------------------------------------------
  const { data: messages } = await supabase
    .from("messages")
    .select("id, body, read_at, created_at, from_client_id, from_coach_id, to_client_id, to_coach_id")
    .or(`from_client_id.eq.${clientId},to_client_id.eq.${clientId}`)
    .order("created_at", { ascending: false })
    .limit(50);

  // --- Today's nutrition log entries (with food details) ----------------
  const { data: todayMeals } = await supabase
    .from("nutrition_logs")
    .select("id, meal_name, food_id, food_name, portion_g, portion_label, meal_type, protein_g, carbs_g, fat_g, calories, logged_at")
    .eq("client_id", clientId).eq("date", today)
    .order("logged_at", { ascending: true });

  // --- Saved meals -------------------------------------------------------
  const { data: savedMeals } = await supabase
    .from("saved_meals")
    .select("*")
    .eq("client_id", clientId)
    .order("last_used_at", { ascending: false, nullsFirst: false })
    .limit(50);

  // --- Frequent foods (top 25 last 60 days) ------------------------------
  const { data: frequents } = await supabase
    .from("client_frequent_foods")
    .select("*")
    .eq("client_id", clientId)
    .order("use_count", { ascending: false })
    .limit(25);

  // --- Habits + today's completions --------------------------------------
  const { data: habits } = await supabase
    .from("habits").select("*")
    .eq("client_id", clientId).eq("is_active", true)
    .order("created_at", { ascending: true });
  const { data: habitsToday } = await supabase
    .from("habit_logs").select("habit_id, completed, date")
    .eq("client_id", clientId)
    .gte("date", new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10));

  // --- Recovery (last 14 days) ------------------------------------------
  const { data: recovery } = await supabase
    .from("client_recovery").select("*")
    .eq("client_id", clientId)
    .order("date", { ascending: false })
    .limit(14);

  // --- Cohort leaderboard ----------------------------------------------
  // REMOVED from the payload (P1 privacy fix): this query returned every other
  // client's real name + activity to EVERY tier (free included) for an
  // unused-by-the-UI block. Ship an empty array so nothing leaks; reintroduce
  // behind a tier gate + preferred_name-only if the UI ever needs it.
  const leaderboard: any[] = [];

  // --- Last-time-on-exercise reference for today's workout --------------
  // For each exercise the client is about to do today, pull their last
  // completed working set so the UI can show "Last time: 50 × 8 @ RPE 7".
  let lastSetByExercise: Record<string, any> = {};
  if (todayWorkout?.exercises?.length) {
    const exerciseNames = todayWorkout.exercises.map((e: any) => e.name);
    const { data: lastSets } = await supabase
      .from("workout_logs")
      .select("exercise_name, weight_lbs, reps, rpe, created_at, session_id")
      .eq("client_id", clientId)
      .eq("completed", true)
      .in("exercise_name", exerciseNames)
      .order("created_at", { ascending: false })
      .limit(200); // generous fetch then bucket
    for (const set of lastSets ?? []) {
      if (!lastSetByExercise[set.exercise_name]) {
        lastSetByExercise[set.exercise_name] = set;
      }
    }
  }

  // --- Per-exercise rep-range bests --------------------------------------
  // Powers the exercise history tracker (best weight at each rep count, est
  // 1RM, last trained) AND smarter start-of-workout weight suggestions. One
  // capped query over the client's completed weighted sets, aggregated in JS.
  const exerciseBests: Record<string, { reps: Record<string, number>; est_1rm: number; top_weight: number; last_at: string | null; total_sets: number }> = {};
  {
    const { data: allSets } = await supabase
      .from("workout_logs")
      .select("exercise_name, weight_lbs, reps, created_at")
      .eq("client_id", clientId)
      .eq("completed", true)
      .not("weight_lbs", "is", null)
      .order("created_at", { ascending: false })
      .limit(2000);
    for (const s of allSets ?? []) {
      const name = s.exercise_name;
      const w = Number(s.weight_lbs);
      const r = Number(s.reps);
      if (!name || !(w > 0) || !(r > 0) || r > 30) continue;
      let e = exerciseBests[name];
      if (!e) { e = { reps: {}, est_1rm: 0, top_weight: 0, last_at: s.created_at ?? null, total_sets: 0 }; exerciseBests[name] = e; }
      e.total_sets += 1;
      const key = String(r);
      if (!e.reps[key] || w > e.reps[key]) e.reps[key] = w;
      if (w > e.top_weight) e.top_weight = w;
      const e1 = Math.round(w * (1 + r / 30)); // Epley
      if (e1 > e.est_1rm) e.est_1rm = e1;
    }
  }

  // --- Exercise swap suggestions (global pool, client can ask for swap) --
  // For each exercise on today's program, prefetch alternates.
  let swapsByExercise: Record<string, any[]> = {};
  if (todayWorkout?.exercises?.length) {
    const { data: swaps } = await supabase
      .from("exercise_swaps")
      .select("exercise_name, alt_name, reason")
      .in("exercise_name", todayWorkout.exercises.map((e: any) => e.name));
    for (const s of swaps ?? []) {
      (swapsByExercise[s.exercise_name] = swapsByExercise[s.exercise_name] || [])
        .push({ name: s.alt_name, reason: s.reason });
    }
  }

  // --- Week-of-workouts preview (M to Sun this week) --------------------
  let weekPreview: any[] = [];
  if (cycle?.program_id && program?.weeks) {
    const currentWeek = Math.min(4, Math.ceil((cycleDay ?? 1) / 7));
    const weekData = program.weeks.find((w: any) => w.week === currentWeek);
    if (weekData?.workouts) {
      // Filter to this week's worth (e.g. for week 3, days 15-21).
      // Editor-built weeks number days 1-7 within the week; AI programs use
      // absolute cycle days. Accept both so weeks 2-4 never preview blank.
      const weekStartDay = (currentWeek - 1) * 7 + 1;
      const weekEndDay = currentWeek * 7;
      weekPreview = weekData.workouts.filter((w: any) =>
        (w.day >= weekStartDay && w.day <= weekEndDay) ||
        (typeof w.day === "number" && w.day >= 1 && w.day <= 7)
      );
    }
  }

  // --- Unread notifications ---------------------------------------------
  const { data: notifications } = await supabase
    .from("notifications").select("*")
    .eq("client_id", clientId).is("read_at", null)
    .order("created_at", { ascending: false }).limit(20);

  // --- Inbound voice notes (Panel Loop R1 P0 #2 / R2 P0 #3 + #4) --------
  // Last 14 days of voice notes addressed to this client. Two source paths:
  //
  //   a) 1:1 , coach_voice_notes.to_client_id = me (coach sent direct)
  //   b) BCST, voice_note_deliveries.client_id = me joined to a parent
  //             coach_voice_notes row whose audience is active_clients
  //             or 'group'. The broadcast fanout writes a delivery row but
  //             leaves to_client_id null, so the 1:1 query alone missed
  //             every weekly coach drop. That's the P0 #3 fix.
  //
  // R2 P0 #4 also renames the returned sender_name / sender_handle to
  // coach_name / coach_handle so the SPA reads align with the coach-side
  // payload and we can stop keeping two field names in two players.
  let inbound_voice_notes: any[] = [];
  try {
    const fourteenDaysAgoIso = new Date(Date.now() - 14 * 86400_000).toISOString();

    // Path A, direct 1:1 notes (to_client_id = me).
    const { data: directRows } = await supabase
      .from("coach_voice_notes")
      .select("id, coach_id, audio_path, audio_mime, duration_sec, caption, created_at, audience")
      .eq("to_client_id", clientId)
      .gte("created_at", fourteenDaysAgoIso)
      .order("created_at", { ascending: false })
      .limit(10);

    // Path B, broadcast notes routed through voice_note_deliveries. Pull
    // delivery rows for me in the same 14d window, then hydrate the parent
    // coach_voice_notes only for audience in (active_clients, group). 1:1
    // entries already came back via path A so we skip them here.
    const { data: deliveryRows } = await supabase
      .from("voice_note_deliveries")
      .select("voice_note_id, delivered_at, listened_at")
      .eq("client_id", clientId)
      .gte("delivered_at", fourteenDaysAgoIso)
      .order("delivered_at", { ascending: false })
      .limit(30);

    let broadcastRows: any[] = [];
    const broadcastIds = (deliveryRows ?? []).map((d: any) => d.voice_note_id).filter(Boolean);
    if (broadcastIds.length > 0) {
      const { data: parents } = await supabase
        .from("coach_voice_notes")
        .select("id, coach_id, audio_path, audio_mime, duration_sec, caption, created_at, audience")
        .in("id", broadcastIds)
        .in("audience", ["active_clients", "group"]);
      broadcastRows = parents ?? [];
    }

    // Merge + dedupe by id so a coach broadcast that also happens to have
    // to_client_id set (edge case) only appears once. Sort newest first.
    const merged = new Map<string, any>();
    (directRows ?? []).forEach((r: any) => merged.set(r.id, r));
    broadcastRows.forEach((r: any) => { if (!merged.has(r.id)) merged.set(r.id, r); });
    const allRows = Array.from(merged.values())
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 10);

    if (allRows.length > 0) {
      // Hydrate sender (coach) names for the merged set.
      const senderIds = Array.from(new Set(allRows.map((r: any) => r.coach_id).filter(Boolean)));
      const { data: senders } = senderIds.length
        ? await supabase.from("coaches").select("id, name, handle").in("id", senderIds)
        : { data: [] };
      const senderById = new Map((senders ?? []).map((s: any) => [s.id, s]));

      // P1 (latency): batch-sign the inbound voice-note audio in one storage
      // call rather than one createSignedUrl per row. Some rows have a null
      // audio_path, so we only sign the present paths and key the results by
      // path in a Map (createSignedUrls returns a path on each entry).
      const audioPaths = allRows.map((r: any) => r.audio_path).filter(Boolean);
      const signedByPath = new Map<string, string>();
      if (audioPaths.length > 0) {
        const { data: signedList } = await supabase.storage
          .from("voice-notes")
          .createSignedUrls(audioPaths, 3600);
        (signedList ?? []).forEach((s: any) => {
          if (s?.path && s?.signedUrl) signedByPath.set(s.path, s.signedUrl);
        });
      }

      inbound_voice_notes = allRows.map((r: any) => {
        const sender = r.coach_id ? senderById.get(r.coach_id) : null;
        return {
          id: r.id,
          duration_sec: r.duration_sec,
          caption: r.caption,
          created_at: r.created_at,
          audience: r.audience ?? null,
          // R2 P0 #4: explicit coach_id on the inbound payload + renamed
          // sender_* to coach_* so the SPA receive side reads consistent.
          coach_id: r.coach_id ?? null,
          coach_name: sender?.name ?? null,
          coach_handle: sender?.handle ?? null,
          audio_path: r.audio_path,
          audio_mime: r.audio_mime,
          audio_url: r.audio_path ? (signedByPath.get(r.audio_path) ?? null) : null,
        };
      });
    }
  } catch (_) { /* tables may not exist on a fresh environment */ }

  // --- Program pending state (Panel Loop R1 P0 #3) ----------------------
  // True when the client has an active cycle but no program is bound yet,
  // so the SPA can branch to "your program is being built" instead of
  // showing an empty workouts surface.
  const program_pending = !!(cycle && !cycle.program_id);

  // --- Paid-intent lead flag (R19 P0 #4) --------------------------------
  // True when this client has an open lead from a checkout-intent source
  // (qualifier intake, notify-when-live, or the StartCheckoutModal abandon
  // path) and the lead hasn't been closed. The SPA uses it to pin a
  // ResumeCheckoutCard on Today so a returning lead can one-click back to
  // Stripe instead of re-walking the modal funnel.
  let has_paid_intent_lead = false;
  try {
    if (client.tier === "free" && client.email) {
      const { data: paidIntentLead } = await supabase
        .from("leads")
        .select("id")
        .eq("email", client.email)
        .in("source", ["start_group_training_pre_stripe", "notify_when_live", "start_checkout_modal"])
        .not("status", "in", "(closed_won,closed_lost,cold)")
        .limit(1)
        .maybeSingle();
      has_paid_intent_lead = !!paidIntentLead;
    }
  } catch (_) { has_paid_intent_lead = false; }

  // --- This week's planning quiz (Fix C) --------------------------------
  // The Monday-of-this-week row from weekly_plans, if the client already
  // submitted one. The SPA uses it to gate the Sunday-night quiz card
  // ("you already told us about this week, tap to edit").
  // Tolerant of the table not existing on environments where the
  // 20260604090000 migration hasn't run yet.
  let this_week_plan: any = null;
  try {
    const now = new Date();
    const dow = now.getUTCDay();              // 0 = Sun … 6 = Sat
    const daysSinceMonday = (dow + 6) % 7;    // Mon-anchored
    const monday = new Date(now.getTime() - daysSinceMonday * 86400_000);
    const mondayIso = monday.toISOString().slice(0, 10);
    const { data: wp, error: wpErr } = await supabase
      .from("weekly_plans")
      .select("id, week_start, days_unavailable_training, days_diet_constraint, diet_notes, week_notes, created_at, updated_at")
      .eq("client_id", clientId)
      .eq("week_start", mondayIso)
      .maybeSingle();
    if (!wpErr) this_week_plan = wp ?? null;
  } catch (_) { /* weekly_plans may not exist on fresh env */ }

  return json({
    client,
    tier: client.tier,
    coach_id: client.coach_id,
    assigned_coach_id: client.assigned_coach_id,
    coaches: coachesList ?? [],
    channels,
    cycle: cycle ? { ...cycle, day: cycleDay } : null,
    program,
    today_workout: todayWorkout,
    training_days: trainingDays,
    planned_workouts,
    adherence,
    active_session: activeSession,
    recent_sessions: recentSessions ?? [],
    cardio_logs: cardioLogs ?? [],
    today: {
      checkin: todayCheckin,
      water_glasses: water?.glasses ?? 0,
      steps: steps?.steps ?? 0,
      weight_lbs: weightToday?.weight_lbs ?? null,
      meals: todayMeals ?? [],
    },
    recent_checkins: recentCheckins ?? [],
    pr_goals: prGoals ?? [],
    exercise_videos: exerciseVideos,
    nutrition: {
      targets: nTargets,
      today: nDaily,
      saved_meals: savedMeals ?? [],
      frequents: frequents ?? [],
    },
    body: {
      weight_trend: weightTrend7d ?? [],
      measurements: measurements ?? [],
      photos: photosWithUrls,
    },
    habits: habits ?? [],
    habit_logs: habitsToday ?? [],
    recovery: recovery ?? [],
    leaderboard: leaderboard ?? [],
    last_sets: lastSetByExercise,
    exercise_bests: exerciseBests,
    swaps: swapsByExercise,
    week_preview: weekPreview,
    prs: prs ?? [],
    feed: feedHydrated,
    sessions: sessions ?? [],
    messages: messages ?? [],
    notifications: notifications ?? [],
    inbound_voice_notes,
    program_pending,
    has_paid_intent_lead,
    // Fix A: top-level so the SPA can render the staged-generation banner
    // without re-reading client.* on every render.
    program_generation_scheduled_at: client.program_generation_scheduled_at ?? null,
    program_generation_state: client.program_generation_state ?? "none",
    // Fix C: this week's planning quiz, if already submitted.
    this_week_plan,
  }, 200);
  } catch (e) {
    console.error("me-client handler crash", e);
    return json({
      error: "me_client_handler_crash",
      message: String((e as any)?.message ?? e).slice(0, 500),
    }, 500);
  }
});
