import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY_PREFIX = "@fitfo:followed-creators:v2:";
const LEGACY_KEY_PREFIX = "@fitfo:followed-creators:v1:";

export interface FollowedCreatorRef {
  id: string;
  handle: string;
}

function legacyStorageKey(userId: string): string {
  return `${LEGACY_KEY_PREFIX}${userId.trim() || "guest"}`;
}

function storageKey(userId: string): string {
  return `${KEY_PREFIX}${userId.trim() || "guest"}`;
}

function normalizeHandle(handle: string): string {
  return handle.replace(/^@/, "").trim().toLowerCase();
}

function dedupeRefs(refs: FollowedCreatorRef[]): FollowedCreatorRef[] {
  const byId = new Map<string, FollowedCreatorRef>();
  for (const ref of refs) {
    const id = ref.id.trim();
    if (!id) continue;
    byId.set(id, {
      id,
      handle: normalizeHandle(ref.handle),
    });
  }
  return [...byId.values()];
}

function parseStoredRefs(parsed: unknown): FollowedCreatorRef[] {
  if (!Array.isArray(parsed)) {
    return [];
  }
  if (parsed.every((item) => typeof item === "string")) {
    return (parsed as string[])
      .filter((id) => typeof id === "string" && id.trim().length > 0)
      .map((id) => ({ id: id.trim(), handle: "" }));
  }
  return parsed
    .filter(
      (item): item is { id: unknown; handle?: unknown } =>
        Boolean(item) && typeof item === "object",
    )
    .map((item) => ({
      id: String((item as { id: unknown }).id ?? "").trim(),
      handle: normalizeHandle(String((item as { handle?: unknown }).handle ?? "")),
    }))
    .filter((ref) => ref.id.length > 0);
}

export async function readFollowedCreators(
  userId: string,
): Promise<FollowedCreatorRef[]> {
  const v2Raw = await AsyncStorage.getItem(storageKey(userId));
  if (v2Raw) {
    try {
      return dedupeRefs(parseStoredRefs(JSON.parse(v2Raw)));
    } catch {
      return [];
    }
  }

  const legacyRaw = await AsyncStorage.getItem(legacyStorageKey(userId));
  if (!legacyRaw) {
    return [];
  }

  try {
    const refs = dedupeRefs(parseStoredRefs(JSON.parse(legacyRaw)));
    if (refs.length > 0) {
      await writeFollowedCreators(userId, refs);
      await AsyncStorage.removeItem(legacyStorageKey(userId));
    }
    return refs;
  } catch {
    return [];
  }
}

export async function writeFollowedCreators(
  userId: string,
  refs: FollowedCreatorRef[],
): Promise<void> {
  await AsyncStorage.setItem(
    storageKey(userId),
    JSON.stringify(dedupeRefs(refs)),
  );
}

export function creatorMatchesFollow(
  creator: { id: string; handle: string },
  refs: FollowedCreatorRef[],
): boolean {
  const handle = normalizeHandle(creator.handle);
  return refs.some(
    (ref) =>
      ref.id === creator.id ||
      (handle.length > 0 &&
        ref.handle.length > 0 &&
        ref.handle === handle),
  );
}

export async function migrateGuestFollowsToUser(
  userId: string,
): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed) return;

  const [guest, user] = await Promise.all([
    readFollowedCreators("guest"),
    readFollowedCreators(trimmed),
  ]);
  if (guest.length === 0) return;

  await writeFollowedCreators(trimmed, dedupeRefs([...user, ...guest]));
  await AsyncStorage.removeItem(storageKey("guest"));
}
