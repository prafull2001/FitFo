// Shared cron heartbeat (P1-37).
//
// pg_cron records every job as "succeeded" because private.call_edge uses
// pg_net, which only measures enqueue time, not edge execution. So an edge
// cron that 500s or times out is invisible. These helpers give every cron an
// out-of-band completion signal: a row in `events` written at the END of the
// handler (cron.completed) or in the catch (cron.failed). A daily watchdog can
// then alert when an expected cron has no completion row for its window.
//
// Usage:
//   import { cronOk, cronFail } from "../_shared/cronlog.ts";
//   try {
//     ...work...
//     await cronOk(supabase, "notify-daily", { processed: n, sent: s });
//   } catch (e) {
//     await cronFail(supabase, "notify-daily", e);
//     throw e;
//   }

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { logEvent } from "./events.js";

export async function cronOk(
  supabase: SupabaseClient,
  fn: string,
  info: Record<string, unknown> = {},
): Promise<void> {
  await logEvent(supabase, "cron.completed", { props: { fn, ok: true, ...info } });
}

export async function cronFail(
  supabase: SupabaseClient,
  fn: string,
  err: unknown,
): Promise<void> {
  const message = String((err as Error)?.message ?? err).slice(0, 500);
  await logEvent(supabase, "cron.failed", { props: { fn, ok: false, error: message } });
}
