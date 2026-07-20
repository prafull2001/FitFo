import type { LucideIcon } from "lucide-react";
import {
  Brain,
  CalendarCheck,
  ClipboardList,
  ImagePlus,
  Inbox,
  LineChart,
  Megaphone,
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
    },
    {
      key: "checkins",
      label: "Check-ins",
      icon: CalendarCheck,
      count: opts.missingDailyLogs,
      badgeTone: "accent",
    },
    {
      key: "plans",
      label: "Plans",
      icon: ClipboardList,
      count: opts.plansNeedingReview,
      badgeTone: "accent",
    },
    { key: "calls", label: "Calls", icon: Video },
    { key: "webinars", label: "Outreach", icon: Megaphone },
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
  webinars: "Outreach",
  brain: "Brain",
  growth: "Growth",
  materials: "Materials",
  payouts: "Payouts",
  profile: "Profile",
  landing: "Landing page",
};
