import {
  Bell,
  Briefcase,
  DollarSign,
  Dumbbell,
  KeyRound,
  Lightbulb,
  Mail,
  PieChart,
  Receipt,
  Shield,
  Users,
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
  | "Creators & content"
  | "Operations";

export const ADMIN_NAV_CATEGORIES: AdminNavCategory[] = [
  "Users & insights",
  "Business",
  "Coaching",
  "Creators & content",
  "Operations",
];

/** Single source of truth for the admin sidebar + the /admin landing grid. */
export const ADMIN_NAV: AdminNavItem[] = [
  {
    label: "Users",
    href: "/admin/users",
    icon: Users,
    description: "Accounts, subscriptions, and activity.",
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
    label: "Business",
    href: "/admin/business",
    icon: Briefcase,
    description: "GMV, ARR pipeline, and lead tracking.",
    category: "Business",
  },
  {
    label: "Costs",
    href: "/admin/costs",
    icon: Receipt,
    description: "Spend, burn rate, and operating costs.",
    category: "Business",
  },
  {
    label: "Coaching",
    href: "/admin/coaching",
    icon: Dumbbell,
    description: "Coaches, applications, subscribers, creators, and dashboard passwords.",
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
    label: "Payouts",
    href: "/admin/coaching/payouts",
    icon: DollarSign,
    description: "Earnings, fees, and payout status.",
    category: "Coaching",
  },
  {
    label: "Suggestions",
    href: "/admin/exercise-suggestions",
    icon: Lightbulb,
    description: "Review community exercise submissions.",
    category: "Creators & content",
  },
  {
    label: "Moderators",
    href: "/admin/moderator-applications",
    icon: Shield,
    description: "Vet moderator applications.",
    category: "Creators & content",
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
];
