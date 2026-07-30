import {
  BarChart3,
  Bell,
  Briefcase,
  Code2,
  Filter,
  Gauge,
  KeyRound,
  Mail,
  Network,
  Radar,
  Users,
  Dumbbell,
  type LucideIcon,
} from "lucide-react";

export interface AdminNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  description: string;
  category: AdminNavCategory;
}

export type AdminNavCategory =
  | "Users & insights"
  | "Business"
  | "Coaching"
  | "Operations";

export const ADMIN_NAV_CATEGORIES: AdminNavCategory[] = [
  "Users & insights",
  "Business",
  "Coaching",
  "Operations",
];

/** Single source of truth for the admin sidebar + the /admin landing grid. */
export const ADMIN_NAV: AdminNavItem[] = [
  {
    label: "Data board",
    href: "/admin/board",
    icon: Gauge,
    description:
      "The whole company on one page: growth, retention, screen-by-screen usage, coaching, money — every metric with its delta and definition.",
    category: "Users & insights",
  },
  {
    label: "Data",
    href: "/admin/data",
    icon: BarChart3,
    description:
      "PostHog, per-user data dumps, product pulse, revenue, and linked analytics.",
    category: "Users & insights",
  },
  {
    label: "Users",
    href: "/admin/users",
    icon: Users,
    description:
      "Accounts, subscriptions, power users, churn, cancellations, and community submissions.",
    category: "Users & insights",
  },
  {
    label: "Audience",
    href: "/admin/audience",
    icon: Radar,
    description: "Who activates, who sticks, and what’s happening today.",
    category: "Users & insights",
  },
  {
    label: "Business",
    href: "/admin/business",
    icon: Briefcase,
    description: "GMV, ARR pipeline, leads, and operating costs.",
    category: "Business",
  },
  {
    label: "Coaching",
    href: "/admin/coaching",
    icon: Dumbbell,
    description: "Coaches, subscribers, link health, creators, payouts, referrals, and dashboard passwords.",
    category: "Coaching",
  },
  {
    label: "Funnels",
    href: "/admin/2on1-funnel",
    icon: Filter,
    description:
      "Live conversion funnel for the Jacob & Nuno 2:1 landing page: views → Join now → contact → checkout → free trial.",
    category: "Coaching",
  },
  {
    label: "Codes",
    href: "/admin/codes",
    icon: KeyRound,
    description: "Pro codes and coaching claim codes.",
    category: "Coaching",
  },
  {
    label: "Notifications",
    href: "/admin/notifications",
    icon: Bell,
    description: "Send and schedule push broadcasts.",
    category: "Operations",
  },
  {
    label: "Applications",
    href: "/admin/developer-applications",
    icon: Code2,
    description: "Review resumes, intro videos, links, and interview decisions.",
    category: "Operations",
  },
  {
    label: "Outreach",
    href: "/admin/vc-outreach",
    icon: Mail,
    description: "Investor leads and email outreach.",
    category: "Operations",
  },
  {
    label: "Systems",
    href: "/admin/os",
    icon: Network,
    description: "Company operating-system map, task board, and bug/idea intake.",
    category: "Operations",
  },
];
