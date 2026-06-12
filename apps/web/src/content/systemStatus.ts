/**
 * Customer-facing system status. Update this file when something breaks,
 * is degraded, or when you ship a fix users should know about.
 *
 * Live API health is probed on each /status page load; other rows are manual.
 */

export type ServiceStatus =
  | "operational"
  | "degraded"
  | "outage"
  | "maintenance";

export type IncidentLifecycle =
  | "investigating"
  | "identified"
  | "monitoring"
  | "resolved";

export interface SystemComponent {
  id: string;
  name: string;
  description: string;
  /** Manual status, overridden when `probeKey` is set and the probe fails. */
  status: ServiceStatus;
  /** When set, /status probes this dependency on each request. */
  probeKey?: "api";
}

export interface IncidentUpdate {
  at: string;
  message: string;
}

export interface StatusIncident {
  id: string;
  title: string;
  status: IncidentLifecycle;
  impact: ServiceStatus;
  startedAt: string;
  resolvedAt?: string;
  affectedComponents: string[];
  updates: IncidentUpdate[];
}

export const SYSTEM_COMPONENTS: SystemComponent[] = [
  {
    id: "mobile-app",
    name: "Fitfo iOS app",
    description: "Workout logging, scheduling, and in-app coach on iPhone.",
    status: "operational",
  },
  {
    id: "api",
    name: "Fitfo API",
    description: "Syncs workouts, accounts, imports, and subscriptions.",
    status: "operational",
    probeKey: "api",
  },
  {
    id: "video-import",
    name: "TikTok & Reel imports",
    description: "Turning shared videos into structured workout plans.",
    status: "operational",
  },
  {
    id: "sms-auth",
    name: "SMS sign-in",
    description: "Phone verification codes for login and signup.",
    status: "operational",
  },
  {
    id: "subscriptions",
    name: "Subscriptions & billing",
    description: "Free trial, Fitfo Pro, and purchase restore.",
    status: "operational",
  },
  {
    id: "ai-coach",
    name: "AI workout coach",
    description: "In-session coaching and chat during workouts.",
    status: "operational",
  },
];

/**
 * Active + recent incidents. Prepend new ones; move resolved items down and
 * set `resolvedAt` when the fix ships.
 */
export const STATUS_INCIDENTS: StatusIncident[] = [
  {
    id: "2026-06-12-v2-rollout",
    title: "Fitfo v2 rollout: auth & billing fixes in progress",
    status: "resolved",
    impact: "outage",
    startedAt: "2026-06-12T00:00:00.000Z",
    resolvedAt: "2026-06-12T22:00:00.000Z",
    affectedComponents: [
      "mobile-app",
      "api",
      "sms-auth",
      "subscriptions",
      "video-import",
      "ai-coach",
    ],
    updates: [
      {
        at: "2026-06-12T22:00:00.000Z",
        message:
          "All systems are operational. SMS sign-in, subscriptions, imports, and the iOS app are back to normal.",
      },
      {
        at: "2026-06-12T18:00:00.000Z",
        message:
          "SMS sign-in and subscriptions are currently broken. We are pushing Fitfo v2 and working through fixes across all systems. Please be patient while we fix everything.",
      },
      {
        at: "2026-06-12T00:00:00.000Z",
        message:
          "We started the v2 rollout. Some features may behave unexpectedly while we patch auth, payments, and core app flows. Please be patient while we fix things.",
      },
    ],
  },
];

export const STATUS_PAGE_META = {
  lastReviewedAt: "2026-06-12T22:00:00.000Z",
  supportEmail: "nirv@fitfo.app",
} as const;
