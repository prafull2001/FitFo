import type { LucideIcon } from "lucide-react";
import {
  Brain,
  BriefcaseBusiness,
  CalendarDays,
  Globe2,
  ImagePlus,
  Inbox,
  LayoutDashboard,
  LineChart,
  Settings2,
  Users,
  UsersRound,
  Video,
  UserRound,
} from "lucide-react";
import type { DashboardIntent, DashboardView } from "./viewKeys";

export type NavItem = {
  key: DashboardView;
  label: string;
  icon: LucideIcon;
  count?: number;
  badgeTone?: "accent" | "danger";
  /** Extra views that should keep this item highlighted (e.g. merged sub-tabs). */
  matchViews?: DashboardView[];
};

export type NavSection = {
  id: DashboardIntent;
  label: string;
  icon: LucideIcon;
  defaultView: DashboardView;
  items: NavItem[];
};

export function buildNavSections(opts: {
  unreadMessages: number;
  clientsAtRisk: number;
  plansNeedingReview: number;
  missingDailyLogs?: number;
  /** Scheduled calls still waiting on a client to confirm. */
  callsAwaitingClient?: number;
  brainEnabled: boolean;
}): NavSection[] {
  const coaching: NavItem[] = [
    {
      key: "inbox",
      label: "Inbox",
      icon: Inbox,
      count: opts.unreadMessages,
      badgeTone: "accent",
    },
    {
      key: "clients",
      label: "Clients",
      icon: Users,
      count: opts.clientsAtRisk,
      badgeTone: "danger",
      // Check-ins and Plans are now sub-tabs inside the Clients view.
      matchViews: ["checkins", "plans"],
    },
    { key: "calls", label: "Calls", icon: Video },
    {
      key: "schedule",
      label: "Schedule",
      icon: CalendarDays,
      count: opts.callsAwaitingClient,
      badgeTone: "accent",
    },
  ];

  const tools: NavItem[] = [
    ...(opts.brainEnabled
      ? ([{ key: "brain" as const, label: "Brain", icon: Brain }] satisfies NavItem[])
      : []),
    { key: "growth", label: "Growth", icon: LineChart },
    { key: "materials", label: "Materials", icon: ImagePlus },
  ];

  const sections = [
    {
      id: "hub",
      label: "Coach Hub",
      icon: LayoutDashboard,
      defaultView: "today",
      items: [],
    },
    {
      id: "coaching",
      label: "Coach clients",
      icon: UsersRound,
      defaultView: "inbox",
      items: coaching,
    },
    {
      id: "business",
      label: "Build your business",
      icon: BriefcaseBusiness,
      defaultView: "growth",
      items: tools.map((item) =>
        item.key === "growth" ? { ...item, matchViews: ["webinars"] } : item,
      ),
    },
    {
      id: "settings",
      label: "Settings",
      icon: Settings2,
      defaultView: "profile",
      items: [
        // Payouts tab hidden for now (Stripe payouts still in beta).
        {
          key: "profile",
          label: "Profile & settings",
          icon: UserRound,
          matchViews: ["payouts"],
        } satisfies NavItem,
        {
          key: "landing",
          label: "Public page",
          icon: Globe2,
        } satisfies NavItem,
      ],
    },
  ] satisfies NavSection[];

  return sections;
}

export const VIEW_TITLES: Record<DashboardView, string> = {
  today: "Coach Hub",
  inbox: "Inbox",
  clients: "Clients",
  checkins: "Check-ins",
  plans: "Plans",
  calls: "Calls",
  schedule: "Schedule",
  webinars: "Growth",
  brain: "Brain",
  growth: "Growth",
  materials: "Materials",
  payouts: "Payouts",
  profile: "Profile & settings",
  landing: "Public page",
};

export const VIEW_CATEGORIES: Record<DashboardView, string> = {
  today: "Home",
  inbox: "Coach clients",
  clients: "Coach clients",
  checkins: "Coach clients",
  plans: "Coach clients",
  calls: "Coach clients",
  schedule: "Coach clients",
  webinars: "Build your business",
  brain: "Build your business",
  growth: "Build your business",
  materials: "Build your business",
  payouts: "Settings",
  profile: "Settings",
  landing: "Settings",
};
