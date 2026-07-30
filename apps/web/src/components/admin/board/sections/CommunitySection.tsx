"use client";
import { formatBoardWindowComparison } from "@/components/admin/board/boardWindow";

import {
  Badge,
  BoardSection,
  Callout,
  DataTable,
  Kpi,
  RankedBars,
  SectionBody,
  SubHead,
  TileGrid,
  BarSeries,
  delta,
  fmtDuration,
  fmtNum,
  fmtPct,
  fmtRatioPct,
  share,
  type Column,
  type SeriesPoint,
} from "@/components/admin/board/primitives";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/** Reused verbatim from app.services.community_growth_metrics (212) — reaction
 * latency and DAU/MAU. board_community.py merges this in rather than
 * recomputing it. */
interface FeedHealth {
  available: boolean;
  posts_total: number;
  posts_with_reaction_1h: number;
  pct_posts_reacted_1h: number | null;
  median_first_reaction_seconds: number | null;
  p90_first_reaction_seconds: number | null;
  reactions_total: number;
  reacting_users: number;
  reactions_per_active_user_week: number | null;
  dau: number;
  mau: number;
  dau_mau_ratio: number | null;
  days?: number;
}

interface ModerationQueueRow {
  id: string;
  type: "chat_report" | "dm_report" | "program_review_flag" | string;
  reason: string | null;
  reporter_user_id: string | null;
  reported_user_id: string | null;
  created_at: string;
  age_hours: number | null;
}

interface CommunityBoardPayload {
  available: boolean;
  unavailable_reason?: string;
  days: number;
  source?: string;

  // Feed velocity
  posts_total: number | null;
  prior_posts_total: number | null;
  comments_total: number | null;
  prior_comments_total: number | null;
  reactions_total: number | null;
  prior_reactions_total: number | null;
  comments_available: boolean | null;
  posts_series: SeriesPoint[];
  reaction_kind_mix: SeriesPoint[];

  // Feed health (extends feed_health below)
  zero_engagement_share: number | null;
  prior_zero_engagement_share: number | null;

  // Creator concentration
  total_posters_alltime: number | null;
  total_users_alltime: number | null;
  lurker_ratio: number | null;
  window_posters: number | null;
  top1pct_post_share: number | null;
  top10pct_post_share: number | null;

  // Social graph
  friend_requests_sent: number | null;
  prior_friend_requests_sent: number | null;
  friend_requests_accepted: number | null;
  prior_friend_requests_accepted: number | null;
  friend_accept_rate: number | null;
  prior_friend_accept_rate: number | null;
  median_friends_per_user: number | null;
  share_users_1plus_friend: number | null;
  share_users_3plus_friend: number | null;
  retention_rate_friends_1plus: number | null;
  retention_rate_friends_0: number | null;

  // DMs
  dm_available: boolean | null;
  dm_threads_started: number | null;
  prior_dm_threads_started: number | null;
  dm_messages_total: number | null;
  prior_dm_messages_total: number | null;
  dm_reply_rate: number | null;
  prior_dm_reply_rate: number | null;
  dm_median_reply_latency_seconds: number | null;
  dm_dead_thread_share: number | null;
  prior_dm_dead_thread_share: number | null;

  // Challenges
  challenges_created: number | null;
  prior_challenges_created: number | null;
  challenges_joined: number | null;
  prior_challenges_joined: number | null;
  challenges_completed: number | null;
  prior_challenges_completed: number | null;
  challenge_completion_rate: number | null;
  prior_challenge_completion_rate: number | null;
  median_challenge_participants: number | null;
  challenge_join_per_create_ratio: number | null;
  verification_proofs_submitted: number | null;
  prior_verification_proofs_submitted: number | null;
  peer_vote_participation_rate: number | null;
  free_challenge_creates_cap: number | null;
  free_challenge_joins_cap: number | null;
  users_at_create_cap: number | null;
  users_at_join_cap: number | null;

  // Leaderboards & streaks as social loops
  friend_overtakes_sent: number | null;
  prior_friend_overtakes_sent: number | null;
  overtake_next_day_workout_rate: number | null;
  leaderboard_eligible_users: number | null;

  // Groups
  group_sessions_created: number | null;
  prior_group_sessions_created: number | null;
  group_sessions_multi_user_share: number | null;
  median_group_participants: number | null;
  group_messages_total: number | null;
  prior_group_messages_total: number | null;

