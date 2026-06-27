import {
  Bell,
  Clapperboard,
  ClipboardCheck,
  DollarSign,
  Dumbbell,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface AdminNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  description: string;
}

/** Single source of truth for the admin sidebar + the /admin landing grid. */
export const ADMIN_NAV: AdminNavItem[] = [
  {
    label: "Users",
    href: "/admin/users",
    icon: Users,
    description: "Search accounts, subscriptions, and activity.",
  },
  {
    label: "Coaching",
    href: "/admin/coaching",
    icon: Dumbbell,
    description: "Manage coaches and dashboard passwords.",
  },
  {
    label: "Creators",
    href: "/admin/creators",
    icon: Clapperboard,
    description:
      "Add coaches, run TikTok pipeline, edit profiles, and feed the mobile app.",
  },
  {
    label: "Payouts",
    href: "/admin/coaching/payouts",
    icon: DollarSign,
    description: "Creator earnings, platform fees, and payout status.",
  },
  {
    label: "Review",
    href: "/admin/review",
    icon: ClipboardCheck,
    description: "Review parsed workouts before they go live.",
  },
  {
    label: "Notifications",
    href: "/admin/notifications",
    icon: Bell,
    description: "Send and schedule push broadcasts.",
  },
];
