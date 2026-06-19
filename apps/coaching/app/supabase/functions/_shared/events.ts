// Shared event-logging helper. Writes one row to the `events` table.
//
// Usage:
//   import { logEvent } from "../_shared/events.ts";
//   await logEvent(supabase, "lead.created", { lead_id, props: { source: "instagram" } });
//
// Naming convention: `subject.action`. See migration 20260529000000_events_table.sql
// for the canonical list.
//
// Failures are swallowed, instrumentation must never break the request that
// triggered it. Errors get logged to function logs for later inspection.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export interface EventContext {
  lead_id?: string | null;
  client_id?: string | null;
  coach_id?: string | null;
  props?: Record<string, unknown>;
}

export async function logEvent(
  supabase: SupabaseClient,
  name: string,
  ctx: EventContext = {},
): Promise<void> {
  try {
    const { error } = await supabase.from("events").insert({
      name,
      lead_id: ctx.lead_id ?? null,
      client_id: ctx.client_id ?? null,
      coach_id: ctx.coach_id ?? null,
      props: ctx.props ?? {},
    });
    if (error) console.error("logEvent_insert_error", name, error.message);
  } catch (err) {
    console.error("logEvent_threw", name, (err as Error)?.message ?? err);
  }
}

/**
 * Fire-and-forget wrapper. Use when you do not want to await the round trip
 * to the DB at all and are happy to lose the event if the function shuts down
 * before the insert lands.
 */
export function logEventAsync(
  supabase: SupabaseClient,
  name: string,
  ctx: EventContext = {},
): void {
  logEvent(supabase, name, ctx).catch((err) => {
    console.error("logEventAsync_failed", name, err);
  });
}
