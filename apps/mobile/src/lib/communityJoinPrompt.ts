import AsyncStorage from "@react-native-async-storage/async-storage";

function pendingKey(profileId: string): string {
  return `fitfo.community_join.pending.${profileId}`;
}

function skippedKey(profileId: string): string {
  return `fitfo.community_join.skipped.${profileId}`;
}

/** Set when a user finishes onboarding — restore the access-code step on relaunch. */
export async function markCommunityJoinPending(profileId: string): Promise<void> {
  await AsyncStorage.setItem(pendingKey(profileId), "1");
}

export async function clearCommunityJoinPending(profileId: string): Promise<void> {
  await AsyncStorage.removeItem(pendingKey(profileId));
}

export async function markCommunityJoinSkipped(profileId: string): Promise<void> {
  await AsyncStorage.multiSet([[skippedKey(profileId), "1"]]);
  await AsyncStorage.removeItem(pendingKey(profileId));
}

export async function isCommunityJoinPending(profileId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(pendingKey(profileId))) === "1";
}

export async function isCommunityJoinSkipped(profileId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(skippedKey(profileId))) === "1";
}
