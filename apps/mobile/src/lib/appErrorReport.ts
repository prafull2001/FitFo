import { Platform } from "react-native";
import * as Device from "expo-device";
import * as Localization from "expo-localization";

import { getApiBaseUrl } from "./api";
import { getAppVersionPlatform, getNativeAppVersion } from "./appVersion";

const REPORT_TIMEOUT_MS = 8_000;

export interface AppErrorReportInput {
  errorType: string;
  errorMessage?: string | null;
  errorStack?: string | null;
  userId?: string | null;
  userEmail?: string | null;
  userName?: string | null;
  notifySupport?: boolean;
}

function getApproximateArea(): string {
  const locales = Localization.getLocales?.() ?? [];
  const calendars = Localization.getCalendars?.() ?? [];
  const region = locales[0]?.regionCode;
  const timezone = calendars[0]?.timeZone ?? Localization.timezone;
  const language = locales[0]?.languageCode;
  return [region, timezone, language].filter(Boolean).join(" · ") || "unknown";
}

function getDeviceLabel(): { model: string; os: string } {
  const model = Device.modelName || Device.deviceName || "unknown device";
  const osName = Device.osName || Platform.OS;
  const osVersion = Device.osVersion || Platform.Version?.toString?.() || "";
  return {
    model,
    os: osVersion ? `${osName} ${osVersion}` : osName,
  };
}

export type LiveStatusLevel = "operational" | "degraded" | "outage" | "maintenance";

export interface LivePublicStatus {
  overall_status: LiveStatusLevel;
  status_url: string;
  checked_at?: string;
}

export async function fetchLivePublicStatus(): Promise<LivePublicStatus | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_000);
  try {
    const res = await fetch(`${getApiBaseUrl()}/status/public`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as LivePublicStatus;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function submitAppErrorReport(
  input: AppErrorReportInput,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REPORT_TIMEOUT_MS);
  const device = getDeviceLabel();

  try {
    const res = await fetch(`${getApiBaseUrl()}/feedback/app-error`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        error_type: input.errorType,
        error_message: input.errorMessage ?? null,
        error_stack: input.errorStack ?? null,
        app_version: getNativeAppVersion(),
        platform: getAppVersionPlatform(),
        device_model: device.model,
        device_os_version: device.os,
        approximate_area: getApproximateArea(),
        user_id: input.userId ?? null,
        user_email: input.userEmail ?? null,
        user_name: input.userName ?? null,
        notify_support: Boolean(input.notifySupport),
      }),
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const json = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return Boolean(json?.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function liveStatusHeadline(status: LiveStatusLevel): string {
  switch (status) {
    case "operational":
      return "All systems operational";
    case "degraded":
      return "Some systems degraded";
    case "outage":
      return "Major outage in progress";
    case "maintenance":
      return "Scheduled maintenance";
    default:
      return "Checking system status";
  }
}
