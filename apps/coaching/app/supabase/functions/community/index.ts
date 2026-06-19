// Edge function: community
//
// Actions (?action=):
//   post             , client or coach creates a post
//   comment          , add a comment to a post
//   react            , toggle a reaction
//   delete-post      , client deletes own post / coach deletes any
//   moderate         , coach hides/unhides, pins/unpins
//   broadcast        , coach posts an announcement (post_type=announcement)
//
// Auth: client token OR coach passcode (some actions accept either).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json, rateLimit, tooManyRequests, clientIp } from "../_shared/security.js";
import { requireClient, requireCoach, activeCoach, resolveCoachHandleFromPasscode } from "../_shared/auth.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  let body: any = {};
  try { body = await req.json(); } catch {}

  // Coach-only actions
  if (["moderate", "broadcast", "coach-post"].includes(action)) {
    const ce = requireCoach(req);
    if (ce) return ce;
    // Attribute to the specific coach when a per-coach passcode was used;
    // fall back to the first named active coach for the shared passcode.
    let coach: { id: string; handle: string } | null = null;
    const handle = resolveCoachHandleFromPasscode(req);
    if (handle && handle !== "demo") {
      const { data } = await supabase
        .from("coaches")
        .select("id, handle")
        .eq("handle", handle)
        .eq("active", true)
        .maybeSingle();
      coach = data ?? null;
    }
    if (!coach) coach = await activeCoach(supabase);
    if (!coach) return json({ error: "no_active_coach" }, 500);
    if (action === "moderate") return await moderate(supabase, coach.id, body);
    if (action === "broadcast") return await broadcast(supabase, coach.id, body);
    if (action === "coach-post") return await coachPost(supabase, coach.id, body);
  }

  // Client-required actions
  const auth = await requireClient(req);
  if (!auth.ok) return auth.response;
  const clientId = auth.clientId;

  // Rate-limit post + comment to avoid spam
  if (action === "post" || action === "comment") {
    const ip = clientIp(req);
    const rl = await rateLimit(supabase, [
      { key: `community-${action}:client:${clientId}`, max: 20, windowSec: 3600 },
      { key: `community-${action}:ip:${ip}`, max: 60, windowSec: 3600 },
    ]);
    if (!rl.allowed) return tooManyRequests(rl.blockedBy);
  }

  switch (action) {
    case "post":        return await createPost(supabase, clientId, body);
    case "comment":     return await createComment(supabase, clientId, body);
    case "react":       return await toggleReaction(supabase, clientId, body);
    case "delete-post": return await deletePost(supabase, clientId, body);
    default:            return json({ error: "unknown_action", action }, 400);
  }
});

// Shared tier map + rank rule, used by createPost and by the post-targeted
// comment/react gates so a free-tier client cannot interact in channels they
// are not entitled to view or post in.
const tierRank: Record<string, number> = { free: 1, app: 2, app_calls: 2, solo: 3, solo_calls: 3, group: 4 };
function rankOf(tier: string | null | undefined): number {
  return tierRank[tier as string] || 1;
}
function requiredRankFor(minTier: string | null | undefined): number {
  return minTier === "coach_only" ? 99 : (tierRank[minTier as string] || 1);
}

// Resolve a post's channel and enforce both the channel's view gate (min_tier)
// and its post gate (can_post_min_tier) against the client's tier. Returns a
// JSON Response to short-circuit on any failure, or null when the client is
// allowed to interact with the post.
async function gatePostInteraction(supabase: any, clientId: string, postId: string) {
  const { data: client } = await supabase
    .from("clients")
    .select("tier")
    .eq("id", clientId)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);

  const { data: post } = await supabase
    .from("community_posts")
    .select("channel_id")
    .eq("id", postId)
    .maybeSingle();
  if (!post) return json({ error: "not_found" }, 404);

  const { data: channel } = await supabase
    .from("community_channels")
    .select("min_tier, can_post_min_tier")
    .eq("id", post.channel_id)
    .maybeSingle();
  if (!channel) return json({ error: "channel_not_found" }, 404);

  const myRank = rankOf(client.tier);
  // Gate on view tier first so a client cannot react in a channel they cannot see.
  const viewRank = requiredRankFor(channel.min_tier);
  if (myRank < viewRank) {
    return json({ error: "tier_locked", required_tier: channel.min_tier, your_tier: client.tier }, 403);
  }
  const postRank = requiredRankFor(channel.can_post_min_tier);
  if (myRank < postRank) {
    return json({ error: "tier_locked", required_tier: channel.can_post_min_tier, your_tier: client.tier }, 403);
  }
  return null;
}

