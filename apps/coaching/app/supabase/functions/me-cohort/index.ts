// Edge function: me-cohort
//
// Coach dashboard hydrator. Returns:
//   - active cohort with adherence per client
//   - cohort-wide rollups (workouts this week, PRs this week, weight trends)
//   - pending reviews + at-risk clients (existing)
//   - community moderation queue (hidden posts + flagged)
//   - upcoming sessions + roster
//   - DM threads
//   - When ?client_id=<id> is passed, returns deep dive on that one client
//
// Auth: coach passcode header (X-Coach-Passcode)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireCoach, activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";

Deno.serve(async (req) => {
  // R24b (Priya P0): top-level try/catch so unhandled exceptions return JSON
  // instead of the Supabase HTML gateway error page. Coach Today calls
  // me-cohort on mount; HTML response → res.json() throws → React renders
  // ErrorBoundary fallback instead of staying stuck on the dashboard skeleton.
  try {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const authError = requireCoach(req);
  if (authError) return authError;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Coach-auth IP rate limit. me-cohort is always coach-authenticated, so a
  // leaked/guessed passcode otherwise has an unthrottled hydrator. Generous cap
  // (60/10min) so the two real coaches polling every ~2min are never affected.
  const rl = await rateLimit(supabase, [{ key: `coachauth:ip:${clientIp(req)}`, max: 60, windowSec: 600 }]);
  if (!rl.allowed) return tooManyRequests(rl.blockedBy);

  // R30z2: per-coach resolution. If the passcode matches Jacob's specific
  // env var, look up that coach by handle. Falls back to the legacy
  // activeCoach() (which picks the first non-generic active coach).
  const passcodeCoach = resolveCoachHandleFromPasscode(req);
  let coachLite: { id: string; handle: string } | null = null;
  if (passcodeCoach) {
    const { data: byHandle } = await supabase
      .from("coaches")
      .select("id, handle")
      .eq("handle", passcodeCoach)
      .eq("active", true)
      .maybeSingle();
    if (byHandle) coachLite = byHandle as { id: string; handle: string };
  }
  if (!coachLite) coachLite = await activeCoach(supabase);
  if (!coachLite) return json({ error: "no_active_coach" }, 500);
  // Pull full coach record so the SPA can read pitch + bio etc. Post-pivot
  // (2026-06-05): one_on_one_capacity, is_accepting_one_on_one,
  // cal_com_one_on_one_url, cal_com_discovery_url dropped from the schema.
  // brand_name, cal_com_group_call_url, manychat_link, fireflies_webhook_url
  // added by 20260605210000_coach_meta_post_pivot.sql; SettingsPanel reads them.
  const { data: coachFull } = await supabase
    .from("coaches")
    .select("id, name, handle, email, timezone, bio, photo_url, pitch, stripe_webhook_first_seen_at, resend_first_seen_at, first_paid_celebrated_at, brand_name, cal_com_group_call_url, manychat_link, fireflies_webhook_url, stripe_group_checkout_url, macro_auto_apply, is_demo")
    .eq("id", coachLite.id)
    .maybeSingle();
  const coach = coachFull ?? coachLite;

  const url = new URL(req.url);
  const clientId = url.searchParams.get("client_id");

  // ---- Deep-dive mode: one client ---------------------------------------
  if (clientId) {
    return await clientDeepDive(supabase, coach.id, clientId, coach.handle);
  }

  // ---- Cohort overview --------------------------------------------------
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);

  // Clients visible to this coach:
  //   - owned by this coach (coach_id = me)         → free + 1-on-1 they brought in
  //   - group-tier (jointly coached)
  //   - 1-on-1 explicitly assigned to this coach
  // R29b (Priya P0): if R26 migration hasn't been applied, the new columns
  // throw 42703 (undefined_column). Retry with a fallback SELECT so a
  // fresh environment doesn't silently render zero clients. Same pattern
  // as the meeting_notes_unavailable flag below.
  let clientsRows: any[] | null = null;
  let weekly_review_unavailable = false;
  // R1 P0 fix: honor ?q= (search name/email) and ?limit= (cap result count)
  // so the ManualGrant client picker in CoachSettings works. Without these the
  // search button was a no-op and the modal returned the entire cohort.
  const searchQ = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const limitRaw = parseInt(url.searchParams.get("limit") || "0", 10);
  const searchLimit = Number.isFinite(limitRaw) && limitRaw > 0 && limitRaw <= 200 ? limitRaw : 0;
  {
    let q: any = supabase
      .from("clients")
      .select(`
        id, name, preferred_name, email, phone, status, is_founder, source, created_at, timezone,
        tier, assigned_coach_id, coach_id, tier_started_at, tier_changed_at, intake_completed_at,
        instagram_handle, tiktok_handle, training_maxes, last_monthly_review_at, free_upsell_dismissed_until,
        last_coach_review_at, last_coach_review_note, coach_program_constraints, goal_statement,
        assigned_coach:assigned_coach_id(name, handle),
        cycles:client_cycles(id, cycle_number, start_date, end_date, programmed_workouts, earned_free_month)
      `)
      // Per Ethan: Jacob and Nuno co-run the business and BOTH see ALL clients
      // (every tier), not just their own + group. The demo coach stays scoped to
      // its own seeded sandbox. `id.not.is.null` is a match-all for real coaches.
      .or(coach.handle === "demo" ? `coach_id.eq.${coach.id}` : `id.not.is.null`)
      .order("created_at", { ascending: false });
    if (searchQ) {
      const safe = searchQ.replace(/[%_,]/g, " ");
      q = q.or(`name.ilike.%${safe}%,preferred_name.ilike.%${safe}%,email.ilike.%${safe}%`);
    }
    if (searchLimit > 0) {
      q = q.limit(searchLimit);
    } else if (!searchQ) {
      // DEFAULT (no-search) path: cap the roster so it can't return EVERY client
      // unbounded at scale. The match-all .or() above would otherwise hit the
      // PostgREST cap and return an arbitrary slice; here we take the 300 most
      // recent (already ordered by created_at desc above) deterministically.
      q = q.limit(300);
    }
    const { data, error } = await q;

    if (error && (error.code === "42703" || /column .* does not exist/i.test(error.message ?? ""))) {
      weekly_review_unavailable = true;
      const { data: dataNoWeekly } = await supabase
        .from("clients")
        .select(`
          id, name, preferred_name, email, phone, status, is_founder, source, created_at, timezone,
          tier, assigned_coach_id, coach_id, tier_started_at, intake_completed_at,
          instagram_handle, tiktok_handle, last_monthly_review_at, free_upsell_dismissed_until,
          assigned_coach:assigned_coach_id(name, handle),
          cycles:client_cycles(id, cycle_number, start_date, end_date, programmed_workouts, earned_free_month)
        `)
        // Per Ethan: Jacob and Nuno co-run the business and BOTH see ALL clients
      // (every tier), not just their own + group. The demo coach stays scoped to
      // its own seeded sandbox. `id.not.is.null` is a match-all for real coaches.
      .or(coach.handle === "demo" ? `coach_id.eq.${coach.id}` : `id.not.is.null`)
        .order("created_at", { ascending: false });
      clientsRows = dataNoWeekly ?? [];
    } else {
      clientsRows = data ?? [];
    }
  }
  const clients = clientsRows;

  // Pull adherence for THIS coach's roster's active cycles (was an unscoped
  // platform-wide scan of every active cycle on the platform).
  const adhScopeIds = (clients ?? []).map((c: any) => c.id);
  const { data: allAdherence } = adhScopeIds.length ? await supabase
    .from("client_adherence")
    .select("client_id, cycle_id, cycle_number, start_date, end_date, days_checked_in, workout_adherence_pct, review_submitted, earned_free_month")
    .gte("end_date", today)
    .in("client_id", adhScopeIds)
    .limit(2000) : { data: [] as any[] };

  const adherenceByClient = new Map();
  (allAdherence ?? []).forEach((a: any) => adherenceByClient.set(a.client_id, a));

  // Pull each client's latest weight + 7-day trend
  const clientIds = (clients ?? []).map((c: any) => c.id);
  let weightByClient: Record<string, any> = {};
  if (clientIds.length > 0) {
    const weights = await chunkedByClient(clientIds, (chunk) => supabase
      .from("weight_trend")
      .select("client_id, date, weight_lbs, rolling_7day_lbs")
      .in("client_id", chunk)
      .gte("date", weekAgo)
      .order("date", { ascending: false }));
    (weights ?? []).forEach((w: any) => {
      if (!weightByClient[w.client_id]) weightByClient[w.client_id] = w;
    });
  }

  // Workouts logged this week
  let workoutsByClient: Record<string, number> = {};
  if (clientIds.length > 0) {
    const workouts = await chunkedByClient(clientIds, (chunk) => supabase
      .from("workout_sessions")
      .select("client_id, completed_at")
      .in("client_id", chunk)
      .not("completed_at", "is", null)
      .gte("completed_at", weekAgo));
    (workouts ?? []).forEach((w: any) => {
      workoutsByClient[w.client_id] = (workoutsByClient[w.client_id] || 0) + 1;
    });
  }

  // Nutrition compliance this week (logs per day)
  let nutritionByClient: Record<string, number> = {};
  if (clientIds.length > 0) {
    // P1-32: chunked so the per-meal rows across the whole roster can't hit the
    // PostgREST cap and undercount days-logged for clients past the limit.
    const nuts = await chunkedByClient(clientIds, (chunk) => supabase
      .from("nutrition_logs")
      .select("client_id, date")
      .in("client_id", chunk)
      .gte("date", weekAgo));
    const seenDays: Record<string, Set<string>> = {};
    (nuts ?? []).forEach((n: any) => {
      const s = seenDays[n.client_id] || (seenDays[n.client_id] = new Set());
      s.add(n.date);
    });
    Object.keys(seenDays).forEach((c) => {
      nutritionByClient[c] = seenDays[c].size; // days with at least one log
    });
  }

  // ---- Last-activity timestamp per client (most recent check-in OR workout) ----
  let lastActivityByClient: Record<string, string> = {};
  let yesterdayHitByClient: Record<string, boolean> = {};
  if (clientIds.length > 0) {
    const yesterdayISO = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
    // Last-activity must not drop quieter clients when the most-active ones fill
    // the cap. Bound to a 60-day window (last-activity older than that already
    // reads as "stale") and fetch per-client chunks so nobody is truncated out.
    const activityWindow = new Date(Date.now() - 60 * 86400_000).toISOString();
    const [recentCheckins, recentWorkouts] = await Promise.all([
      chunkedByClient(clientIds, (chunk) => supabase.from("daily_checkins").select("client_id, date, submitted_at").in("client_id", chunk).gte("submitted_at", activityWindow).order("submitted_at", { ascending: false })),
      chunkedByClient(clientIds, (chunk) => supabase.from("workout_sessions").select("client_id, completed_at").in("client_id", chunk).not("completed_at", "is", null).gte("completed_at", activityWindow).order("completed_at", { ascending: false })),
    ]);
    for (const c of recentCheckins ?? []) {
      const t = c.submitted_at;
      if (!lastActivityByClient[c.client_id] || t > lastActivityByClient[c.client_id]) {
        lastActivityByClient[c.client_id] = t;
      }
      if (c.date === yesterdayISO) yesterdayHitByClient[c.client_id] = true;
    }
    for (const w of recentWorkouts ?? []) {
      const t = w.completed_at;
      if (!lastActivityByClient[w.client_id] || t > lastActivityByClient[w.client_id]) {
        lastActivityByClient[w.client_id] = t;
      }
    }
  }

  const hitYesterdayCount = Object.values(yesterdayHitByClient).filter(Boolean).length;
  const activeCount = (clients ?? []).filter((c: any) => c.status === "active").length;

  // Last 12 weekly check-ins per client, coach reads recent recap trail
  // inline on the cohort row without an extra fetch. 12 weeks covers a
  // full quarter of Saturday recaps.
  let weeklyByClient: Record<string, any[]> = {};
  if (clientIds.length > 0) {
    // P1-4: chunked + windowed to ~26 weeks so a 100-client roster can't blow
    // the PostgREST cap and starve clients lower in the global date ordering of
    // their recap trail. We keep the most recent 12 per client in memory.
    const recapWindow = new Date(Date.now() - 200 * 86400_000).toISOString().slice(0, 10);
    const weekly = await chunkedByClient(clientIds, (chunk) => supabase
      .from("weekly_check_ins")
      .select("client_id, week_start, weight_lbs, adherence_nutrition_pct, adherence_workout_pct, energy_level, sleep_quality, stress_level, hunger_level, what_worked, what_did_not, next_week_focus, submitted_at")
      .in("client_id", chunk)
      .gte("week_start", recapWindow)
      .order("week_start", { ascending: false }), 20);
    (weekly ?? []).forEach((w: any) => {
      const arr = weeklyByClient[w.client_id] || (weeklyByClient[w.client_id] = []);
      if (arr.length < 12) arr.push(w);
    });
  }

  // ---- Weekly review flags (Sunday flag engine) -------------------------
  // Unresolved flags from the current ISO week, attached per client so the
  // Monday queue can show "needs your eyes" chips. The engine was computing
  // these into a table nothing read; now the queue consumes them.
  const flagWeekStart = (() => {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    const day = d.getUTCDay();
    d.setUTCDate(d.getUTCDate() + ((day === 0 ? -6 : 1) - day));
    return d.toISOString().slice(0, 10);
  })();
  const flagsByClient: Record<string, any[]> = {};
  try {
    const { data: flagRows } = await supabase
      .from("weekly_review_flags")
      .select("client_id, flag_kind, flag_reason, severity, week_start_date")
      .is("resolved_at", null)
      .gte("week_start_date", flagWeekStart)
      .in("client_id", clientIds.length ? clientIds : ["00000000-0000-0000-0000-000000000000"]);
    (flagRows ?? []).forEach((f: any) => {
      (flagsByClient[f.client_id] || (flagsByClient[f.client_id] = [])).push(f);
    });
  } catch (_e) { /* table absent on older envs; chips just don't render */ }

  // ---- Pending program-change suggestions (auto-progression + repeated-swap)
  const suggByClient: Record<string, any[]> = {};
  let program_change_suggestions: any[] = [];
  try {
    const { data: sugRows } = await supabase
      .from("program_change_suggestions")
      .select("id, client_id, kind, summary, changes, created_at, client:client_id(preferred_name, name)")
      .eq("status", "pending")
      .in("client_id", clientIds.length ? clientIds : ["00000000-0000-0000-0000-000000000000"])
      .order("created_at", { ascending: false });
    (sugRows ?? []).forEach((s: any) => { (suggByClient[s.client_id] || (suggByClient[s.client_id] = [])).push(s); });
    program_change_suggestions = sugRows ?? [];
  } catch (_e) { /* table absent on older envs */ }

  // ---- Draft client programs awaiting coach approval (suggested from intake)
  // Returns enough for the coach to make a real decision, not a blind "ok":
  // the full program (weeks) to preview, plus the client's intake snapshot and
  // the match reasoning that produced this suggestion.
  let pending_client_programs: any[] = [];
  if (clientIds.length > 0) {
    try {
      const { data: draftRows } = await supabase
        .from("programs")
        .select("id, client_id, name, description, program_type, equipment, sessions_per_week, time_per_session, weeks, created_at")
        .eq("is_template", false).eq("status", "draft")
        .in("client_id", clientIds)
        .order("created_at", { ascending: false });
      const draftClientIds = [...new Set((draftRows ?? []).map((p: any) => p.client_id))];
      const intakeByClient: Record<string, any> = {};
      if (draftClientIds.length > 0) {
        try {
          const { data: intakeRows } = await supabase
            .from("intake_responses")
            .select("client_id, primary_goal, goals, experience_level, equipment, sessions_per_week, time_per_session, training_days, injuries, sex, age, weight_lbs, goal_weight_lbs, completed_at")
            .in("client_id", draftClientIds)
            .order("completed_at", { ascending: false });
          for (const r of (intakeRows ?? [])) { if (!intakeByClient[r.client_id]) intakeByClient[r.client_id] = r; }
        } catch (_e) { /* intake table optional */ }
      }
      const nameById: Record<string, any> = {};
      (clients ?? []).forEach((c: any) => { nameById[c.id] = c; });
      pending_client_programs = (draftRows ?? []).map((p: any) => ({
        ...p,
        client_name: nameById[p.client_id]?.preferred_name ?? nameById[p.client_id]?.name ?? "New client",
        client_goal_statement: nameById[p.client_id]?.goal_statement ?? null,
        intake: intakeByClient[p.client_id] ?? null,
      }));
    } catch (_e) { /* ignore */ }
  }

  const enriched = (clients ?? []).map((c: any) => ({
    ...c,
    adherence: adherenceByClient.get(c.id) ?? null,
    weight_today: weightByClient[c.id] ?? null,
    workouts_this_week: workoutsByClient[c.id] ?? 0,
    nutrition_days_logged_this_week: nutritionByClient[c.id] ?? 0,
    last_activity_at: lastActivityByClient[c.id] ?? null,
    hit_yesterday: !!yesterdayHitByClient[c.id],
    weekly_check_ins: weeklyByClient[c.id] ?? [],
    review_flags: (flagsByClient[c.id] ?? []).sort((a: any, b: any) => b.severity - a.severity),
    program_suggestions: suggByClient[c.id] ?? [],
  }));

  // P1-28: churn / trajectory / program surfaces must cover EVERY paid tier,
  // not just group. The live tier set is free/app/app_calls/solo/solo_calls/
  // group. `isPaid` = any non-free paying client (they all have a program +
  // belong on the cohort's at-risk + program views). `hasCalls` = the tiers
  // that include coaching calls (group + the *_calls tiers); only these have
  // bookings, so the booking-gap + engagement alarms apply to them alone to
  // avoid false-positive churn flags on app/solo clients who never book.
  const isPaid = (t: any) => !!t && t !== "free";
  const CALL_TIERS = new Set(["group", "app_calls", "solo_calls"]);
  const hasCalls = (t: any) => CALL_TIERS.has(t);

  // ---- Pending reviews --------------------------------------------------
  const { data: pendingReviews } = await supabase
    .from("reviews")
    .select(`
      id, client_id, cycle_id, q1_what_changed, q2_hardest_part, q3_adherence_story,
      q4_right_wrong_fit, q5_recommend, video_url, consent_to_publish, status,
      submitted_at, approved_at, published_at,
      client:clients(preferred_name, name)
    `)
    .order("submitted_at", { ascending: false })
    .limit(50);

  // ---- Cohort-wide PRs this week ----------------------------------------
  const { data: prsThisWeek } = await supabase
    .from("workout_logs")
    .select("client_id, exercise_name, weight_lbs, created_at")
    .gte("created_at", weekAgo)
    .in("client_id", clientIds.length ? clientIds : ["00000000-0000-0000-0000-000000000000"])
    .order("weight_lbs", { ascending: false })
    .limit(20);

  // ---- Community moderation queue --------------------------------------
  // Coach Messages renders channels as chat threads, so each post carries
  // its channel and the full channel list rides along.
  const { data: communityQueue } = await supabase
    .from("community_posts")
    .select(`
      id, client_id, coach_id, body, photo_url, post_type, pinned, hidden, is_announcement, created_at,
      author_client:clients(preferred_name, name),
      channel:community_channels(id, slug, name)
    `)
    .order("created_at", { ascending: false })
    .limit(150);

  const { data: communityChannels } = await supabase
    .from("community_channels")
    .select("id, slug, name, description, can_post_min_tier")
    .eq("archived", false)
    .order("sort_order", { ascending: true });

  // ---- Upcoming sessions ------------------------------------------------
  // Group calls are shared-cohort resources: both real coaches (Jacob, Nuno)
  // see and run them; demo stays scoped to its own.
  let sessQ = supabase
    .from("sessions")
    .select(`
      id, type, title, scheduled_for, duration_min, join_url, recording_url, client_id, cancelled,
      attendees:session_attendees(client_id, rsvp, attended)
    `)
    .gte("scheduled_for", new Date(Date.now() - 7 * 86400_000).toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(30);
  if (coach.handle === "demo") sessQ = sessQ.eq("coach_id", coach.id);
  const { data: upcomingSessions } = await sessQ;

  // ---- Recent DMs --------------------------------------------------------
  // 1000-row window for the thread index. The old 100-row cap silently
  // dropped whole threads from the inbox once roster chatter passed it
  // (panel dealbreaker: "threads vanish at my scale").
  const { data: recentMessages } = await supabase
    .from("messages")
    .select("id, body, read_at, created_at, from_client_id, from_coach_id, to_client_id, to_coach_id, from_client:from_client_id(preferred_name, name)")
    .or(`from_coach_id.eq.${coach.id},to_coach_id.eq.${coach.id}`)
    .order("created_at", { ascending: false })
    .limit(1000);

  // Thread index: prefer the DB-side aggregate (one row per conversation,
  // sees ALL history); fall back to grouping the recent window when the
  // RPC isn't deployed on this environment.
  let dmThreadsRpc: any[] | null = null;
  try {
    const { data: rpcRows, error: rpcErr } = await supabase.rpc("dm_thread_index", { p_coach: coach.id });
    if (!rpcErr && Array.isArray(rpcRows)) {
      dmThreadsRpc = rpcRows.map((r: any) => ({
        client_id: r.client_id,
        last_body: r.last_body,
        last_at: r.last_at,
        last_from_client: r.last_from_client,
        unread: Number(r.unread) || 0,
      }));
    }
  } catch (_e) { /* fall back below */ }
  const dmThreads: any[] = dmThreadsRpc ?? (() => {
    const byClient = new Map<string, any>();
    for (const m of (recentMessages ?? [])) {
      const cid = m.from_client_id ?? m.to_client_id;
      if (!cid) continue;
      let t = byClient.get(cid);
      if (!t) {
        t = { client_id: cid, last_body: m.body, last_at: m.created_at, last_from_client: !!m.from_client_id, unread: 0 };
        byClient.set(cid, t);
      }
      if (m.from_client_id && !m.read_at) t.unread += 1;
    }
    return Array.from(byClient.values())
      .sort((a, b) => new Date(b.last_at).getTime() - new Date(a.last_at).getTime());
  })();

  // ---- Leads (sales pipeline) -------------------------------------------
  // Pull recent + active leads. Coaches see leads assigned to them OR
  // unassigned (so they can claim).
  const { data: leads } = await supabase
    .from("leads")
    .select(`
      id, email, phone, name, source, source_url, utm,
      tier_interest, coach_preference, status, qualification_score, qualification_notes,
      consequence_quote,
      notes, assigned_coach_id, converted_client_id, last_contacted_at,
      instagram_handle, tiktok_handle,
      created_at, updated_at,
      assigned_coach:assigned_coach_id(name, handle),
      events:lead_events(kind, created_at, meta)
    `)
    // Friday-demo: demo coach should see ZERO leads. The default OR includes
    // assigned_coach_id IS NULL which would leak every unassigned lead into
    // the demo cohort (144 leaked in the first smoke test). For the demo
    // coach, scope strictly to assigned-to-them (which is zero by design).
    .or(coach.handle === "demo"
        ? `assigned_coach_id.eq.${coach.id}`
        : `assigned_coach_id.eq.${coach.id},assigned_coach_id.is.null,coach_preference.eq.${coach.id}`)
    .gte("created_at", new Date(Date.now() - 90 * 86400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(200);

  // ---- Bookings (upcoming + recent) -------------------------------------
  const { data: bookings } = await supabase
    .from("bookings")
    .select(`
      id, lead_id, client_id, kind, scheduled_for, duration_min, join_url,
      status, outcome, outcome_notes, created_at,
      lead:lead_id(name, email, phone, tier_interest),
      client:client_id(name, preferred_name, email, tier)
    `)
    // Jacob and Nuno co-run the business and share one cohort, but every
    // group-tier booking gets coach_id=Jacob because the group call routes
    // through a single Cal.com organizer (cal-com-webhook sets coach_id from
    // the organizer email; there is no Nuno group-call URL). Scope to coach_id
    // and Nuno's Today-calls card + meeting-notes coverage go dark. Mirror the
    // clients query above: real coaches read the whole shared cohort's
    // bookings (`id.not.is.null` is a match-all); demo stays in its sandbox.
    .or(coach.handle === "demo" ? `coach_id.eq.${coach.id}` : `id.not.is.null`)
    .gte("scheduled_for", new Date(Date.now() - 14 * 86400_000).toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(100);

  // ---- Booking-gap leading churn indicator (Loop R17, Mike) ------------
  // Trajectory is a lagging signal, the coach has to do the meeting note
  // before it updates. Booking cadence is a leading signal: a client who
  // normally rebooks within 7 days and has now gone 3 weeks is churning,
  // and you'd see it a week before the next meeting note would catch it.
  //
  // Compute, per paid client:
  //   - median gap (days) between their last ~6 bookings in the last 90 days
  //   - current gap (days since their latest booking, in either direction)
  //   - alarm: current gap > 1.5× median AND current gap >= 14 days
  // Then surface a top-level count + per-client field for the SPA.
  const ninetyDaysAgoIso = new Date(Date.now() - 90 * 86400_000).toISOString();
  const { data: cadenceBookings } = await supabase
    .from("bookings")
    .select("client_id, scheduled_for, status")
    // Same shared-cohort scoping as the bookings query above. Group bookings
    // all carry coach_id=Jacob (single Cal.com organizer), so scoping to
    // coach_id leaves Nuno with empty stamps: booking_gap_alarm can never
    // fire (needs ≥3 stamps) AND engagement_alarm fires for EVERY group
    // client ≥21d old (stamps.length<2 is always true) — a false-positive
    // flood. Real coaches read the whole cohort's bookings; demo stays scoped.
    .or(coach.handle === "demo" ? `coach_id.eq.${coach.id}` : `id.not.is.null`)
    .gte("scheduled_for", ninetyDaysAgoIso)
    .not("client_id", "is", null)
    .order("scheduled_for", { ascending: true });

  const bookingsByClient = new Map<string, number[]>();  // sorted asc timestamps
  (cadenceBookings ?? []).forEach((b: any) => {
    if (!b.client_id) return;
    if (b.status === "cancelled") return;
    const arr = bookingsByClient.get(b.client_id) ?? [];
    arr.push(new Date(b.scheduled_for).getTime());
    bookingsByClient.set(b.client_id, arr);
  });

  function medianGapDays(timestamps: number[]): number | null {
    if (timestamps.length < 2) return null;
    const gaps: number[] = [];
    for (let i = 1; i < timestamps.length; i++) {
      gaps.push((timestamps[i] - timestamps[i - 1]) / 86400_000);
    }
    gaps.sort((a, b) => a - b);
    const mid = Math.floor(gaps.length / 2);
    return gaps.length % 2 === 0 ? (gaps[mid - 1] + gaps[mid]) / 2 : gaps[mid];
  }

  const nowMsCadence = Date.now();
  enriched.forEach((c: any) => {
    // Only call-having tiers (group + *_calls) book coaching calls, so the
    // booking-gap + engagement alarms apply to them. app/solo (no calls) never
    // book, so gating to call tiers avoids a false-positive churn flood.
    if (!hasCalls(c.tier)) {
      c.booking_gap_days = null;
      c.booking_gap_median_60d = null;
      c.booking_gap_alarm = false;
      return;
    }
    const stamps = bookingsByClient.get(c.id) ?? [];
    const latest = stamps[stamps.length - 1];
    const median = medianGapDays(stamps);
    const currentGapDays = latest ? (nowMsCadence - latest) / 86400_000 : null;
    c.booking_gap_days = currentGapDays !== null ? Math.round(currentGapDays) : null;
    c.booking_gap_median_60d = median !== null ? Math.round(median * 10) / 10 : null;
    // Alarm only when we have enough history (≥3 bookings = 2 gaps) AND
    // current gap is materially overdue. Min 14d so we don't alarm on
    // clients who happen to book every 5 days normally + are at day 9.
    c.booking_gap_alarm = !!(
      median !== null && stamps.length >= 3 && currentGapDays !== null &&
      currentGapDays >= 14 && currentGapDays > median * 1.5
    );
    // R20 (Mike R18 sweep): new-client engagement alarm for clients with
    // tenure ≥21d AND fewer than 2 bookings ever. The booking-gap alarm
    // is silent on these clients (needs ≥3 history) but they're in the
    // highest-churn window, onboarding without rebook is the death zone.
    const tenureMs = c.created_at ? (nowMsCadence - new Date(c.created_at).getTime()) : 0;
    c.engagement_alarm = !!(
      tenureMs >= 21 * 86400_000 &&
      stamps.length < 2
    );
  });

  const booking_gap_alarm_count = enriched.filter((c: any) => c.booking_gap_alarm).length;
  const engagement_alarm_count  = enriched.filter((c: any) => c.engagement_alarm).length;

  // ---- Meeting notes coverage (Loop R10) -------------------------------
  // For each past booking, mark whether a meeting_note already exists.
  // R19 fix (Priya): if the meeting_notes table doesn't exist (migration
  // not deployed yet), the .from() call returns error.code "42P01" and
  // data=null. We want to fail LOUDLY so the SPA can show a deploy
  // banner rather than silently rendering "no data yet."
  const pastBookingIds = (bookings ?? [])
    .filter((b: any) => b.scheduled_for && new Date(b.scheduled_for).getTime() < Date.now())
    .map((b: any) => b.id);
  let notesByBooking: Record<string, { id: string; created_at: string }> = {};
  let meeting_notes_unavailable = false;
  if (pastBookingIds.length > 0) {
    const { data: existingNotes, error: notesErr } = await supabase
      .from("meeting_notes")
      .select("id, booking_id, created_at")
      .in("booking_id", pastBookingIds);
    if (notesErr && (notesErr.code === "42P01" || /relation .* does not exist/i.test(notesErr.message ?? ""))) {
      // Migration not deployed. Set the flag and continue with empty data.
      meeting_notes_unavailable = true;
    } else if (existingNotes) {
      existingNotes.forEach((n: any) => {
        notesByBooking[n.booking_id] = { id: n.id, created_at: n.created_at };
      });
    }
  }
  (bookings ?? []).forEach((b: any) => {
    b.has_note = !!notesByBooking[b.id];
    b.note_id = notesByBooking[b.id]?.id ?? null;
  });

  // ---- Trajectory + open action items roll-up (R11) ---------------------
  // For each paid client, pull recent meeting notes and compute:
  //   latest_trajectory    , the trajectory chip on the most recent note
  //   open_action_items    , { client: N, coach: N } counts of !done items
  //   latest_note_at       , timestamp of most recent note (for staleness)
  //
  // Plus a top-level open_commitments array used by the Today roll-up card.
  // Mutates the `enriched` array, not the raw `clients` fetch, since that's
  // what the response returns.
  // P1-28: every paid tier (not just group) gets a trajectory, hypothesis, and
  // active-program lookup. They all have programs and can churn.
  const paidClientIds = enriched
    .filter((c: any) => isPaid(c.tier))
    .map((c: any) => c.id);

  const open_commitments: any[] = [];
  let trajectory_counts = { on_track: 0, wobbling: 0, at_risk: 0, stale: 0, unset: 0 };
  if (paidClientIds.length > 0 && !meeting_notes_unavailable) {
    const ninetyDaysIso = new Date(Date.now() - 90 * 86400_000).toISOString();
    const { data: recentNotes } = await supabase
      .from("meeting_notes")
      .select("id, booking_id, client_id, kind, trajectory, action_items_client, action_items_coach, next_call_focus, created_at")
      .in("client_id", paidClientIds)
      .gte("created_at", ninetyDaysIso)
      .order("created_at", { ascending: false });

    // Group by client_id, take the latest note for trajectory + most recent meta
    const latestByClient = new Map<string, any>();
    (recentNotes ?? []).forEach((n: any) => {
      if (!latestByClient.has(n.client_id)) latestByClient.set(n.client_id, n);
    });

    // Roll up open items per client across all recent notes (not just latest)
    const openByClient = new Map<string, { client: number; coach: number }>();
    (recentNotes ?? []).forEach((n: any) => {
      const acc = openByClient.get(n.client_id) ?? { client: 0, coach: 0 };
      (n.action_items_client ?? []).forEach((it: any) => { if (it && !it.done) acc.client++; });
      (n.action_items_coach  ?? []).forEach((it: any) => { if (it && !it.done) acc.coach++; });
      openByClient.set(n.client_id, acc);
    });

    // R15 fix (Mike): a 🟢 dot on a client whose last note was 8 weeks ago
    // is a lie. R19 update (Mike R18 sweep): raised from 21d → 35d so a
    // coach doing their 30d monthly review on time doesn't have their
    // cohort go gray in the 9d gap between cycles. Two motions, one window.
    const STALE_TRAJECTORY_MS = 35 * 86400_000;

    // R27 (Mike): adhoc trajectory_updates merged with meeting-notes-derived
    // trajectory. Coach can now update a client's chip without a real call
    // (e.g. after reading their logs Sunday night) and the cohort reflects
    // it. We use whichever signal is more recent.
    // R29b (Priya P1): handle the case where the table doesn't exist yet
    // on a fresh environment.
    const { data: trajUpdates, error: trajErr } = await supabase
      .from("trajectory_updates")
      .select("client_id, trajectory, created_at")
      .in("client_id", paidClientIds)
      .gte("created_at", ninetyDaysIso)
      .order("created_at", { ascending: false });
    if (trajErr && trajErr.code !== "42P01") {
      console.error("me-cohort: trajectory_updates fetch failed", trajErr);
    }
    const latestTrajUpdateByClient = new Map<string, any>();
    (trajUpdates ?? []).forEach((u: any) => {
      if (!latestTrajUpdateByClient.has(u.client_id)) latestTrajUpdateByClient.set(u.client_id, u);
    });

    enriched.forEach((c: any) => {
      const latestNote = latestByClient.get(c.id);
      const noteTraj = latestNote?.trajectory ?? null;
      const noteAt = latestNote?.created_at ?? null;

      const adhoc = latestTrajUpdateByClient.get(c.id);
      const adhocTraj = adhoc?.trajectory ?? null;
      const adhocAt = adhoc?.created_at ?? null;

      // Pick the signal that's more recent.
      let rawTraj = noteTraj;
      let signalAt = noteAt;
      if (adhocAt && (!noteAt || new Date(adhocAt) > new Date(noteAt))) {
        rawTraj = adhocTraj;
        signalAt = adhocAt;
      }

      const isStale = !!signalAt && (Date.now() - new Date(signalAt).getTime() > STALE_TRAJECTORY_MS);
      c.latest_trajectory_raw = rawTraj;
      c.latest_trajectory = isStale ? null : rawTraj;
      c.trajectory_is_stale = isStale && !!rawTraj;
      c.latest_note_at = signalAt;
      const open = openByClient.get(c.id);
      c.open_action_items = open ? { client: open.client, coach: open.coach } : { client: 0, coach: 0 };
    });

    // Build the flat open_commitments list for the Today roll-up card.
    // One entry per open action item.
    //
    // R16 (Mike): auto-mark items as `stale` (not done, just stale) when
    // the source note is older than 28 days AND a newer note exists for
    // the same client. Implies the next call didn't carry the item
    // through, so it shouldn't ride at the top forever. Stale items
    // still surface so the coach can decide to drop them, but dimmed.
    const STALE_ITEM_MS = 28 * 86400_000;
    const nowMs2 = Date.now();
    const latestNoteAtByClient = new Map<string, number>();
    (recentNotes ?? []).forEach((n: any) => {
      const t = new Date(n.created_at).getTime();
      const cur = latestNoteAtByClient.get(n.client_id) ?? 0;
      if (t > cur) latestNoteAtByClient.set(n.client_id, t);
    });

    const trajRank = (t: string | null) => (t === "at_risk" ? 0 : t === "wobbling" ? 1 : 2);
    const enrichedById = new Map(enriched.map((c: any) => [c.id, c]));  // O(notes) lookup not O(notes*clients)
    (recentNotes ?? []).forEach((n: any) => {
      const clientRow = enrichedById.get(n.client_id);
      if (!clientRow) return;
      const traj = latestByClient.get(n.client_id)?.trajectory ?? null;
      const noteAt = new Date(n.created_at).getTime();
      const latestForClient = latestNoteAtByClient.get(n.client_id) ?? noteAt;
      const isStale = (nowMs2 - noteAt > STALE_ITEM_MS) && (latestForClient > noteAt);

      (n.action_items_client ?? []).forEach((it: any, idx: number) => {
        if (it && !it.done && typeof it.text === "string") {
          open_commitments.push({
            note_id: n.id, booking_id: n.booking_id, client_id: n.client_id,
            client_name: clientRow.preferred_name ?? clientRow.name,
            client_tier: clientRow.tier, client_trajectory: traj,
            who: "client", item_index: idx, text: it.text,
            from_note_at: n.created_at, is_stale: isStale,
          });
        }
      });
      (n.action_items_coach ?? []).forEach((it: any, idx: number) => {
        if (it && !it.done && typeof it.text === "string") {
          open_commitments.push({
            note_id: n.id, booking_id: n.booking_id, client_id: n.client_id,
            client_name: clientRow.preferred_name ?? clientRow.name,
            client_tier: clientRow.tier, client_trajectory: traj,
            who: "coach", item_index: idx, text: it.text,
            from_note_at: n.created_at, is_stale: isStale,
          });
        }
      });
    });
    // Sort: fresh items first by trajectory + recency; stale items go to bottom.
    open_commitments.sort((a, b) => {
      if (!!a.is_stale !== !!b.is_stale) return a.is_stale ? 1 : -1;
      const ra = trajRank(a.client_trajectory), rb = trajRank(b.client_trajectory);
      if (ra !== rb) return ra - rb;
      return new Date(b.from_note_at).getTime() - new Date(a.from_note_at).getTime();
    });

    trajectory_counts = {
      on_track: enriched.filter((c: any) => c.latest_trajectory === "on_track").length,
      wobbling: enriched.filter((c: any) => c.latest_trajectory === "wobbling").length,
      at_risk:  enriched.filter((c: any) => c.latest_trajectory === "at_risk").length,
      // R15 (Mike): separate "stale" from "unset". A client with no note
      // ever ≠ one whose chip went stale. Both surface in Cohort but with
      // different copy ("Not rated yet" vs "Last assessed 8w ago").
      stale:    enriched.filter((c: any) =>
        isPaid(c.tier) && c.trajectory_is_stale
      ).length,
      unset:    enriched.filter((c: any) =>
        isPaid(c.tier) && !c.latest_trajectory && !c.trajectory_is_stale
      ).length,
    };
  }
  const open_commitments_truncated = open_commitments.slice(0, 25);

  // ---- Trajectory hypothesis per paid client (R7 P0) --------------------
  // R7 (hands-off coach audit): ClientDeepDive renders weight + lift charts
  // but no plain-English narrative ("Dana plateaued 3w", "Marc is regressing").
  // Coach had to interpret raw lines themselves. Compute a server-side
  // hypothesis so the SPA can render one sentence instead of asking the
  // coach to do the eyeballing.
  //
  // Per paid (tier='group') active client over the last 21d vs prior 21d:
  //   weight_delta_3w  : rolling weight average delta, signed lbs
  //   e1RM_slope_3w    : up | flat | down | unknown across tracked compound lifts
  //   adherence_3w     : % of prescribed workouts logged in the last 21d
  //   last_checkin_at  : most recent weekly_check_in.submitted_at
  //   hypothesis       : { label, rationale }
  //
  // Cost-cap: three bulk queries scoped to paid client ids only (weight 42d,
  // workout_logs 21d, client_macros current). Re-uses workout_sessions
  // already in scope where possible. No per-client roundtrips.
  if (paidClientIds.length > 0) {
    const twentyOneDaysMs = 21 * 86400_000;
    const fortyTwoDaysAgoIso = new Date(Date.now() - 42 * 86400_000).toISOString().slice(0, 10);
    const twentyOneDaysAgoIso = new Date(Date.now() - twentyOneDaysMs).toISOString();
    const nowMsHyp = Date.now();

    const [weight42Res, logs21Rows, macrosCurRes, sessions42Res] = await Promise.all([
      // 42d of weight rows for paid clients only. Reads the same weight_trend
      // table we already touch for the 7d snapshot, just a wider window.
      supabase
        .from("weight_trend")
        .select("client_id, date, weight_lbs")
        .in("client_id", paidClientIds)
        .gte("date", fortyTwoDaysAgoIso)
        .order("date", { ascending: true }),
      // 21d of workout_logs for paid clients. Used for e1RM slope across the
      // tracked compound lifts (squat / bench / deadlift / OHP variants).
      // Chunked so a large roster's per-set rows can't hit the PostgREST 1000-
      // row cap and silently truncate the lift trend for clients past the limit.
      chunkedByClient(paidClientIds, (chunk) => supabase
        .from("workout_logs")
        .select("client_id, exercise_name, weight_lbs, reps, created_at")
        .in("client_id", chunk)
        .gte("created_at", twentyOneDaysAgoIso)
        .eq("completed", true)
        .not("weight_lbs", "is", null)
        .order("created_at", { ascending: true })),
      // Current macro target row per paid client, for goal_kind direction.
      supabase
        .from("client_macros")
        .select("client_id, goal_kind, is_current")
        .in("client_id", paidClientIds)
        .eq("is_current", true),
      // Prescribed + completed workout_sessions over the last 42d for adherence.
      // 42d covers any client whose cycle spans the 21d window.
      supabase
        .from("workout_sessions")
        .select("client_id, scheduled_for, completed_at")
        .in("client_id", paidClientIds)
        .gte("scheduled_for", fortyTwoDaysAgoIso),
    ]);

    const weightsByClient = new Map<string, Array<{ date: string; lbs: number }>>();
    (weight42Res.data ?? []).forEach((w: any) => {
      if (w.weight_lbs == null) return;
      const arr = weightsByClient.get(w.client_id) ?? [];
      arr.push({ date: w.date, lbs: Number(w.weight_lbs) });
      weightsByClient.set(w.client_id, arr);
    });

    const logsByClient = new Map<string, any[]>();
    (logs21Rows ?? []).forEach((l: any) => {
      const arr = logsByClient.get(l.client_id) ?? [];
      arr.push(l);
      logsByClient.set(l.client_id, arr);
    });

    const goalByClient = new Map<string, string>();
    (macrosCurRes.data ?? []).forEach((m: any) => {
      if (m.goal_kind) goalByClient.set(m.client_id, String(m.goal_kind));
    });

    const sessionsByClient = new Map<string, any[]>();
    (sessions42Res.data ?? []).forEach((s: any) => {
      const arr = sessionsByClient.get(s.client_id) ?? [];
      arr.push(s);
      sessionsByClient.set(s.client_id, arr);
    });

    // Latest weekly check-in submitted_at per client. Re-uses weeklyByClient
    // already built above (top 12 ordered desc), so no extra fetch.
    const latestCheckinByClient = new Map<string, string>();
    Object.entries(weeklyByClient).forEach(([cid, arr]) => {
      if (Array.isArray(arr) && arr.length > 0 && arr[0]?.submitted_at) {
        latestCheckinByClient.set(cid, arr[0].submitted_at);
      }
    });

    // Compound lift name matching. Keep it loose (substring) so "Back Squat"
    // and "Barbell Back Squat" both count under "squat". We bucket by lift
    // family, take each session's top set e1RM, then check trend per family.
    const COMPOUND_PATTERNS: Array<{ family: string; needles: string[] }> = [
      { family: "squat",    needles: ["squat"] },
      { family: "bench",    needles: ["bench press", "bench"] },
      { family: "deadlift", needles: ["deadlift"] },
      { family: "ohp",      needles: ["overhead press", "ohp", "shoulder press", "military press"] },
    ];
    function compoundFamily(name: string): string | null {
      const lower = (name || "").toLowerCase();
      for (const c of COMPOUND_PATTERNS) {
        if (c.needles.some((n) => lower.includes(n))) return c.family;
      }
      return null;
    }
    // Epley e1RM = weight * (1 + reps / 30). Cap reps at 10, anything higher
    // is a conditioning set, not a strength signal.
    function e1rm(weight: number, reps: number): number | null {
      if (!Number.isFinite(weight) || !Number.isFinite(reps) || weight <= 0 || reps <= 0) return null;
      const r = Math.min(reps, 10);
      return weight * (1 + r / 30);
    }

    // Average a numeric array, null if empty.
    function avg(nums: number[]): number | null {
      if (!nums.length) return null;
      return nums.reduce((a, b) => a + b, 0) / nums.length;
    }

    enriched.forEach((c: any) => {
      if (!isPaid(c.tier) || c.status !== "active") {
        c.trajectory_hypothesis = null;
        return;
      }

      // ---- weight_delta_3w ---------------------------------------------
      const wRows = (weightsByClient.get(c.id) ?? []).slice();
      // Split into recent 21d and prior 21d windows by date.
      const recentCutoffMs = nowMsHyp - twentyOneDaysMs;
      const priorCutoffMs  = nowMsHyp - 2 * twentyOneDaysMs;
      const recentW: number[] = [];
      const priorW: number[]  = [];
      wRows.forEach((w) => {
        const t = new Date(w.date).getTime();
        if (t >= recentCutoffMs) recentW.push(w.lbs);
        else if (t >= priorCutoffMs) priorW.push(w.lbs);
      });
      const recentAvg = avg(recentW);
      const priorAvg  = avg(priorW);
      // Require at least 3 readings in each window to call it a delta.
      const weight_delta_3w = (recentW.length >= 3 && priorW.length >= 3 && recentAvg !== null && priorAvg !== null)
        ? Math.round((recentAvg - priorAvg) * 10) / 10
        : null;

      // ---- e1RM_slope_3w ----------------------------------------------
      // For each compound family the client logged, compute the slope of
      // session-top-set e1RM over the 21d window. Aggregate family-level
      // directions into a single chip: any up + no down = up, any down +
      // no up = down, mixed or all flat = flat, no data = unknown.
      const familyTops: Record<string, Array<{ t: number; e: number }>> = {};
      (logsByClient.get(c.id) ?? []).forEach((l: any) => {
        const fam = compoundFamily(l.exercise_name);
        if (!fam) return;
        const e = e1rm(Number(l.weight_lbs), Number(l.reps ?? 0));
        if (e === null) return;
        const t = new Date(l.created_at).getTime();
        const arr = familyTops[fam] || (familyTops[fam] = []);
        arr.push({ t, e });
      });
      let upCount = 0, downCount = 0, flatCount = 0;
      Object.values(familyTops).forEach((points) => {
        // Need at least two data points to call a direction.
        if (points.length < 2) return;
        points.sort((a, b) => a.t - b.t);
        // First-third vs last-third avg, more robust than first/last point.
        const third = Math.max(1, Math.floor(points.length / 3));
        const head = points.slice(0, third).map((p) => p.e);
        const tail = points.slice(-third).map((p) => p.e);
        const headAvg = avg(head) ?? 0;
        const tailAvg = avg(tail) ?? 0;
        // 2% noise band so tiny wiggle doesn't read as a real direction.
        const band = headAvg * 0.02;
        if (tailAvg > headAvg + band) upCount++;
        else if (tailAvg < headAvg - band) downCount++;
        else flatCount++;
      });
      let e1RM_slope_3w: "up" | "flat" | "down" | "unknown" = "unknown";
      if (upCount === 0 && downCount === 0 && flatCount === 0) e1RM_slope_3w = "unknown";
      else if (upCount > 0 && downCount === 0) e1RM_slope_3w = "up";
      else if (downCount > 0 && upCount === 0) e1RM_slope_3w = "down";
      else e1RM_slope_3w = "flat";

      // ---- adherence_3w -----------------------------------------------
      // # logged sessions in the last 21d divided by # prescribed sessions
      // scheduled in the last 21d. Honest empty state (null) if there were
      // no prescribed sessions in that window, ie. the program hadn't been
      // assigned yet, treating that as 0% would be misleading.
      const sess = sessionsByClient.get(c.id) ?? [];
      let prescribed21 = 0;
      let completed21 = 0;
      sess.forEach((s: any) => {
        if (!s.scheduled_for) return;
        const t = new Date(s.scheduled_for).getTime();
        if (t < recentCutoffMs) return;
        if (t > nowMsHyp) return; // future-dated sessions don't count yet
        prescribed21 += 1;
        if (s.completed_at) completed21 += 1;
      });
      const adherence_3w = prescribed21 > 0 ? Math.round((completed21 / prescribed21) * 100) : null;

      // ---- last_checkin_at --------------------------------------------
      const last_checkin_at = latestCheckinByClient.get(c.id) ?? null;

      // ---- hypothesis -------------------------------------------------
      // Direction the goal "wants" weight to move.
      // cut + aggressive_cut: down good. lean_gain + aggressive_gain: up good.
      // recomp + maintain: flat good. Unknown goal: treat flat as neutral.
      const goal = goalByClient.get(c.id) ?? null;
      const goalDir: "down" | "up" | "flat" | "unknown" = (() => {
        if (goal === "cut" || goal === "aggressive_cut") return "down";
        if (goal === "lean_gain" || goal === "aggressive_gain") return "up";
        if (goal === "recomp" || goal === "maintain") return "flat";
        return "unknown";
      })();

      // Insufficient-data gate: <14d of weight history OR <3 workout logs
      // total. (14d = both windows present-ish, 3 logs = minimum for any
      // lift trend at all.)
      const weightDays = wRows.length;
      const workoutLogsCount = (logsByClient.get(c.id) ?? []).length;
      const insufficient = weightDays < 14 && workoutLogsCount < 3;

      let label: string;
      let rationale: string;

      if (insufficient) {
        label = "insufficient_data";
        rationale = "not enough signal yet.";
      } else if (adherence_3w !== null && adherence_3w < 50) {
        label = "noncompliant";
        rationale = "logging below 50%. trajectory unclear until they re-engage.";
      } else {
        // Direction agreement check. Weight delta direction:
        const wDir: "down" | "up" | "flat" | "unknown" =
          weight_delta_3w === null ? "unknown"
          : weight_delta_3w >= 0.5  ? "up"
          : weight_delta_3w <= -0.5 ? "down"
          : "flat";

        const liftDir = e1RM_slope_3w;
        const adhOk = adherence_3w === null ? true : adherence_3w >= 70;

        // stalled: weight flat + lifts flat + adherence on track
        const isStalled = wDir === "flat" && liftDir === "flat" && adhOk;
        // progressing: both signals match goal direction (lifts trending up
        // counts as "good" for any non-cut goal; for cuts we still expect
        // lifts to hold, so up or flat is good and down is bad).
        const weightMatchesGoal =
          goalDir === "unknown" ? false : wDir === goalDir;
        const liftsGoodForGoal =
          goalDir === "down" ? (liftDir === "up" || liftDir === "flat")
          : goalDir === "up" ? (liftDir === "up")
          : goalDir === "flat" ? (liftDir === "up" || liftDir === "flat")
          : false;
        const weightWrongForGoal =
          goalDir === "down" ? wDir === "up"
          : goalDir === "up" ? wDir === "down"
          : false;
        const liftsBadForGoal = liftDir === "down";

        if (isStalled) {
          label = "stalled";
          rationale = "weight flat, lifts flat, logging on track. needs a stimulus change (volume bump or macro nudge).";
        } else if (weightMatchesGoal && liftsGoodForGoal) {
          label = "progressing";
          rationale = "weight + lifts both moving the right way.";
        } else if (weightWrongForGoal && liftsBadForGoal) {
          label = "regressing";
          rationale = "trend reversed last 3 weeks. likely needs check-in conversation.";
        } else {
          // Fallthrough: mixed signal, not a confident label. Treat as
          // stalled-ish if adherence is fine, otherwise insufficient.
          if (adhOk) {
            label = "stalled";
            rationale = "weight flat, lifts flat, logging on track. needs a stimulus change (volume bump or macro nudge).";
          } else {
            label = "insufficient_data";
            rationale = "not enough signal yet.";
          }
        }
      }

      c.trajectory_hypothesis = {
        label,
        rationale,
        weight_delta_3w,
        e1RM_slope_3w,
        adherence_3w,
        last_checkin_at,
      };
    });
  } else {
    // No paid clients in this cohort, free-tier rows get null.
    enriched.forEach((c: any) => {
      c.trajectory_hypothesis = null;
    });
  }

  // ---- Sales-call analytics (R12) ---------------------------------------
  // Pulls all discovery + upsell meeting notes for this coach in the last
  // 90 days and computes the close-motion metrics that the build can
  // finally answer now that R10b is shipping outcome + objections data.
  let sales_call_metrics: any = null;
  if (!meeting_notes_unavailable) {
    const ninetyDaysIso = new Date(Date.now() - 90 * 86400_000).toISOString();
    const { data: salesNotes } = await supabase
      .from("meeting_notes")
      .select("id, kind, outcome, objections, price_quoted_cents, follow_up_at, created_at, lead_id, client_id, booking_id")
      .eq("coach_id", coach.id)
      .in("kind", ["discovery", "upsell_call"])
      .gte("created_at", ninetyDaysIso)
      .order("created_at", { ascending: false });

    const notes = salesNotes ?? [];
    const total = notes.length;
    const byOutcome: Record<string, number> = {
      booked_next: 0, closed_won: 0, closed_lost: 0, no_show: 0, rescheduled: 0, unset: 0,
    };
    const objectionMix: Record<string, number> = {};
    let priceSum = 0;
    let priceN = 0;
    let followUpsSet = 0;
    let followUpsFuture = 0;
    let followUpsOverdue = 0;
    const overdueFollowUps: any[] = [];
    const nowMs = Date.now();

    // R16 (Jordan): an "overdue follow-up" is one where follow_up_at is
    // in the past AND no newer note exists for that lead. If the coach
    // had a later conversation, the older follow-up date is implicitly
    // resolved. Pre-compute "latest note per lead" for that check.
    const latestNoteByLead = new Map<string, number>();
    notes.forEach((n: any) => {
      if (!n.lead_id) return;
      const t = new Date(n.created_at).getTime();
      const cur = latestNoteByLead.get(n.lead_id) ?? 0;
      if (t > cur) latestNoteByLead.set(n.lead_id, t);
    });

    notes.forEach((n: any) => {
      const key = n.outcome ?? "unset";
      byOutcome[key] = (byOutcome[key] || 0) + 1;
      (n.objections ?? []).forEach((o: string) => { objectionMix[o] = (objectionMix[o] || 0) + 1; });
      if (Number.isFinite(n.price_quoted_cents)) {
        priceSum += n.price_quoted_cents;
        priceN += 1;
      }
      if (n.follow_up_at) {
        followUpsSet += 1;
        const fuMs = new Date(n.follow_up_at).getTime();
        if (fuMs > nowMs) {
          followUpsFuture += 1;
        } else {
          // Past follow-up, is it overdue (no newer note)?
          const noteMs = new Date(n.created_at).getTime();
          const latestForLead = n.lead_id ? (latestNoteByLead.get(n.lead_id) ?? noteMs) : noteMs;
          if (latestForLead <= noteMs) {
            followUpsOverdue += 1;
            overdueFollowUps.push({
              note_id: n.id, booking_id: n.booking_id, lead_id: n.lead_id, client_id: n.client_id,
              follow_up_at: n.follow_up_at, kind: n.kind,
            });
          }
        }
      }
    });
    // Close rate: closed_won / (closed_won + closed_lost). Excludes unset
    // and no-show so an unanswered notebook doesn't drag the number down.
    const denom = byOutcome.closed_won + byOutcome.closed_lost;
    const close_rate_pct = denom > 0 ? Math.round((byOutcome.closed_won / denom) * 100) : null;

    // Discovery vs upsell breakdown
    const splitByKind = (kind: string) => {
      const subset = notes.filter((n: any) => n.kind === kind);
      const won = subset.filter((n: any) => n.outcome === "closed_won").length;
      const lost = subset.filter((n: any) => n.outcome === "closed_lost").length;
      const rate = (won + lost) > 0 ? Math.round((won / (won + lost)) * 100) : null;
      return { total: subset.length, won, lost, close_rate_pct: rate };
    };

    // R15 (Jordan): per-kind objection mix so a coach can tell whether
    // price kills discovery or upsell, not both pooled.
    const objMixByKind: Record<string, Record<string, number>> = { discovery: {}, upsell_call: {} };
    notes.forEach((n: any) => {
      const bucket = objMixByKind[n.kind];
      if (!bucket) return;
      (n.objections ?? []).forEach((o: string) => { bucket[o] = (bucket[o] || 0) + 1; });
    });

    // R15 (Jordan): outcome-logged rate so the close-rate denominator
    // is honest. If the rate drops, the close rate is suspect, the coach
    // sees it themselves rather than gaming the metric by silence.
    const outcomeLoggedRatePct = total > 0
      ? Math.round(((total - byOutcome.unset) / total) * 100)
      : null;

    sales_call_metrics = {
      total_calls: total,
      by_outcome: byOutcome,
      close_rate_pct,
      outcome_logged_rate_pct: outcomeLoggedRatePct,
      avg_price_cents: priceN > 0 ? Math.round(priceSum / priceN) : null,
      objection_mix: objectionMix,
      objection_mix_by_kind: objMixByKind,
      follow_ups: { set: followUpsSet, future: followUpsFuture, overdue: followUpsOverdue, overdue_list: overdueFollowUps.slice(0, 10) },
      by_kind: {
        discovery:   splitByKind("discovery"),
        upsell_call: splitByKind("upsell_call"),
      },
      window_days: 90,
    };
  }

  // ---- Lead funnel KPIs --------------------------------------------------
  const leadStats: any = {
    total: leads?.length ?? 0,
    by_status: { new: 0, contacted: 0, qualified: 0, booked: 0, closed_won: 0, closed_lost: 0, cold: 0 },
  };
  (leads ?? []).forEach((l: any) => { leadStats.by_status[l.status] = (leadStats.by_status[l.status] || 0) + 1; });

  // ---- Pending + recently-applied program generations (review/revise queue) -------------
  // R9 fix: with R7's auto-apply flip, weekly_review programs land as
  // status='applied'. The Recently Applied queue header in the SPA promises
  // a Revise affordance on those, surface them here too. Window: last 7 days
  // of applied weekly_review rows, plus all current pending_review rows.
  const sevenDaysAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data: pendingPrograms } = await supabase
    .from("program_generations")
    .select(`
      id, client_id, trigger, coach_summary, status, applied_at, created_at,
      client:client_id(name, preferred_name, tier)
    `)
    .or(`status.eq.pending_review,and(status.eq.applied,trigger.eq.weekly_review,applied_at.gte.${sevenDaysAgoIso})`)
    .order("created_at", { ascending: false })
    .limit(50);

  // ---- Outreach queue: clients + leads the coach should personally DM ----
  // Three buckets:
  //   1. stale_paid:        active paid client with no activity in 7+ days
  //   2. new_client_checkin: paid client 14-45 days in, low adherence
  //   3. cold_lead:         qualified lead with no booking 7+ days
  // Filtered to clients owned by THIS coach (the coach is the one DMing them).
  // Suppresses cases where a coach-initiated outreach happened in the last 7 days.
  const sevenDaysAgo  = new Date(Date.now() - 7  * 86400_000).toISOString();
  const fourteenDaysAgo = new Date(Date.now() - 14 * 86400_000).toISOString();
  const fortyFiveDaysAgo = new Date(Date.now() - 45 * 86400_000).toISOString();

  const { data: recentOutreach } = await supabase
    .from("outreach_log")
    .select("client_id, lead_id, created_at")
    .eq("coach_id", coach.id)
    .gte("created_at", sevenDaysAgo)
    .limit(2000);
  const recentlyContacted = new Set<string>();
  (recentOutreach ?? []).forEach((r: any) => {
    if (r.client_id) recentlyContacted.add(`c:${r.client_id}`);
    if (r.lead_id)   recentlyContacted.add(`l:${r.lead_id}`);
  });

  // 1. stale_paid: enriched.last_activity_at older than 7d, status=active, tier=group
  // Use the already-computed enriched array.
  const stalePaid = enriched.filter((c: any) => {
    if (c.status !== "active") return false;
    if (!isPaid(c.tier)) return false;
    // Coach scope: real coaches co-run all clients; demo stays scoped to its own.
    const owned = coach.handle !== "demo" || c.coach_id === coach.id || c.assigned_coach_id === coach.id;
    if (!owned) return false;
    if (recentlyContacted.has(`c:${c.id}`)) return false;
    if (!c.last_activity_at) return true; // never logged anything = stale
    return new Date(c.last_activity_at).getTime() < Date.now() - 7 * 86400_000;
  }).slice(0, 50);

  // 2. new_client_checkin: 14-45 days since tier_started_at, low adherence
  const newClientCheckin = enriched.filter((c: any) => {
    if (c.status !== "active") return false;
    if (!["group"].includes(c.tier)) return false;
    if (!c.tier_started_at) return false;
    const startMs = new Date(c.tier_started_at).getTime();
    const ageMs = Date.now() - startMs;
    if (ageMs < 14 * 86400_000 || ageMs > 45 * 86400_000) return false;
    if (recentlyContacted.has(`c:${c.id}`)) return false;
    // Light filter: include if adherence is under 70%
    const pct = c.adherence?.workout_adherence_pct ?? 0;
    return pct < 70;
  }).slice(0, 50);

  // 2b. paid_intent_hot: leads created by StartCheckoutModal pre-Stripe
  // (source = 'start_group_training_pre_stripe'). These are the HOTTEST
  // leads in the system, someone clicked through to pay and dropped an
  // email before Stripe Checkout. Zero age suppression, surface the
  // instant they exist. Excludes already-closed states. Newest first so
  // a coach following up can hit them while the intent is fresh. Cap at
  // 50 to keep the cohort response small.
  // R16 widened the source filter: also includes notify_when_live leads
  // from the new lightweight pre-Stripe "notify me when checkout opens"
  // path. Same surface, same one-click email-them-when-live workflow for
  // the coach.
  const PRE_STRIPE_SOURCES = ["start_group_training_pre_stripe", "notify_when_live", "start_checkout_modal"];
  const paidIntentHot = (leads ?? [])
    .filter((l: any) => PRE_STRIPE_SOURCES.includes(l.source))
    .filter((l: any) => !["closed_won", "closed_lost", "cold"].includes(l.status))
    .sort((a: any, b: any) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))
    .slice(0, 50);

  // 3. cold_lead: any uncontacted/stale lead that's not booked.
  // R30z3 (final scoring P0): the 7d created_at gate hid fresh status='new'
  // leads, the exact bug R30z thought it fixed by adding 'new' to the
  // allowed statuses. Now: status='new' AND last_contacted_at IS NULL =
  // STRIKE-WHILE-HOT, surface immediately. status='qualified' / 'contacted'
  // still keep the 7d staleness gate (those are warm leads we already
  // engaged with).
  const coldLeadIds = (leads ?? [])
    .filter((l: any) => ["new","qualified","contacted"].includes(l.status))
    .filter((l: any) => {
      if (recentlyContacted.has(`l:${l.id}`)) return false;
      if (l.status === "new" && !l.last_contacted_at) return true; // strike while hot
      if (!l.last_contacted_at && l.created_at < sevenDaysAgo) return true;
      if (l.last_contacted_at && new Date(l.last_contacted_at).getTime() < Date.now() - 7 * 86400_000) return true;
      return false;
    })
    .map((l: any) => l.id);
  // Suppress those that have a future booking
  const { data: futureBookings } = coldLeadIds.length
    ? await supabase.from("bookings")
        .select("lead_id")
        .in("lead_id", coldLeadIds)
        .in("status", ["scheduled","confirmed","reminded","rescheduled"])
        .gte("scheduled_for", new Date().toISOString())
    : { data: [] };
  const haveBooking = new Set((futureBookings ?? []).map((b: any) => b.lead_id));
  const coldLeads = (leads ?? [])
    .filter((l: any) => coldLeadIds.includes(l.id) && !haveBooking.has(l.id))
    .slice(0, 50);

  // 4. free_upsell_ready (Loop R5, Mike): free-tier clients past 90 days
  // who are *actually engaged*. R5 review (Mike): tightened filter, a
  // client who logged one workout in month two and vanished is not warm.
  // Pitching them feels desperate and the bucket stops being trustworthy.
  //
  // Gate: tenure ≥ 90d + status active + last activity within 14d +
  //       check-ins ≥ 8 over tenure (~2/mo) + not recently contacted +
  //       not dismissed by the coach.
  const ninetyDaysMs = 90 * 86400_000;
  const fourteenDaysMs = 14 * 86400_000;
  const nowMs = Date.now();
  const freeUpsellReady = enriched.filter((c: any) => {
    if (c.tier !== "free") return false;
    if (c.status !== "active") return false;
    if (!c.created_at) return false;
    const tenureMs = nowMs - new Date(c.created_at).getTime();
    if (tenureMs < ninetyDaysMs) return false;
    if (recentlyContacted.has(`c:${c.id}`)) return false;
    if (c.free_upsell_dismissed_until && new Date(c.free_upsell_dismissed_until).getTime() > nowMs) return false;
    // Recency: must have logged something inside 14 days.
    if (!c.last_activity_at) return false;
    if (nowMs - new Date(c.last_activity_at).getTime() > fourteenDaysMs) return false;
    // Volume: ~2 check-ins/month minimum. Adherence row carries the count.
    const checkins = c.adherence?.days_checked_in ?? 0;
    if (checkins < 8) return false;
    return true;
  }).slice(0, 50);

  const outreach_queue = {
    paid_intent_hot: paidIntentHot,
    stale_paid: stalePaid,
    new_client_checkin: newClientCheckin,
    cold_lead: coldLeads,
    free_upsell_ready: freeUpsellReady,
    total: paidIntentHot.length + stalePaid.length + newClientCheckin.length + coldLeads.length + freeUpsellReady.length,
  };

  // ---- Funnel analytics (last 30 days) --------------------------------------
  // Count unique leads who reached each stage. Lead_events stores the trail.
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400_000).toISOString();
  const { data: funnelEvents } = await supabase
    .from("lead_events")
    .select("lead_id, kind, created_at")
    .gte("created_at", thirtyDaysAgo)
    .order("created_at", { ascending: false })
    .limit(5000);

  const stages: Record<string, Set<string>> = {
    created: new Set(),
    qualifier_started: new Set(),
    qualifier_completed: new Set(),
    booked: new Set(),
    attended: new Set(),
    purchased: new Set(),
  };
  (funnelEvents ?? []).forEach((e: any) => {
    if (stages[e.kind] && e.lead_id) stages[e.kind].add(e.lead_id);
  });

  const pct = (a: number, b: number) => b > 0 ? Math.round((a / b) * 100) : 0;
  const funnel_metrics = {
    window: "last_30_days",
    counts: {
      created: stages.created.size,
      qualifier_started: stages.qualifier_started.size,
      qualifier_completed: stages.qualifier_completed.size,
      booked: stages.booked.size,
      attended: stages.attended.size,
      purchased: stages.purchased.size,
    },
    conversion: {
      created_to_started: pct(stages.qualifier_started.size, stages.created.size),
      started_to_completed: pct(stages.qualifier_completed.size, stages.qualifier_started.size),
      completed_to_booked: pct(stages.booked.size, stages.qualifier_completed.size),
      booked_to_attended: pct(stages.attended.size, stages.booked.size),
      attended_to_purchased: pct(stages.purchased.size, stages.attended.size),
      end_to_end: pct(stages.purchased.size, stages.created.size),
    },
  };

  // ---- Template performance analytics ---------------------------------------
  // Aggregate outreach_log by template_slug for THIS coach in the last 90 days.
  // Counts sent + replied. Coach uses this to kill underperforming templates.
  const ninetyDaysAgo = new Date(Date.now() - 90 * 86400_000).toISOString();
  const { data: rawOutreach } = await supabase
    .from("outreach_log")
    .select("template_slug, channel, reason, outcome, created_at")
    .eq("coach_id", coach.id)
    .gte("created_at", ninetyDaysAgo)
    .limit(5000);

  // ---- Coach notifications (R2 P0-3) ------------------------------------
  // Last 30 unread notifications for this coach. The bell on the coach
  // header reads from this array. Tolerant of the column not existing on
  // a fresh environment.
  let coachNotifications: any[] = [];
  try {
    const { data: notes, error: notesErr } = await supabase
      .from("notifications")
      .select("id, kind, title, body, link_path, client_id, created_at, read_at")
      .eq("coach_id", coach.id)
      .is("read_at", null)
      .order("created_at", { ascending: false })
      .limit(30);
    if (!notesErr) coachNotifications = notes ?? [];
  } catch (_) { /* notifications table may not exist on fresh env */ }

  const templateStatsMap: Record<string, any> = {};
  (rawOutreach ?? []).forEach((r: any) => {
    if (!r.template_slug) return;
    const key = r.template_slug;
    if (!templateStatsMap[key]) {
      templateStatsMap[key] = {
        template_slug: key,
        channel: r.channel,
        reason: r.reason,
        sent: 0,
        replied: 0,
      };
    }
    templateStatsMap[key].sent += 1;
    if (r.outcome === "replied" || r.outcome === "booked") templateStatsMap[key].replied += 1;
  });
  const template_stats = Object.values(templateStatsMap).map((s: any) => ({
    ...s,
    reply_rate: s.sent > 0 ? Math.round((s.replied / s.sent) * 100) : 0,
  })).sort((a: any, b: any) => b.sent - a.sent);

  // ---- Coach program templates (Section 1A) -----------------------------
  // RLS blocks anon-role SELECT on programs, so CoachPrograms' direct
  // PostgREST read returns empty even when seeded templates exist in prod.
  // Service-role fetch here, surfaced as data.coach_templates so the SPA
  // can prefer this over the PostgREST fallback.
  let coach_templates: any[] = [];
  try {
    // R30z (Friday-demo): programs table has no updated_at column; using
    // created_at instead. Previous version silently returned 0 templates
    // for ALL coaches because the column-not-found error fell into the
    // catch. Now CoachPrograms actually sees the seeded templates.
    // P1-27: shared cohort. Jacob and Nuno co-run one program library, so a
    // real coach sees ALL templates (the seeded starter library + either
    // coach's builds), consistent with program-template-push letting any real
    // coach push any template. The demo coach stays scoped to its own sandbox.
    let tplQ = supabase
      .from("programs")
      .select("id, name, description, program_type, est_weeks, tags, sessions_per_week, time_per_session, equipment, nutrition_approach, non_negotiables, weeks, created_at, coach_id")
      .eq("is_template", true)
      .order("created_at", { ascending: false });
    if (coach.handle === "demo") tplQ = tplQ.eq("coach_id", coach.id);
    const { data: tplRows, error: tplErr } = await tplQ;
    if (tplErr) console.warn("coach_templates_query_failed", tplErr);
    if (!tplErr) coach_templates = tplRows ?? [];
  } catch (e) { console.warn("coach_templates_threw", e); }

  // ---- Active program per client (Section 1C) ---------------------------
  // For each paid client, find the latest non-template, status=active
  // program assigned to them (ordered by assigned_at desc). Surfaces in the
  // "Clients on programs" panel as their current program.
  let activeProgramByClient: Record<string, any> = {};
  if (paidClientIds.length > 0) {
    try {
      const { data: apRows, error: apErr } = await supabase
        .from("programs")
        .select("id, client_id, name, program_type, est_weeks, assigned_at, parent_program_id, updated_at")
        .eq("is_template", false)
        .eq("status", "active")
        .in("client_id", paidClientIds)
        .order("assigned_at", { ascending: false });
      if (!apErr) {
        (apRows ?? []).forEach((p: any) => {
          if (!activeProgramByClient[p.client_id]) activeProgramByClient[p.client_id] = p;
        });
      }
    } catch (_) { /* programs table may not exist on fresh env */ }
  }
  enriched.forEach((c: any) => {
    c.active_program = activeProgramByClient[c.id] ?? null;
  });

  // ---- Pending macro adjustments (R2 P0-5 fallback) ---------------------
  // RLS on macro_adjustments / client_macros may block the anon-key direct
  // PostgREST read CoachMacros uses. Surface a coach-scoped fallback here
  // via the service role so the queue isn't silently empty if RLS is tight.
  let pending_macro_adjustments: any[] = [];
  if (clientIds.length > 0) {
    // R5 P0-3 (Lena, 110 clients): the approval gate must NEVER silently drop
    // a client. The old single query ordered by ran_at DESC and capped at 100
    // BEFORE the pending filter, so on a 110+ client Sunday run a genuinely
    // pending approval at row 101+ vanished from the queue. Split it: (a) every
    // pending row uncapped (the gate), (b) the recently auto-applied tail
    // capped at 100 (informational only).
    const baseCols = "id, client_id, ran_at, adherence_pct, decision, kcal_delta, protein_g_delta, carbs_g_delta, fat_g_delta, notes, new_macros_id, client:client_id(preferred_name,name,assigned_coach_id)";
    // Real coaches (Jacob, Nuno) co-run the cohort and see EVERY client's macro
    // queue (mirrors the broadened roster). The demo coach stays scoped to its
    // own seeded clients.
    const scoped = (r: any) => !!r.new_macros &&
      (coach.handle !== "demo" || !(r.client?.assigned_coach_id && r.client.assigned_coach_id !== coach.id));
    const byId = new Map<string, any>();
    try {
      // (a) Pending, uncapped. The embedded !inner filter restricts to rows
      // whose staged client_macros row is still pending approval.
      const { data: pendRows } = await supabase
        .from("macro_adjustments")
        .select(`${baseCols}, new_macros:client_macros!new_macros_id!inner(target_kcal,target_protein_g,target_carbs_g,target_fat_g,pending_coach_approval)`)
        .in("client_id", clientIds)
        .eq("new_macros.pending_coach_approval", true)
        .order("ran_at", { ascending: false })
        .limit(1000);
      for (const r of (pendRows ?? [])) {
        if (r.new_macros?.pending_coach_approval !== true || !scoped(r)) continue;
        byId.set(r.id, { ...r, pending: true });
      }
    } catch (_) { /* table may not exist on a fresh env */ }
    try {
      // (b) Recently auto-applied tail (last 14 days, not rejected), capped.
      const cutoff = Date.now() - 14 * 86400_000;
      const { data: recentRows } = await supabase
        .from("macro_adjustments")
        .select(`${baseCols}, new_macros:client_macros!new_macros_id(target_kcal,target_protein_g,target_carbs_g,target_fat_g,pending_coach_approval)`)
        .in("client_id", clientIds)
        .order("ran_at", { ascending: false })
        .limit(100);
      for (const r of (recentRows ?? [])) {
        if (byId.has(r.id) || !scoped(r)) continue;
        const isPending = r.new_macros.pending_coach_approval === true;
        const isRecent = r.ran_at && new Date(r.ran_at).getTime() >= cutoff;
        const isRejected = typeof r.notes === "string" && r.notes.includes("[coach rejected]");
        if (isPending || (isRecent && !isRejected)) byId.set(r.id, { ...r, pending: isPending });
      }
    } catch (_) { /* table may not exist on a fresh env */ }
    pending_macro_adjustments = Array.from(byId.values())
      .sort((a: any, b: any) => new Date(b.ran_at || 0).getTime() - new Date(a.ran_at || 0).getTime());
  }

  // ---- Analytics dashboard (Tranche I, P0) ------------------------------
  // Dedicated payload for the Analytics tab so the SPA doesn't have to
  // re-derive funnel/cohort numbers from the raw arrays already returned.
  // Mirrors what the Today and Cohort panels already roll up, but framed
  // for an investor-style at-a-glance read.
  //
  // Funnel section uses the same 30d lead_events window above and folds
  // it into a four-stage view: leads → qualified → booked → won. The
  // existing funnel_metrics object keeps its six-stage granularity for
  // the Sales panel; this is the compressed read for executives.
  const leads_30d        = stages.created.size;
  const qualified_30d    = stages.qualifier_completed.size; // completed > started for "qualified" intent
  const booked_30d       = stages.booked.size;
  const won_30d          = stages.purchased.size;
  const conversion_pct   = leads_30d > 0 ? Math.round((won_30d / leads_30d) * 100) : 0;

  // Cohort KPIs, derived against the enriched cohort already in memory.
  // m1/m3 retention windows pick clients whose tier_started_at falls in
  // the 30-60d / 90-120d range respectively, then check whether they're
  // still status='active'. Falls back to created_at if tier_started_at
  // is null (free-tier signups before tier system was wired).
  const nowMsAnalytics = Date.now();
  const sinceMs = (days: number) => nowMsAnalytics - days * 86400_000;
  const startMsOf = (c: any) => {
    const t = c.tier_started_at ?? c.created_at;
    return t ? new Date(t).getTime() : null;
  };
  // m1 cohort: started between 60d ago and 30d ago (one full month tenure window)
  const m1_cohort = enriched.filter((c: any) => {
    const t = startMsOf(c);
    return t !== null && t <= sinceMs(30) && t > sinceMs(60);
  });
  const m1_still_active = m1_cohort.filter((c: any) => c.status === "active");
  // m3 cohort: started between 120d ago and 90d ago (three full months tenure window)
  const m3_cohort = enriched.filter((c: any) => {
    const t = startMsOf(c);
    return t !== null && t <= sinceMs(90) && t > sinceMs(120);
  });
  const m3_still_active = m3_cohort.filter((c: any) => c.status === "active");

  // churn_at_risk reuses the booking-gap alarm already computed on each
  // enriched row (gap > 1.5x median, ≥14d, ≥3 historical bookings). Reusing
  // the existing signal avoids two definitions of "at-risk" drifting apart.
  const churn_at_risk = enriched.filter((c: any) => c.booking_gap_alarm).length;

  const roster_total = enriched.length;
  const by_tier = {
    free:       enriched.filter((c: any) => c.tier === "free").length,
    group:      enriched.filter((c: any) => c.tier === "group").length,
  };

  // Revenue placeholder: founders_locked uses the existing is_founder flag;
  // active_paid is any active group client; MRR stays null until Stripe
  // wires real subscription state into the schema.
  const active_paid_count    = enriched.filter((c: any) => c.status === "active" && isPaid(c.tier)).length;
  const founders_locked_count = enriched.filter((c: any) => c.is_founder === true).length;

  // Macro engine, count adjustments in last 30 days from macro_adjustments.
  // Falls back to empty object if the table doesn't exist on a fresh env.
  // We separately count approved/rejected against the decision column and
  // average adherence_pct over the same window for a "macro engine health"
  // pulse number.
  let macro_engine = { adjustments_30d: 0, approved_30d: 0, rejected_30d: 0, avg_adherence_pct: null as number | null };
  try {
    const thirtyDaysAgoIsoMacro = new Date(Date.now() - 30 * 86400_000).toISOString();
    const { data: macroAdjRows, error: macroErr } = await supabase
      .from("macro_adjustments")
      .select("id, decision, adherence_pct, ran_at, client_id")
      .gte("ran_at", thirtyDaysAgoIsoMacro)
      .in("client_id", clientIds.length ? clientIds : ["00000000-0000-0000-0000-000000000000"]);
    if (!macroErr && macroAdjRows) {
      const adjustments_30d = macroAdjRows.length;
      const approved_30d = macroAdjRows.filter((r: any) => r.decision === "approved" || r.decision === "auto_approved").length;
      const rejected_30d = macroAdjRows.filter((r: any) => r.decision === "rejected").length;
      const adhVals = macroAdjRows.map((r: any) => r.adherence_pct).filter((v: any) => Number.isFinite(v));
      const avg_adherence_pct = adhVals.length > 0
        ? Math.round(adhVals.reduce((a: number, b: number) => a + b, 0) / adhVals.length)
        : null;
      macro_engine = { adjustments_30d, approved_30d, rejected_30d, avg_adherence_pct };
    }
  } catch (_) { /* macro_adjustments may not exist on fresh env */ }

  // Cohort wins, last 30 days of community posts tagged win/PR style.
  // Pulled from community_posts where post_type is in ('win','pr','milestone')
  // OR body matches a PR-keyword heuristic. Coaches see this as a slide-ready
  // tile of momentum from the cohort.
  let cohort_wins: any = { count_30d: 0, top_5_recent: [] };
  try {
    const thirtyDaysAgoIsoWins = new Date(Date.now() - 30 * 86400_000).toISOString();
    const { data: winRows, error: winErr } = await supabase
      .from("community_posts")
      .select("id, client_id, body, post_type, created_at, hidden, author_client:clients(preferred_name, name)")
      .in("post_type", ["win", "pr", "milestone", "transformation"])
      .gte("created_at", thirtyDaysAgoIsoWins)
      .eq("hidden", false)
      .order("created_at", { ascending: false })
      .limit(50);
    if (!winErr && winRows) {
      const visible = winRows.filter((w: any) => clientIds.includes(w.client_id));
      cohort_wins = {
        count_30d: visible.length,
        top_5_recent: visible.slice(0, 5).map((w: any) => ({
          client_preferred_name: w.author_client?.preferred_name ?? w.author_client?.name ?? "Member",
          win_kind: w.post_type,
          // Title is first 80 chars of body, community_posts has no separate title
          title: typeof w.body === "string" ? w.body.slice(0, 80) : "",
          posted_at: w.created_at,
        })),
      };
    }
  } catch (_) { /* community_posts schema may differ on fresh env */ }

  const analytics_dashboard = {
    funnel: {
      leads_30d,
      qualified_30d,
      booked_30d,
      won_30d,
      conversion_pct,
    },
    cohort_kpis: {
      roster_total,
      by_tier,
      // Honest empty state: if the cohort window is empty, return null instead
      // of 0% (which would imply "100% churned"). The SPA renders "no cohort yet"
      // for null and a percentage for a number.
      m1_retention_pct: m1_cohort.length > 0 ? Math.round((m1_still_active.length / m1_cohort.length) * 100) : null,
      m3_retention_pct: m3_cohort.length > 0 ? Math.round((m3_still_active.length / m3_cohort.length) * 100) : null,
      churn_at_risk,
    },
    revenue: {
      active_paid_count,
      founders_locked_count,
      // Stripe-wired MRR will replace this null once subscriptions land
      mrr_placeholder: null,
    },
    macro_engine,
    cohort_wins,
  };

  // ---- Program changes per client (Tranche I, P0) -----------------------
  // Per-paid-client last 4 weeks of program adjustments, derived from
  // program_update_weekly events. The events table stores meta as JSON
  // with kind + detail + diff payload; if it's missing, we return an
  // empty array on the client rather than fabricate fake history.
  // Attached as c.program_changes on each paid client in the enriched array.
  if (paidClientIds.length > 0) {
    try {
      const fourWeeksAgoIso = new Date(Date.now() - 28 * 86400_000).toISOString();
      // program_update_weekly is an event-style row keyed on client_id, week_of,
      // and a meta payload. If the table doesn't exist (42P01) we silently
      // skip and the SPA renders the empty-state copy.
      const { data: pgmRows, error: pgmErr } = await supabase
        .from("program_update_weekly")
        .select("client_id, week_of, kind, detail, source, diff, created_at")
        .in("client_id", paidClientIds)
        .gte("week_of", fourWeeksAgoIso)
        .order("week_of", { ascending: false });
      if (!pgmErr && pgmRows) {
        const byClient: Record<string, any[]> = {};
        pgmRows.forEach((r: any) => {
          const arr = byClient[r.client_id] || (byClient[r.client_id] = []);
          // Normalize the shape to what the SPA expects. Default kind to
          // 'unchanged' so a stray null doesn't blow up the renderer; source
          // defaults to 'auto' since the weekly cron writes most rows.
          arr.push({
            week_of: r.week_of,
            kind: r.kind ?? "unchanged",
            detail: r.detail ?? "",
            source: r.source ?? "auto",
            diff: r.diff ?? null,
          });
        });
        enriched.forEach((c: any) => {
          if (isPaid(c.tier)) {
            // Cap at 4 most recent weeks per client, the prompt explicitly
            // asked for "last 4 weeks" not "all of history."
            c.program_changes = (byClient[c.id] ?? []).slice(0, 4);
          } else {
            c.program_changes = [];
          }
        });
      } else {
        // Honest empty state for every paid client when the events table
        // isn't there yet. The SPA shows "no program-change history" text.
        enriched.forEach((c: any) => {
          c.program_changes = [];
        });
      }
    } catch (_) {
      enriched.forEach((c: any) => {
        c.program_changes = [];
      });
    }
  } else {
    enriched.forEach((c: any) => {
      c.program_changes = [];
    });
  }

  // ---- Inbound voice notes (Panel Loop R1 P0 #2) -----------------------
  // Last 14 days of client → coach voice notes addressed to this coach.
  // Surfaces in the Coach Today drawer with sender name + signed playback
  // URL. Tolerant of the from_client_id/to_coach_id columns not existing
  // on a fresh environment (pre-20260604030000 migration).
  let inbound_voice_notes: any[] = [];
  try {
    const fourteenDaysAgoIsoVn = new Date(Date.now() - 14 * 86400_000).toISOString();
    // Real coaches (Jacob, Nuno) co-run the cohort and see ALL inbound client
    // voice notes; demo stays scoped to notes addressed to it.
    let vq = supabase
      .from("coach_voice_notes")
      .select("id, from_client_id, audio_path, audio_mime, duration_sec, caption, transcript, created_at")
      .not("from_client_id", "is", null)
      .gte("created_at", fourteenDaysAgoIsoVn)
      .order("created_at", { ascending: false })
      .limit(20);
    if (coach.handle === "demo") vq = vq.eq("to_coach_id", coach.id);
    const { data: vnRows, error: vnErr } = await vq;
    if (!vnErr && vnRows && vnRows.length > 0) {
      const senderIds = Array.from(new Set(vnRows.map((r: any) => r.from_client_id).filter(Boolean)));
      const { data: senders } = senderIds.length
        ? await supabase.from("clients").select("id, name, preferred_name").in("id", senderIds)
        : { data: [] };
      const senderById = new Map((senders ?? []).map((s: any) => [s.id, s]));
      // Batch one storage call for the whole bucket instead of one createSignedUrl
      // per note. createSignedUrls returns results in the same order as the input
      // paths, so we zip back by index. Null-path notes get a null URL.
      const vnPaths = vnRows.map((r: any) => r.audio_path).filter(Boolean) as string[];
      const signedByPath = new Map<string, string>();
      if (vnPaths.length > 0) {
        const { data: signedList } = await supabase.storage.from("voice-notes").createSignedUrls(vnPaths, 3600);
        (signedList ?? []).forEach((s: any) => {
          if (s?.path && s?.signedUrl) signedByPath.set(s.path, s.signedUrl);
        });
      }
      inbound_voice_notes = vnRows.map((r: any) => {
        const sender = r.from_client_id ? senderById.get(r.from_client_id) : null;
        return {
          id: r.id,
          duration_sec: r.duration_sec,
          caption: r.caption,
          transcript: r.transcript ?? null,
          created_at: r.created_at,
          from_client_id: r.from_client_id,
          sender_name: sender?.name ?? null,
          sender_preferred_name: sender?.preferred_name ?? null,
          audio_path: r.audio_path,
          audio_mime: r.audio_mime,
          audio_url: r.audio_path ? (signedByPath.get(r.audio_path) ?? null) : null,
        };
      });
    }
  } catch (_) { /* columns may not exist on fresh env */ }

  // ---- Incoming weekly plans (Fix C) ------------------------------------
  // Last 7 days of weekly_plans rows from clients this coach can see, top
  // 20. Surfaces in the Coach Today drawer / Cohort surface so the coach
  // can read what clients said about the week before Monday morning.
  // Tolerant of the table not existing on environments where the
  // 20260604090000 migration hasn't run yet.
  let incoming_weekly_plans: any[] = [];
  try {
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86400_000).toISOString();
    const visibleClientIds = clientIds.length
      ? clientIds
      : ["00000000-0000-0000-0000-000000000000"];
    const { data: wpRows, error: wpErr } = await supabase
      .from("weekly_plans")
      .select("id, client_id, week_start, days_unavailable_training, days_diet_constraint, diet_notes, week_notes, created_at, updated_at, client:client_id(name, preferred_name)")
      .in("client_id", visibleClientIds)
      .gte("updated_at", sevenDaysAgoIso)
      .order("updated_at", { ascending: false })
      .limit(20);
    if (!wpErr && wpRows) {
      incoming_weekly_plans = wpRows.map((r: any) => ({
        id: r.id,
        client_id: r.client_id,
        client_name: r.client?.preferred_name ?? r.client?.name ?? null,
        week_start: r.week_start,
        days_unavailable_training: r.days_unavailable_training ?? [],
        days_diet_constraint: r.days_diet_constraint ?? [],
        diet_notes: r.diet_notes ?? null,
        week_notes: r.week_notes ?? null,
        created_at: r.created_at,
        updated_at: r.updated_at,
      }));
    }
  } catch (_) { /* weekly_plans may not exist on fresh env */ }

  // ---- Meeting notes (R2 P0 #1) ----------------------------------------
  // Last 48h of meeting notes for this coach. The SPA's MeetingNotesChip
  // reads data.meeting_notes and surfaces the most-recent ones with a
  // read/unread badge so a coach who finished a 10am call can see Fireflies
  // dropped the transcript by lunch without hunting for it.
  //
  // Tolerant of read_at column not existing on environments where the
  // 20260604040000_meeting_notes_coach_viewed_at migration hasn't run yet
  //, falls back to a SELECT without that column and sets read_at:null.
  let meeting_notes: any[] = [];
  if (!meeting_notes_unavailable) {
    try {
      const fortyEightHoursAgoIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      const baseSelect = "id, client_id, source, created_at, coach_viewed_at, client:client_id(name, preferred_name)";
      let { data: mnRows, error: mnErr } = await supabase
        .from("meeting_notes")
        .select(baseSelect)
        .eq("coach_id", coach.id)
        .gte("created_at", fortyEightHoursAgoIso)
        .order("created_at", { ascending: false })
        .limit(10);
      if (mnErr && (mnErr.code === "42703" || /column .* does not exist/i.test(mnErr.message ?? ""))) {
        // coach_viewed_at column missing, retry without it.
        const retry = await supabase
          .from("meeting_notes")
          .select("id, client_id, source, created_at, client:client_id(name, preferred_name)")
          .eq("coach_id", coach.id)
          .gte("created_at", fortyEightHoursAgoIso)
          .order("created_at", { ascending: false })
          .limit(10);
        mnRows = retry.data;
        mnErr = retry.error as any;
      }
      if (!mnErr && mnRows) {
        meeting_notes = mnRows.map((r: any) => ({
          id: r.id,
          client_id: r.client_id,
          client_name: r.client?.preferred_name ?? r.client?.name ?? null,
          source: r.source ?? "manual",
          created_at: r.created_at,
          read_at: r.coach_viewed_at ?? null,
        }));
      }
    } catch (_) { /* table may not exist on fresh env */ }
  }

  // R3 P0 fix: surface archetype_router_failed events so the coach Today
  // banner can list affected Group signups. Joins client_events to clients to
  // filter by coach ownership and pull display fields. Only unresolved events
  // (where the client still has archetype_id null) appear.
  let archetype_router_failures: any[] = [];
  try {
    const { data: events } = await supabase
      .from("client_events")
      .select("client_id, payload, created_at")
      .eq("kind", "archetype_router_failed")
      .order("created_at", { ascending: false })
      .limit(50);
    if (events && events.length > 0) {
      const ids = events.map((e: any) => e.client_id);
      const { data: cs } = await supabase
        .from("clients")
        .select("id, name, preferred_name, email, coach_id, archetype_id")
        .in("id", ids)
        .eq("coach_id", coach.id);
      const byId: Record<string, any> = {};
      (cs ?? []).forEach((c: any) => { byId[c.id] = c; });
      archetype_router_failures = events
        .map((e: any) => {
          const c = byId[e.client_id];
          if (!c) return null;
          if (c.archetype_id) return null;  // already resolved
          return {
            client_id: e.client_id,
            client_name: c.preferred_name || c.name,
            client_email: c.email,
            error: e.payload?.error || null,
            created_at: e.created_at,
          };
        })
        .filter(Boolean);
    }
  } catch (_) { /* client_events table may not exist on fresh envs */ }

  return json({
    coach,
    clients: enriched,
    archetype_router_failures,
    inbound_voice_notes,
    incoming_weekly_plans,
    meeting_notes,
    pending_reviews: pendingReviews ?? [],
    prs_this_week: prsThisWeek ?? [],
    community_queue: communityQueue ?? [],
    community_channels: communityChannels ?? [],
    // Churn surface: anyone who cancelled in the last 30 days.
    cancelled_recent: enriched.filter((c: any) =>
      c.status === "cancelled" &&
      (!c.tier_changed_at || new Date(c.tier_changed_at).getTime() >= Date.now() - 30 * 86400_000)
    ).map((c: any) => ({ id: c.id, name: c.name, preferred_name: c.preferred_name, email: c.email, tier: c.tier, tier_changed_at: c.tier_changed_at })),
    upcoming_sessions: upcomingSessions ?? [],
    messages: (recentMessages ?? []).slice(0, 300),
    dm_threads: dmThreads,
    leads: leads ?? [],
    bookings: bookings ?? [],
    pending_programs: pendingPrograms ?? [],
    pending_macro_adjustments,
    program_change_suggestions,
    pending_client_programs,
    coach_templates,
    notifications: coachNotifications,
    outreach_queue,
    template_stats,
    funnel_metrics,
    trajectory_counts,
    open_commitments: open_commitments_truncated,
    sales_call_metrics,
    analytics_dashboard,
    meeting_notes_unavailable,
    stats: {
      active_clients: activeCount,
      hit_yesterday: hitYesterdayCount,
      unread_messages: (recentMessages ?? []).filter((m: any) => m.to_coach_id === coach.id && !m.read_at).length,
      leads: leadStats,
      pending_programs: (pendingPrograms ?? []).length,
      outreach_pending: outreach_queue.total,
      paid_intent_hot_count: paidIntentHot.length,
      at_risk_clients: trajectory_counts.at_risk,
      wobbling_clients: trajectory_counts.wobbling,
      booking_gap_alarm_count,
      engagement_alarm_count,
    },
  }, 200);
  } catch (e) {
    console.error("me-cohort handler crash", e);
    return json({
      error: "me_cohort_handler_crash",
      message: String((e as any)?.message ?? e).slice(0, 500),
    }, 500);
  }
});

