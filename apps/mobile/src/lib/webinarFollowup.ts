/**
 * Pure logic for rendering webinar follow-up DM messages. Kept separate from the
 * React component so it is unit-testable and so message identification is done
 * by structured metadata — never by parsing message text.
 */

import type {
  CoachingChatMessage,
  WebinarFollowupAction,
  WebinarFollowupMetadata,
} from "./api";

export function isWebinarFollowupMetadata(
  meta: CoachingChatMessage["metadata"],
): meta is WebinarFollowupMetadata {
  return (
    !!meta &&
    typeof meta === "object" &&
    (meta as WebinarFollowupMetadata).type === "webinar_followup"
  );
}

export const DEFAULT_RESPONSE_ACTIONS: WebinarFollowupAction[] = [
  { id: "interested", label: "I’m interested" },
  { id: "not_interested", label: "Not right now" },
];

export type FollowupView =
  | { kind: "none" }
  | { kind: "awaiting"; actions: WebinarFollowupAction[] }
  | { kind: "interested"; cta: WebinarFollowupAction }
  | { kind: "not_interested" };

/**
 * What interactive controls (if any) to render under a message. Returns "none"
 * for non-follow-up messages and for the not-interested acknowledgement (whose
 * text is a normal message in the thread).
 */
export function followupView(meta: CoachingChatMessage["metadata"]): FollowupView {
  if (!isWebinarFollowupMetadata(meta)) {
    return { kind: "none" };
  }
  if (meta.state === "awaiting_response") {
    return {
      kind: "awaiting",
      actions: meta.actions?.length ? meta.actions : DEFAULT_RESPONSE_ACTIONS,
    };
  }
  if (meta.state === "interested") {
    return meta.offer_action
      ? { kind: "interested", cta: meta.offer_action }
      : { kind: "none" };
  }
  if (meta.state === "not_interested") {
    return { kind: "not_interested" };
  }
  return { kind: "none" };
}
