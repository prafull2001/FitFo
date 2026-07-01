const PREFIX = "[FitFo Chat]";

export function logChatDebug(
  event: string,
  detail?: Record<string, unknown> | string | null,
): void {
  if (detail === undefined || detail === null) {
    console.log(PREFIX, event);
    return;
  }
  console.log(PREFIX, event, detail);
}

export function logChatError(
  event: string,
  error: unknown,
  detail?: Record<string, unknown>,
): void {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "unknown_error";
  console.warn(PREFIX, event, { ...detail, message, error });
}
