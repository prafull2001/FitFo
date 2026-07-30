import { posthog } from "./posthog";

// Re-instruments the free community feed as a growth surface (feed opens,
// reactions, comments, posts) instead of only the paid-coaching conversion
// funnel. Mirrors the SHAPE of activationAnalytics.ts (typed event-name
// const + thin internal capture wrapper) as a standalone sibling module —
// deliberately not imported by/into activationAnalytics.ts.

export const COMMUNITY_GROWTH_EVENTS = {
  FEED_OPENED: "community_feed_opened",
  REACTION_GIVEN: "community_reaction_given",
  COMMENT_POSTED: "community_comment_posted",
  POST_CREATED: "community_post_created",
  POST_SHARED: "community_post_shared",
} as const;

type AnalyticsProperties = Record<
  string,
  string | number | boolean | null | undefined
>;

function toPostHogProperties(
  properties: AnalyticsProperties,
): Record<string, string | number | boolean | null> {
  const cleaned: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

function capture(
  event: (typeof COMMUNITY_GROWTH_EVENTS)[keyof typeof COMMUNITY_GROWTH_EVENTS],
  properties: AnalyticsProperties,
): void {
  // Analytics must never break the feed — the posthog singleton already
  // no-ops when unconfigured, but guard against any client-side throw too.
  try {
    posthog.capture(event, toPostHogProperties(properties));
  } catch {
    // Swallow.
  }
}

export function trackFeedOpened(props: {
  source: "tab" | "fab" | "notification";
  channel?: string;
}): void {
  capture(COMMUNITY_GROWTH_EVENTS.FEED_OPENED, {
    source: props.source,
    channel: props.channel,
  });
}

export function trackFeedReactionGiven(props: {
  postId: string;
  kind: string;
  isOwnPost: boolean;
}): void {
  capture(COMMUNITY_GROWTH_EVENTS.REACTION_GIVEN, {
    post_id: props.postId,
    kind: props.kind,
    is_own_post: props.isOwnPost,
  });
}

export function trackFeedCommentPosted(props: {
  postId: string;
  isReply: boolean;
}): void {
  capture(COMMUNITY_GROWTH_EVENTS.COMMENT_POSTED, {
    post_id: props.postId,
    is_reply: props.isReply,
  });
}

export function trackFeedPostShared(props: {
  postId: string;
  kind: string;
  isOwnPost: boolean;
}): void {
  capture(COMMUNITY_GROWTH_EVENTS.POST_SHARED, {
    post_id: props.postId,
    kind: props.kind,
    is_own_post: props.isOwnPost,
  });
}

export function trackFeedPostCreated(props: {
  kind: string;
  hasMedia: boolean;
  hasPlace: boolean;
}): void {
  capture(COMMUNITY_GROWTH_EVENTS.POST_CREATED, {
    kind: props.kind,
    has_media: props.hasMedia,
    has_place: props.hasPlace,
  });
}