  // Community programming
  programming_intakes: number | null;
  prior_programming_intakes: number | null;
  active_user_programs: number | null;
  weekly_checkins_total: number | null;
  prior_weekly_checkins_total: number | null;
  change_requests_total: number | null;
  prior_change_requests_total: number | null;
  change_requests_backlog: number | null;

  // Moderation load
  open_reports_total: number | null;
  median_resolution_hours: number | null;
  oldest_unresolved_hours: number | null;
  moderator_applications_pending: number | null;
  moderation_schema_gap: boolean | null;
  moderation_queue: ModerationQueueRow[];

  // Location pins (aggregate only)
  location_available: boolean | null;
  location_opt_in_rate: number | null;
  location_regions: SeriesPoint[];

  feed_health?: FeedHealth;
}

function hoursToDuration(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return "—";
  return fmtDuration(hours * 3600);
}

function shortId(id: string | null): string {
  if (!id) return "—";
  return id.slice(0, 8);
}

export function CommunitySection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<CommunityBoardPayload>("community", {
    days,
  });

  const fh = data?.feed_health;
  const oldestBad = (data?.oldest_unresolved_hours ?? 0) > 48;

  const moderationColumns: Array<Column<ModerationQueueRow>> = [
    {
      key: "type",
      header: "Type",
      render: (row) => (
        <Badge tone={row.type === "program_review_flag" ? "neutral" : "warn"}>
          {row.type.replace(/_/g, " ")}
        </Badge>
      ),
      sortValue: (row) => row.type,
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => row.reason ?? "—",
      sortValue: (row) => row.reason ?? "",
    },
    {
      key: "reported",
      header: "Reported user",
      render: (row) => (
        <span className="font-mono text-xs" title={row.reported_user_id ?? undefined}>
          {shortId(row.reported_user_id)}
        </span>
      ),
      sortValue: (row) => row.reported_user_id ?? "",
    },
    {
      key: "reporter",
      header: "Reporter",
      render: (row) => (
        <span className="font-mono text-xs" title={row.reporter_user_id ?? undefined}>
          {shortId(row.reporter_user_id)}
        </span>
      ),
      sortValue: (row) => row.reporter_user_id ?? "",
    },
    {
      key: "age",
      header: "Age",
      align: "right",
      render: (row) => hoursToDuration(row.age_hours),
      sortValue: (row) => row.age_hours ?? 0,
    },
  ];

  return (
    <BoardSection
      id="board-community"
      title="Community & virality"
      description={`The social graph, feed, challenges, DMs, and moderation load over ${formatBoardWindowComparison(days)}.`}
    >
      <SectionBody
        loading={loading}
        error={error}
        available={data?.available}
        onRetry={reload}
        unavailableLabel="Community metrics aren't available yet."
        unavailableHint={data?.unavailable_reason}
      >
        {data ? (
          <div className="space-y-8">
            {/* Feed velocity */}
            <div>
              <SubHead title="Feed velocity" hint="community_posts + workout_posts" />
              <TileGrid cols={3}>
                <Kpi
                  label="Posts"
                  value={fmtNum(data.posts_total, { compact: true })}
                  deltaPct={delta(data.posts_total, data.prior_posts_total)}
                  definition="Community feed posts (status ≠ removed) plus personal workout-feed posts, created in the window."
                />
                <Kpi
                  label="Comments"
                  value={fmtNum(data.comments_total, { compact: true })}
                  deltaPct={delta(data.comments_total, data.prior_comments_total)}
                  definition="Visible comments on feed posts. This history starts at migration 210 — a short trend here reflects the feature's launch date, not a decline."
                />
                <Kpi
                  label="Reactions"
                  value={fmtNum(data.reactions_total, { compact: true })}
                  deltaPct={delta(data.reactions_total, data.prior_reactions_total)}
                  definition="Reactions on posts plus reactions on comments, given in the window."
                />
              </TileGrid>
              {!data.comments_available ? (
                <div className="mt-2">
                  <Badge tone="warn">Comment counts need migration 210</Badge>
                </div>
              ) : null}
              <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <p className="mb-2 text-xs font-medium text-text-muted">Posts per day</p>
                  <BarSeries points={data.posts_series} />
                </div>
                <div>
                  <p className="mb-2 text-xs font-medium text-text-muted">
                    Reaction-type mix (nine kinds since migration 210, four before)
                  </p>
                  <RankedBars rows={data.reaction_kind_mix} />
                </div>
              </div>
            </div>

            {/* Feed health */}
            <div>
              <SubHead
                title="Feed health"
                hint="Reaction latency / DAU-MAU reused from community_growth_metrics (212)"
              />
              <TileGrid cols={4}>
                <Kpi
                  label="Median time to first reaction"
                  value={fmtDuration(fh?.median_first_reaction_seconds ?? null)}
                  higherIsBetter={false}
                  definition="Median time between a post going up and its first reaction. Needs migration 212 to be available."
                />
                <Kpi
                  label="P90 time to first reaction"
                  value={fmtDuration(fh?.p90_first_reaction_seconds ?? null)}
                  higherIsBetter={false}
                  definition="90th-percentile time to first reaction — the long tail of posts that sit unreacted-to."
                />
                <Kpi
                  label="Reacted within 1h"
                  value={fmtPct(fh?.pct_posts_reacted_1h ?? null)}
                  definition="Share of posts that received at least one reaction within an hour of posting."
                />
                <Kpi
                  label="Reactions / active user / week"
                  value={fmtNum(fh?.reactions_per_active_user_week ?? null)}
                  definition="Reactions given in the window ÷ distinct reacting users, normalized to a 7-day pace."
                />
                <Kpi
                  label="DAU / MAU"
                  value={fmtRatioPct(fh?.dau_mau_ratio ?? null)}
                  definition="Community-wide stickiness. Reads 0 until migration 212's daily-activity log has accumulated 30 days of history."
                />
                <Kpi
                  label="Posts with zero engagement"
                  value={fmtPct(data.zero_engagement_share)}
                  deltaPct={delta(data.zero_engagement_share, data.prior_zero_engagement_share)}
                  higherIsBetter={false}
                  tone={
                    data.zero_engagement_share !== null && data.zero_engagement_share > 50
                      ? "bad"
                      : "neutral"
                  }
                  definition="Share of posts in the window with zero reactions AND zero comments — a post into the void. The single biggest reason a member stops posting."
                />
              </TileGrid>
            </div>

            {/* Creator concentration */}
            <div>
              <SubHead title="Creator concentration" hint="All-time, not window-scoped" />
              <TileGrid cols={4}>
                <Kpi
                  label="Ever posted"
                  value={fmtNum(data.total_posters_alltime, { compact: true })}
                  sub={`of ${fmtNum(data.total_users_alltime, { compact: true })} total users`}
                  definition="Distinct users who have ever authored a community feed post, all-time."
                />
                <Kpi
                  label="Lurker ratio"
                  value={fmtPct(data.lurker_ratio)}
                  definition="Ever-posted ÷ total users. The complement (100% minus this) is the share of users who have never posted at all."
                />
                <Kpi
                  label="Top 1% of posters"
                  value={fmtPct(data.top1pct_post_share)}
                  higherIsBetter={false}
                  sub={`of ${fmtNum(data.window_posters)} posters this window`}
                  definition="Share of this window's posts written by its single most active poster (approximated via percentile ranking when there are fewer than 100 distinct posters). If this is high, the feed depends on a handful of people."
                />
                <Kpi
                  label="Top 10% of posters"
                  value={fmtPct(data.top10pct_post_share)}
                  higherIsBetter={false}
                  definition="Share of this window's posts written by its top decile of posters, by post count."
                />
              </TileGrid>
            </div>

            {/* Social graph */}
            <div>
              <SubHead title="Social graph" />
              <TileGrid cols={4}>
                <Kpi
                  label="Friend requests sent"
                  value={fmtNum(data.friend_requests_sent, { compact: true })}
                  deltaPct={delta(data.friend_requests_sent, data.prior_friend_requests_sent)}
                  definition="Rows inserted into friend_requests in the window."
                />
                <Kpi
                  label="Accepted"
                  value={fmtNum(data.friend_requests_accepted, { compact: true })}
                  deltaPct={delta(
                    data.friend_requests_accepted,
                    data.prior_friend_requests_accepted,
                  )}
                  definition="Friend requests responded to with 'accepted' in the window."
                />
                <Kpi
                  label="Accept rate"
                  value={fmtPct(data.friend_accept_rate)}
                  deltaPct={delta(data.friend_accept_rate, data.prior_friend_accept_rate)}
                  definition="Accepted ÷ sent, both counted in this window (not a matched cohort)."
                />
                <Kpi
                  label="Median friends / user"
                  value={fmtNum(data.median_friends_per_user)}
                  definition="Median out-degree in user_friends across every profile (0 for users who have added no one) — the same definition the free-tier friend cap uses."
                />
                <Kpi
                  label="Users with ≥1 friend"
                  value={fmtPct(data.share_users_1plus_friend)}
                  definition="Share of all users who have added at least one friend."
                />
                <Kpi
                  label="Users with ≥3 friends"
                  value={fmtPct(data.share_users_3plus_friend)}
                  definition="Share of all users who have added at least three friends."
                />
              </TileGrid>
              <div className="mt-4">
                <Callout tone="neutral" title="Retention lift of having friends — a correlation, not a cause">
                  Two independent point-in-time reads, side by side. Users who could plausibly be
                  friended (signed up before this window) and logged a workout in the window,
                  split by whether they have any friends. This does not control for anything else
                  that differs between the two groups.
                </Callout>
                <TileGrid cols={2}>
                  <Kpi
                    label="Retention, users with ≥1 friend"
                    value={fmtPct(data.retention_rate_friends_1plus)}
                    definition="Of users who signed up before this window and have ≥1 friend, the share active (a completed workout) in this window."
                  />
                  <Kpi
                    label="Retention, users with 0 friends"
                    value={fmtPct(data.retention_rate_friends_0)}
                    definition="Same cohort definition and window, restricted to users with 0 friends."
                  />
                </TileGrid>
              </div>
            </div>

            {/* Direct messages */}
            <div>
              <SubHead
                title="Direct messages"
                right={!data.dm_available ? <Badge tone="warn">Needs migration 210</Badge> : undefined}
              />
              <TileGrid cols={4}>
                <Kpi
                  label="Threads started"
                  value={fmtNum(data.dm_threads_started, { compact: true })}
                  deltaPct={delta(data.dm_threads_started, data.prior_dm_threads_started)}
                  definition="dm_threads created in the window. History starts at migration 210."
                />
                <Kpi
                  label="Messages sent"
                  value={fmtNum(data.dm_messages_total, { compact: true })}
                  deltaPct={delta(data.dm_messages_total, data.prior_dm_messages_total)}
                  definition="Visible dm_messages sent in the window."
                />
                <Kpi
                  label="Reply rate"
                  value={fmtPct(data.dm_reply_rate)}
                  deltaPct={delta(data.dm_reply_rate, data.prior_dm_reply_rate)}
                  definition="Of threads started in the window with at least one message, the share that got a second message from either side."
                />
                <Kpi
                  label="Median reply latency"
                  value={fmtDuration(data.dm_median_reply_latency_seconds)}
                  higherIsBetter={false}
                  definition="Median time between a thread's first message and its second message. Lower is better — a slow first reply is what kills a conversation."
                />
                <Kpi
                  label="Dead after one message"
                  value={fmtPct(data.dm_dead_thread_share)}
                  deltaPct={delta(data.dm_dead_thread_share, data.prior_dm_dead_thread_share)}
                  higherIsBetter={false}
                  definition="Of threads started in the window with at least one message, the share that never got a reply."
                />
              </TileGrid>
            </div>

            {/* Challenges */}
            <div>
              <SubHead title="Challenges" hint="challenges + legacy friend_challenges" />
              <TileGrid cols={4}>
                <Kpi
                  label="Created"
                  value={fmtNum(data.challenges_created, { compact: true })}
                  deltaPct={delta(data.challenges_created, data.prior_challenges_created)}
                  definition="Challenges hosted (challenges.created_at) plus legacy 1:1 friend_challenges sent, in the window. Official FitFo-seeded public challenges are excluded."
                />
                <Kpi
                  label="Joined"
                  value={fmtNum(data.challenges_joined, { compact: true })}
                  deltaPct={delta(data.challenges_joined, data.prior_challenges_joined)}
                  definition="Accepted challenge_participants (role = member) whose joined_at falls in the window."
                />
                <Kpi
                  label="Completed"
                  value={fmtNum(data.challenges_completed, { compact: true })}
                  deltaPct={delta(data.challenges_completed, data.prior_challenges_completed)}
                  definition="Challenges (plus legacy friend_challenges) marked completed in the window."
                />
                <Kpi
                  label="Completion rate"
                  value={fmtPct(data.challenge_completion_rate)}
                  deltaPct={delta(
                    data.challenge_completion_rate,
                    data.prior_challenge_completion_rate,
                  )}
                  definition="Completed ÷ created, both counted in this window (not a matched cohort — a challenge created near the end of the window hasn't had time to complete)."
                />
                <Kpi
                  label="Median participants"
                  value={fmtNum(data.median_challenge_participants)}
                  definition="Median accepted participant count across all challenges."
                />
                <Kpi
                  label="Joins per create"
                  value={fmtNum(data.challenge_join_per_create_ratio)}
                  definition="Challenges joined ÷ challenges created in the window — how many participants a typical challenge pulls in."
                />
                <Kpi
                  label="Video-proof submissions"
                  value={fmtNum(data.verification_proofs_submitted, { compact: true })}
                  deltaPct={delta(
                    data.verification_proofs_submitted,
                    data.prior_verification_proofs_submitted,
                  )}
                  definition="challenge_verification_posts created in the window (photo or video)."
                />
                <Kpi
                  label="Peer-vote participation"
                  value={fmtPct(data.peer_vote_participation_rate)}
                  definition="Of this window's proof submissions, the share that received at least one peer vote."
                />
              </TileGrid>
              <div className="mt-4">
                <SubHead title="Freemium ceiling" hint="Lifetime counts, not window-scoped" />
                <TileGrid cols={2}>
                  <Kpi
                    label="Users at the create cap"
                    value={fmtNum(data.users_at_create_cap, { compact: true })}
                    definition={`Users who have hosted ${data.free_challenge_creates_cap ?? 3}+ challenges lifetime — the free-tier create limit. Does not exclude Fitfo Pro subscribers (who bypass the cap), so this is an upper bound on users actually blocked, not an exact count.`}
                  />
                  <Kpi
                    label="Users at the join cap"
                    value={fmtNum(data.users_at_join_cap, { compact: true })}
                    definition={`Users who have accepted ${data.free_challenge_joins_cap ?? 5}+ non-public challenge invites lifetime — the free-tier join limit. Same Pro-bypass caveat as the create cap.`}
                  />
                </TileGrid>
              </div>
            </div>

            {/* Leaderboards & streaks as social loops */}
            <div>
              <SubHead title="Leaderboards & streaks as social loops" />
              <TileGrid cols={3}>
                <Kpi
                  label="Streak overtake pushes sent"
                  value={fmtNum(data.friend_overtakes_sent, { compact: true })}
                  deltaPct={delta(data.friend_overtakes_sent, data.prior_friend_overtakes_sent)}
                  definition="friend_notification_log rows of kind friend-passed sent in the window — a friend's streak just overtook another's on the leaderboard."
                />
                <Kpi
                  label="Overtake → next-day workout"
                  value={fmtPct(data.overtake_next_day_workout_rate)}
                  definition="Of users notified they were overtaken, the share who logged a workout the very next day. A correlation, not proof the push caused it."
                />
                <Kpi
                  label="Leaderboard-eligible users"
                  value={fmtNum(data.leaderboard_eligible_users, { compact: true })}
                  sub={share(data.leaderboard_eligible_users, data.total_users_alltime)}
                  definition="Users with at least one friend — the leaderboard is friend-scoped, so this is who can see a populated one at all."
                />
              </TileGrid>
            </div>

            {/* Groups */}
            <div>
              <SubHead title="Groups" hint="workout_group_sessions" />
              <TileGrid cols={4}>
                <Kpi
                  label="Sessions created"
                  value={fmtNum(data.group_sessions_created, { compact: true })}
                  deltaPct={delta(data.group_sessions_created, data.prior_group_sessions_created)}
                  definition="workout_group_sessions created in the window."
                />
                <Kpi
                  label="Multi-user adoption"
                  value={fmtPct(data.group_sessions_multi_user_share)}
                  definition="Share of this window's group sessions that ever had 2+ participants, vs. a host training solo in an empty room."
                />
                <Kpi
                  label="Median group size"
                  value={fmtNum(data.median_group_participants)}
                  definition="Median participant count across this window's group sessions."
                />
                <Kpi
                  label="Group messages"
                  value={fmtNum(data.group_messages_total, { compact: true })}
                  deltaPct={delta(data.group_messages_total, data.prior_group_messages_total)}
                  definition="workout_group_messages sent in the window."
                />
              </TileGrid>
            </div>

            {/* Community programming */}
            <div>
              <SubHead title="Community programming" hint="The $30 low-tier program track" />
              <TileGrid cols={4}>
                <Kpi
                  label="Intakes"
                  value={fmtNum(data.programming_intakes, { compact: true })}
                  deltaPct={delta(data.programming_intakes, data.prior_programming_intakes)}
                  definition="community_programming_intakes created in the window — members starting the intake flow."
                />
                <Kpi
                  label="Active programs"
                  value={fmtNum(data.active_user_programs, { compact: true })}
                  definition="community_user_programs currently active or in a deload, right now (not window-scoped)."
                />
                <Kpi
                  label="Weekly check-ins"
                  value={fmtNum(data.weekly_checkins_total, { compact: true })}
                  deltaPct={delta(data.weekly_checkins_total, data.prior_weekly_checkins_total)}
                  definition="community_weekly_checkins submitted in the window."
                />
                <Kpi
                  label="Change-request backlog"
                  value={fmtNum(data.change_requests_backlog, { compact: true })}
                  higherIsBetter={false}
                  sub={`${fmtNum(data.change_requests_total, { compact: true })} submitted this window`}
                  definition="community_program_change_requests ever submitted whose email_status is still pending or failed — i.e. never emailed out. There is no other resolution signal on this table."
                />
              </TileGrid>
            </div>

            {/* Moderation load */}
            <div>
              <SubHead title="Moderation load" />
              {oldestBad ? (
                <div className="mb-4">
                  <Callout tone="bad" title="Oldest unresolved report is over 48 hours old">
                    An open-reports backlog is a compliance risk, not a vanity metric. See the
                    table below for the specific report(s) waiting longest.
                  </Callout>
                </div>
              ) : null}
              <TileGrid cols={4}>
                <Kpi
                  label="Open reports"
                  value={fmtNum(data.open_reports_total, { compact: true })}
                  higherIsBetter={false}
                  tone={oldestBad ? "bad" : "neutral"}
                  definition="Open community_chat_reports, all dm_reports (which have no resolved state in the schema — see note below), and open community_program_review_flags, summed."
                />
                <Kpi
                  label="Median time to resolution"
                  value={hoursToDuration(data.median_resolution_hours)}
                  higherIsBetter={false}
                  definition="Computed from community_program_review_flags only (resolved_at − created_at) — the only one of the three report sources with a resolution timestamp at all. community_chat_reports has a status but no resolved_at, and dm_reports has neither."
                />
                <Kpi
                  label="Oldest unresolved"
                  value={hoursToDuration(data.oldest_unresolved_hours)}
                  higherIsBetter={false}
                  tone={oldestBad ? "bad" : "neutral"}
                  definition="Age of the longest-waiting open item across all three report sources."
                />
                <Kpi
                  label="Moderator applications pending"
                  value={fmtNum(data.moderator_applications_pending, { compact: true })}
                  definition="community_moderator_applications with status new or reviewing, right now."
                />
              </TileGrid>
              {data.moderation_schema_gap ? (
                <p className="mt-2 text-xs text-text-muted">
                  Schema gap, not a query bug: dm_reports has no status/resolved_at column at all,
                  so every DM report ever filed counts as open above — there is currently no way
                  to mark one resolved.
                </p>
              ) : null}
              <div className="mt-4">
                <DataTable<ModerationQueueRow>
                  columns={moderationColumns}
                  rows={data.moderation_queue}
                  rowKey={(row) => row.id}
                  initialSort={{ key: "age", dir: "desc" }}
                  emptyLabel="No open reports."
                />
              </div>
            </div>

            {/* Location pins */}
            <div>
              <SubHead
                title="Location pins"
                hint="Aggregate counts only — never individual coordinates"
                right={
                  !data.location_available ? <Badge tone="warn">Needs migration 210</Badge> : undefined
                }
              />
              <TileGrid cols={2}>
                <Kpi
                  label="Opt-in rate"
                  value={fmtPct(data.location_opt_in_rate)}
                  definition="Share of all profiles with a location pin set and visibility other than off."
                />
                <div className="bg-surface px-4 py-4">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
                    Geographic concentration
                  </p>
                  <div className="mt-3">
                    <RankedBars
                      rows={data.location_regions}
                      emptyLabel="No opted-in pins yet."
                    />
                  </div>
                </div>
              </TileGrid>
            </div>
          </div>
        ) : null}
      </SectionBody>
    </BoardSection>
  );
}
