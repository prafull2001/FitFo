import { posthog } from "./posthog";

type CommunityAnalyticsProperties = Record<
  string,
  string | number | boolean | null | undefined
>;

function clean(properties: CommunityAnalyticsProperties) {
  return Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  ) as Record<string, string | number | boolean | null>;
}

export function trackCommunityIntakeStarted() {
  posthog.capture("community30_intake_started");
}

export function trackCommunityWorkoutStarted(
  properties: CommunityAnalyticsProperties,
) {
  posthog.capture("community30_workout_started", clean(properties));
}

export function captureCommunityProgrammingError(
  stage: string,
  error: unknown,
) {
  const exception = error instanceof Error ? error : new Error(String(error));
  posthog.capture("$exception", {
    $exception_type: exception.name,
    $exception_message: exception.message,
    $exception_stack_trace_raw: exception.stack ?? null,
    feature: "community_programming",
    stage,
  });
}
