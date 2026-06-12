import {
  SYSTEM_COMPONENTS,
  type ServiceStatus,
  type SystemComponent,
} from "@/content/systemStatus";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const HEALTH_TIMEOUT_MS = 4_000;

export type ProbeResult = "ok" | "fail" | "skipped";

export interface ResolvedComponent extends SystemComponent {
  source: "manual" | "probe";
}

async function probeApiHealth(): Promise<ProbeResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE}/health`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      return "fail";
    }
    const payload = (await response.json()) as { status?: string };
    return payload.status === "ok" ? "ok" : "fail";
  } catch {
    return "fail";
  } finally {
    clearTimeout(timeout);
  }
}

function degradeStatus(current: ServiceStatus): ServiceStatus {
  if (current === "outage" || current === "maintenance") {
    return current;
  }
  return "degraded";
}

export async function resolveSystemComponents(): Promise<{
  components: ResolvedComponent[];
  apiProbe: ProbeResult;
}> {
  const apiProbe = await probeApiHealth();

  const components = SYSTEM_COMPONENTS.map((component) => {
    if (component.probeKey !== "api") {
      return { ...component, source: "manual" as const };
    }

    if (apiProbe === "ok") {
      return { ...component, source: "probe" as const };
    }

    return {
      ...component,
      status: degradeStatus(component.status),
      source: "probe" as const,
    };
  });

  return { components, apiProbe };
}

const STATUS_RANK: Record<ServiceStatus, number> = {
  operational: 0,
  maintenance: 1,
  degraded: 2,
  outage: 3,
};

export function worstStatus(statuses: ServiceStatus[]): ServiceStatus {
  return statuses.reduce<ServiceStatus>(
    (worst, status) =>
      STATUS_RANK[status] > STATUS_RANK[worst] ? status : worst,
    "operational",
  );
}

export function formatStatusLabel(status: ServiceStatus): string {
  switch (status) {
    case "operational":
      return "Operational";
    case "degraded":
      return "Degraded";
    case "outage":
      return "Outage";
    case "maintenance":
      return "Maintenance";
  }
}

export function formatIncidentStatus(status: string): string {
  switch (status) {
    case "investigating":
      return "Investigating";
    case "identified":
      return "Identified";
    case "monitoring":
      return "Monitoring";
    case "resolved":
      return "Resolved";
    default:
      return status;
  }
}

export function formatStatusTimestamp(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}
