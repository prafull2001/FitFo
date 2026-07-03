import AsyncStorage from "@react-native-async-storage/async-storage";

function completedKey(profileId: string): string {
  return `fitfo.onboarding_review.completed.${profileId}`;
}

function intakeCompletedKey(profileId: string): string {
  return `fitfo.intake_review.completed.${profileId}`;
}

export async function markOnboardingReviewCompleted(profileId: string): Promise<void> {
  await AsyncStorage.setItem(completedKey(profileId), "1");
}

export async function isOnboardingReviewCompleted(profileId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(completedKey(profileId))) === "1";
}

export async function markIntakeReviewCompleted(profileId: string): Promise<void> {
  await AsyncStorage.setItem(intakeCompletedKey(profileId), "1");
}

export async function isIntakeReviewCompleted(profileId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(intakeCompletedKey(profileId))) === "1";
}
