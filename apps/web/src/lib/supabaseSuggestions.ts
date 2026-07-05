import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase access for the exercise-suggestion feature WITHOUT any env vars —
 * the web app talks to Supabase with the public anon key, and Row Level
 * Security does all the enforcement:
 *
 *  - Inserts: an RLS policy lets `anon` INSERT into exercise_suggestions
 *    (status forced to 'new'). There is no SELECT policy, so this key can
 *    never read anything back.
 *  - Admin reads: the admin_list_exercise_suggestions() SECURITY DEFINER
 *    function requires ADMIN_RPC_SECRET (checked inside the function), and
 *    the /api/admin route additionally sits behind the admin session cookie.
 *
 * The anon key is public by design (it ships in every Supabase client app);
 * committing it is safe as long as RLS stays deny-by-default.
 */
export const SUPABASE_URL = "https://nxfiwraocvmlrubabcbi.supabase.co";

// The "anon / public" key from Supabase → Project Settings → API keys.
// Public by design — safe to commit; RLS is what enforces access.
export const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im54Zml3cmFvY3ZtbHJ1YmFiY2JpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUwMTQ1MTIsImV4cCI6MjA5MDU5MDUxMn0.KkSi0-7DZcxotOWMdRaIUSi3nPaNvmBD6nso51ODTBw";

// Must match the secret baked into admin_list_exercise_suggestions() in SQL.
export const ADMIN_RPC_SECRET =
  "4d0bf57cb8554915bbff02515fc6a27c331ca4e529f49198";

let client: SupabaseClient | null = null;

export function getSuggestionsClient(): SupabaseClient {
  if (client) return client;
  client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
