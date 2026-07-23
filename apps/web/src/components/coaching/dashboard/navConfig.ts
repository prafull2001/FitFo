import type { LucideIcon } from "lucide-react";
import {
  Brain,
  ImagePlus,
  Inbox,
  LineChart,
  Sun,
  Users,
  Video,
  UserRound,
  Wallet,
} from "lucide-react";
import type { DashboardView } from "./viewKeys";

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
  id: string;
  label?: string;
  items: NavItem[];
};

export function buildNavSections(opts: {
  unreadMessages: number;
  clientsAtRisk: number;
  plansNeedingReview: number;
  missingDailyLogs?: number;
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
      id: "home",
      items: [{ key: "today", label: "Today", icon: Sun } satisfies NavItem],
    },
    { id: "coaching", label: "Coaching", items: coaching },
    { id: "tools", label: "Tools", items: tools },
    {
      id: "account",
      label: "Account",
      items: [
        { key: "payouts", label: "Payouts", icon: Wallet } satisfies NavItem,
        { key: "profile", label: "Profile", icon: UserRound } satisfies NavItem,
      ],
    },
  ] satisfies NavSection[];

  return sections.filter((s) => s.items.length > 0);
}

export const VIEW_TITLES: Record<DashboardView, string> = {
  today: "",
  inbox: "Inbox",
  clients: "Clients",
  checkins: "Check-ins",
  plans: "Plans",
  calls: "Calls",
  webinars: "Growth",
  brain: "Brain",
  growth: "Growth",
  materials: "Materials",
  payouts: "Payouts",
  profile: "Profile",
  landing: "Landing page",
};