async function createPost(supabase: any, clientId: string, body: any) {
  if (!body.body || typeof body.body !== "string" || body.body.trim().length === 0) {
    return json({ error: "body_required" }, 400);
  }
  if (body.body.length > 4000) return json({ error: "body_too_long" }, 400);

  // --- Channel + tier check ---
  const { data: client } = await supabase
    .from("clients")
    .select("tier")
    .eq("id", clientId)
    .maybeSingle();
  if (!client) return json({ error: "client_not_found" }, 404);

  // Resolve target channel: provided slug/id, or fall back to default (free-lobby)
  let channel: any = null;
  if (body.channel_id) {
    const { data } = await supabase.from("community_channels").select("*").eq("id", body.channel_id).maybeSingle();
    channel = data;
  } else if (body.channel_slug) {
    const { data } = await supabase.from("community_channels").select("*").eq("slug", body.channel_slug).maybeSingle();
    channel = data;
  } else {
    const { data } = await supabase.from("community_channels").select("*").eq("slug", "free-lobby").maybeSingle();
    channel = data;
  }
  if (!channel) return json({ error: "channel_not_found" }, 404);

  const myRank = tierRank[client.tier] || 1;
  const postRank = channel.can_post_min_tier === "coach_only" ? 99 : (tierRank[channel.can_post_min_tier] || 1);
  if (myRank < postRank) {
    return json({ error: "tier_locked", required_tier: channel.can_post_min_tier, your_tier: client.tier }, 403);
  }

  const post_type = ["text","photo","pr_share","checkin_share"].includes(body.post_type) ? body.post_type : "text";
  const { data, error } = await supabase
    .from("community_posts")
    .insert({
      client_id: clientId,
      channel_id: channel.id,
      body: body.body.trim(),
      photo_url: body.photo_url ?? null,
      post_type,
      metadata: body.metadata ?? {},
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ post: data }, 200);
}

async function createComment(supabase: any, clientId: string, body: any) {
  if (!body.post_id) return json({ error: "post_id_required" }, 400);
  if (!body.body || body.body.trim().length === 0) return json({ error: "body_required" }, 400);
  if (body.body.length > 2000) return json({ error: "body_too_long" }, 400);

  // Enforce the post's channel tier before inserting (view + post gates).
  const gate = await gatePostInteraction(supabase, clientId, body.post_id);
  if (gate) return gate;

  const { data, error } = await supabase
    .from("community_comments")
    .insert({
      post_id: body.post_id,
      client_id: clientId,
      body: body.body.trim(),
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ comment: data }, 200);
}

async function toggleReaction(supabase: any, clientId: string, body: any) {
  if (!body.post_id || !body.emoji) return json({ error: "post_id_and_emoji_required" }, 400);
  // Cap emoji at 1-8 chars to prevent abuse
  const emoji = String(body.emoji).slice(0, 8);

  // Enforce the post's channel tier before reacting (view + post gates).
  const gate = await gatePostInteraction(supabase, clientId, body.post_id);
  if (gate) return gate;

  // Check if reaction exists; if so, remove (toggle off)
  const { data: existing } = await supabase
    .from("community_reactions")
    .select("id")
    .eq("post_id", body.post_id)
    .eq("client_id", clientId)
    .eq("emoji", emoji)
    .maybeSingle();
  if (existing) {
    await supabase.from("community_reactions").delete().eq("id", existing.id);
    return json({ removed: true }, 200);
  }
  const { error } = await supabase
    .from("community_reactions")
    .insert({ post_id: body.post_id, client_id: clientId, emoji });
  if (error) return json({ error: error.message }, 500);
  return json({ added: true }, 200);
}

