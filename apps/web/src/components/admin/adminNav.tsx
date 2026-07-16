import {
  Bell,
  Briefcase,
  KeyRound,
  Mail,
  Mic,
  Network,
  PieChart,
  UserMinus,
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
    label: "Users",
    href: "/admin/users",
    icon: Users,
    description: "Accounts, subscriptions, cancellations, and community submissions.",
    category: "Users & insights",
  },
  {
    label: "Churn",
    href: "/admin/churn",
    icon: UserMinus,
    description: "Who cancelled Pro or coaching, their history, and why they left.",
    category: "Users & insights",
  },
  {
    label: "Audience",
    href: "/admin/audience",
    icon: PieChart,
    description: "Demographics, engagement, and growth.",
    category: "Users & insights",
  },
  {
    label: "Power users",
    href: "/admin/power-users",
    icon: Mic,
    description: "Most active users ranked for user-interview outreach.",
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
    description: "Coaches, applications, subscribers, creators, payouts, referrals, and dashboard passwords.",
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
