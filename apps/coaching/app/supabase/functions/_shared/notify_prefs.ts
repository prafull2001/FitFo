// Notification preferences gate. One place every push / email sender checks
// before delivering, so a muted category or a disabled channel is respected
// everywhere. The in-app bell is NOT gated here (it always shows everything).
//
// Categories are coarse, user-friendly groupings (not raw event kinds) so the
// settings UI stays short. Senders pass the category for what they're sending.

// deno-lint-ignore-file no-explicit-any

export type OwnerType = "client" | "coach";

// Keep these keys in sync with the SPA NotificationSettings component.
export const CLIENT_CATEGORIES = ["program", "reminders", "messages", "community"] as const;
export const COACH_CATEGORIES = ["new_members", "approvals", "client_messages", "weekly_review"] as const;

export async function getNotifyPrefs(supabase: any, ownerType: OwnerType, ownerId: string) {
  try {
    const { data } = await supabase
      .from("notification_prefs")
      .select("push_enabled, email_enabled, muted_categories")
      .eq("owner_type", ownerType)
      .eq("owner_id", ownerId)
      .maybeSingle();
    // Default: everything on (opt-out model).
    return data ?? { push_enabled: true, email_enabled: true, muted_categories: [] as string[] };
  } catch {
    return { push_enabled: true, email_enabled: true, muted_categories: [] as string[] };
  }
}

// True if this owner should receive a delivery on `channel` for `category`.
export async function allowsChannel(
  supabase: any,
  ownerType: OwnerType,
  ownerId: string,
  channel: "push" | "email",
  category?: string | null,
): Promise<boolean> {
  const p = await getNotifyPrefs(supabase, ownerType, ownerId);
  if (channel === "push" && !p.push_enabled) return false;
  if (channel === "email" && !p.email_enabled) return false;
  if (category && Array.isArray(p.muted_categories) && p.muted_categories.includes(category)) return false;
  return true;
}
