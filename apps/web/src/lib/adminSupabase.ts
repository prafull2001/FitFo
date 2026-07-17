import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function getAdminSupabase(): SupabaseClient | null {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) {
    return null;
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isAdminStreakDirectEnabled(): boolean {
  return getAdminSupabase() !== null;
}
