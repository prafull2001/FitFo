/** Lazy-load Agora so Expo Go / builds without native linking can still boot. */
import Constants, { ExecutionEnvironment } from "expo-constants";

export type AgoraNativeModule = typeof import("react-native-agora");

let cached: AgoraNativeModule | null | undefined;

export async function loadAgoraNative(): Promise<AgoraNativeModule | null> {
  if (cached !== undefined) return cached;
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    cached = null;
    return null;
  }
  try {
    cached = await import("react-native-agora");
    return cached;
  } catch {
    cached = null;
    return null;
  }
}
