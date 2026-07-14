import {
  SYSTEM_COMPONENTS,
  type ServiceStatus,
  type SystemComponent,
} from "@/content/systemStatus";
import { fetchPublicStatus } from "@/lib/publicStatus";

export interface ResolvedComponent extends SystemComponent {
  source: "manual" | "live";
}

export async function resolveSystemComponents(): Promise<{
  components: ResolvedComponent[];
  publicStatus: Awaited<ReturnType<typeof fetchPublicStatus>>;
}> {
  const publicStatus = await fetchPublicStatus();
  const liveChecks = publicStatus?.live_checks ?? {};

  return {
    publicStatus,
    components: SYSTEM_COMPONENTS.map((component) => {
      const live = liveChecks[component.id] as ServiceStatus | undefined;
      if (!live) {
        return { ...component, source: "manual" as const };
      }
      const rank: Record<ServiceStatus, number> = {
        operational: 0,
        maintenance: 1,
        degraded: 2,
        outage: 3,
      };
      const merged =
        rank[live] > rank[component.status] ? live : component.status;
      return {
        ...component,
        status: merged,
        source: rank[live] > rank[component.status] ? ("live" as const) : ("manual" as const),
      };
    }),
  };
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
