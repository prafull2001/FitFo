export function buildWorkoutReadyNotificationCopy(args: {
  title: string;
  creatorHandle: string | null;
}): { title: string; body: string } {
  const cleanTitle = args.title.trim() || "Your workout";
  const body = args.creatorHandle
    ? `${args.creatorHandle}'s ${cleanTitle} is ready to save.`
    : `${cleanTitle} is ready to save.`;
  return {
    title: "Your workout's ready",
    body,
  };
}