// P1-4 / P1-32: PostgREST caps a single response (default 1000 rows), so an
// unbounded `.in('client_id', allIds)` cohort scan silently truncates at roster
// scale and drops history for whichever clients fall past the cap. Fetch in
// per-client-id chunks small enough that no single chunk can hit the cap, then
// merge. `build(chunk)` returns a PostgREST query for that chunk.
async function chunkedByClient(
  ids: string[],
  build: (chunk: string[]) => any,
  size = 25,
): Promise<any[]> {
  // Build every chunk's query first, then run them in parallel. A serial
  // await-per-chunk loop made the wall-clock O(chunks); Promise.all collapses
  // it to O(1) round-trips. Per-chunk errors are still swallowed (warn + treat
  // as empty) and the flattened output preserves input chunk order.
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  const settled = await Promise.all(chunks.map((chunk) => build(chunk)));
  const out: any[] = [];
  for (const { data, error } of settled) {
    if (error) { console.warn("chunkedByClient_error", error.message); continue; }
    if (data) out.push(...data);
  }
  return out;
}

async function clientDeepDive(supabase: any, coachId: string, clientId: string, coachHandle?: string) {
  // Real coaches (Jacob, Nuno) co-run the business and can open ANY client.
  // The demo coach stays scoped to its own seeded sandbox.
  let q = supabase.from("clients").select("*").eq("id", clientId);
  if (coachHandle === "demo") q = q.eq("coach_id", coachId);
  const { data: client } = await q.maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);

  // Build the full client snapshot (similar to me-client but coach-scoped)
  // Section 2C: bound new fetches with 30-day food_logs + 200 workout_logs
  // + active client_macros for the deep-dive nutrition trend chart. food_logs
  // is the raw per-meal table; nutrition_daily already aggregates but the
  // chart needs daily kcal/protein vs a target so it gets the raw + macros.
  const thirtyDaysAgoIso = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const ninetyDaysAgoIso = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
  const [
    { data: cycles },
    { data: adherence },
    { data: checkins },
    { data: workouts },
    { data: nutrition },
    { data: water },
    { data: steps },
    { data: weight },
    { data: measurements },
    { data: photos },
    { data: prs },
    { data: consents },
    { data: credits },
    weeklyRes,
    foodLogsRes,
    macrosRes,
    workoutLogsRes,
    sessionCheckinsRes,
  ] = await Promise.all([
    supabase.from("client_cycles").select("*").eq("client_id", clientId).order("cycle_number", { ascending: false }),
    supabase.from("client_adherence").select("*").eq("client_id", clientId).order("start_date", { ascending: false }),
    supabase.from("daily_checkins").select("*").eq("client_id", clientId).order("date", { ascending: false }).limit(60),
    supabase.from("workout_sessions").select("*, logs:workout_logs(*)").eq("client_id", clientId).order("day", { ascending: false }).limit(90),
    supabase.from("nutrition_daily").select("*").eq("client_id", clientId).order("date", { ascending: false }).limit(60),
    supabase.from("water_logs").select("*").eq("client_id", clientId).order("date", { ascending: false }).limit(60),
    supabase.from("steps_logs").select("*").eq("client_id", clientId).order("date", { ascending: false }).limit(60),
    supabase.from("weight_trend").select("*").eq("client_id", clientId).order("date", { ascending: false }).limit(180),
    supabase.from("body_measurements").select("*").eq("client_id", clientId).order("date", { ascending: false }).limit(20),
    supabase.from("progress_photos").select("*").eq("client_id", clientId).order("taken_at", { ascending: false }).limit(40),
    supabase.from("client_prs").select("*").eq("client_id", clientId),
    supabase.from("client_consents").select("*").eq("client_id", clientId).order("consented_at", { ascending: false }),
    supabase.from("credits").select("*").eq("client_id", clientId).order("issued_at", { ascending: false }),
    // R2 P0-2: last 12 weekly recaps for the deep-dive panel
    supabase.from("weekly_check_ins").select("id, week_start, submitted_at, weight_lbs, adherence_nutrition_pct, adherence_workout_pct, energy_level, sleep_quality, stress_level, hunger_level, what_worked, what_did_not, next_week_focus, photo_url").eq("client_id", clientId).order("week_start", { ascending: false }).limit(12),
    // P1-19: source the coach nutrition-trend chart from nutrition_logs, the
    // SAME per-meal table the client writes EVERY log path into (food-search,
    // custom foods, saved meals, copy-yesterday, meal-plan). food_logs only
    // ever received the food-search subset, so the old chart fabricated low
    // intake for any client who logged another way. `calories` is aliased to
    // `kcal` so the SPA chart shape is unchanged.
    supabase.from("nutrition_logs").select("client_id, date, kcal:calories, protein_g, carbs_g, fat_g").eq("client_id", clientId).gte("date", thirtyDaysAgoIso).order("date", { ascending: false }),
    // Section 2C: current client_macros for kcal + protein targets
    supabase.from("client_macros").select("target_kcal, target_protein_g, target_carbs_g, target_fat_g, is_current").eq("client_id", clientId).eq("is_current", true).maybeSingle(),
    // Section 2C: last 200 workout_logs in the 90-day window for lift progressions
    supabase.from("workout_logs").select("exercise_name, weight_lbs, reps, created_at").eq("client_id", clientId).eq("completed", true).gte("created_at", ninetyDaysAgoIso).order("created_at", { ascending: false }).limit(200),
    // P1-16: surface the pre/post workout check-ins (stuck-to-plan, pump,
    // soreness, readiness, sleep, RIR sense, notes) the client submits every
    // training day. They were written but no coach surface ever read them.
    supabase.from("workout_session_checkins").select("session_id, phase, stuck_to_plan, feeling_1to5, pains, sleep_hours, stress_1to5, readiness_1to5, pumps_1to5, rir_sense, soreness_post_1to5, notes, submitted_at").eq("client_id", clientId).order("submitted_at", { ascending: false }).limit(40),
  ]);
  const weekly_check_ins = weeklyRes?.data ?? [];
  const food_logs_30d = foodLogsRes?.data ?? [];
  const client_macros_current = macrosRes?.data ?? null;
  const workout_logs_recent = workoutLogsRes?.data ?? [];
  const workout_checkins_recent = sessionCheckinsRes?.data ?? [];

  // Sign photo URLs (coach can view shareable ones). Batch one storage call for
  // the whole bucket instead of one createSignedUrl per photo; createSignedUrls
  // returns results in input-path order, so we zip back by path. Null-path rows
  // get a null URL.
  const shareablePhotos = (photos ?? []).filter((p: any) => p.shareable);
  const photoPaths = shareablePhotos.map((p: any) => p.storage_path).filter(Boolean) as string[];
  const photoSignedByPath = new Map<string, string>();
  if (photoPaths.length > 0) {
    const { data: photoSignedList } = await supabase.storage.from("progress-photos").createSignedUrls(photoPaths, 3600);
    (photoSignedList ?? []).forEach((s: any) => {
      if (s?.path && s?.signedUrl) photoSignedByPath.set(s.path, s.signedUrl);
    });
  }
  const photosWithUrls = shareablePhotos.map((p: any) => ({
    ...p,
    url: p.storage_path ? (photoSignedByPath.get(p.storage_path) ?? null) : null,
  }));

  return json({
    client,
    cycles: cycles ?? [],
    adherence: adherence ?? [],
    checkins: checkins ?? [],
    workouts: workouts ?? [],
    nutrition: nutrition ?? [],
    water: water ?? [],
    steps: steps ?? [],
    weight: weight ?? [],
    measurements: measurements ?? [],
    photos: photosWithUrls,
    prs: prs ?? [],
    consents: consents ?? [],
    credits: credits ?? [],
    weekly_check_ins,
    food_logs_30d,
    client_macros_current,
    workout_logs_recent,
    workout_checkins_recent,
  }, 200);
}
