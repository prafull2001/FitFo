/**
 * Single switch for all local UI mock data (leaderboard, profile stats, heatmap).
 * Set EXPO_PUBLIC_DEV_MOCK_DATA=true in apps/mobile/.env, then restart Expo.
 */
export const USE_DEV_MOCK_DATA =
  process.env.EXPO_PUBLIC_DEV_MOCK_DATA === "true";