async function deletePost(supabase: any, clientId: string, body: any) {
  if (!body.post_id) return json({ error: "post_id_required" }, 400);
  // Client can only delete own post
  const { data: post } = await supabase
    .from("community_posts")
    .select("client_id")
    .eq("id", body.post_id)
    .maybeSingle();
  if (!post) return json({ error: "not_found" }, 404);
  if (post.client_id !== clientId) return json({ error: "forbidden" }, 403);
  const { error } = await supabase.from("community_posts").delete().eq("id", body.post_id);
  if (error) return json({ error: error.message }, 500);
  return json({ deleted: true }, 200);
}

// --- Coach actions ---------------------------------------------------------
async function moderate(supabase: any, coachId: string, body: any) {
  if (!body.post_id || !body.op) return json({ error: "post_id_and_op_required" }, 400);
  const updates: any = {};
  if (body.op === "hide") updates.hidden = true;
  else if (body.op === "unhide") updates.hidden = false;
  else if (body.op === "pin") updates.pinned = true;
  else if (body.op === "unpin") updates.pinned = false;
  else return json({ error: "unknown_op" }, 400);

  const { data, error } = await supabase
    .from("community_posts")
    .update(updates)
    .eq("id", body.post_id)
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);

  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: `community_${body.op}`, target_id: body.post_id,
  });
  return json({ post: data }, 200);
}

// Coach chats in a channel like a regular member: normal post, no
// announcement flag, no pin. Used by the coach Messages tab channel threads.
async function coachPost(supabase: any, coachId: string, body: any) {
  if (!body.body || typeof body.body !== "string" || body.body.trim().length === 0) {
    return json({ error: "body_required" }, 400);
  }
  if (body.body.length > 4000) return json({ error: "body_too_long" }, 400);
  let channel: any = null;
  if (body.channel_id) {
    const { data } = await supabase.from("community_channels").select("*").eq("id", body.channel_id).maybeSingle();
    channel = data;
  } else if (body.channel_slug) {
    const { data } = await supabase.from("community_channels").select("*").eq("slug", body.channel_slug).maybeSingle();
    channel = data;
  }
  if (!channel) return json({ error: "channel_not_found" }, 404);
  const { data, error } = await supabase
    .from("community_posts")
    .insert({
      coach_id: coachId,
      channel_id: channel.id,
      body: body.body.trim(),
      post_type: "text",
      is_announcement: false,
      pinned: false,
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  return json({ post: data }, 200);
}

async function broadcast(supabase: any, coachId: string, body: any) {
  if (!body.body || body.body.trim().length === 0) return json({ error: "body_required" }, 400);
  // Coach broadcasts default to #announcements; allow override via channel_slug or channel_id.
  let channel: any = null;
  if (body.channel_id) {
    const { data } = await supabase.from("community_channels").select("*").eq("id", body.channel_id).maybeSingle();
    channel = data;
  } else if (body.channel_slug) {
    const { data } = await supabase.from("community_channels").select("*").eq("slug", body.channel_slug).maybeSingle();
    channel = data;
  } else {
    const { data } = await supabase.from("community_channels").select("*").eq("slug", "announcements").maybeSingle();
    channel = data;
  }
  if (!channel) return json({ error: "channel_not_found" }, 404);

  const { data, error } = await supabase
    .from("community_posts")
    .insert({
      coach_id: coachId,
      channel_id: channel.id,
      body: body.body.trim(),
      post_type: "announcement",
      is_announcement: true,
      pinned: !!body.pinned,
    })
    .select()
    .single();
  if (error) return json({ error: error.message }, 500);
  await supabase.from("coach_actions").insert({
    coach_id: coachId, action: "community_broadcast", target_id: data.id,
  });
  return json({ post: data }, 200);
}
