import {
  Bell,
  Briefcase,
  Clapperboard,
  DollarSign,
  Dumbbell,
  KeyRound,
  Lightbulb,
  Mail,
  PieChart,
  Receipt,
  Shield,
  UserCheck,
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
    label: "Audience",
    href: "/admin/audience",
    icon: PieChart,
    description:
      "Who our users are and how they train — demographics, engagement, and growth insights.",
  },
  {
    label: "Business",
    href: "/admin/business",
    icon: Briefcase,
    description: "GMV, ARR pipeline, and every lead to close across creators.",
  },
  {
    label: "Costs",
    href: "/admin/costs",
    icon: Receipt,
    description: "Track company spend, burn rate, and operating costs.",
  },
  {
    label: "Coaching",
    href: "/admin/coaching",
    icon: Dumbbell,
    description: "Manage coaches and dashboard passwords.",
  },
  {
    label: "Codes",
    href: "/admin/codes",
    icon: KeyRound,
    description: "Create FitFo Pro codes and coaching claim codes.",
  },
  {
    label: "Subscribers",
    href: "/admin/coaching/subscribers",
    icon: UserCheck,
    description:
      "Everyone paying for a coach — codes, activity, access control, and messaging.",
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
    label: "Notifications",
    href: "/admin/notifications",
    icon: Bell,
    description: "Send and schedule push broadcasts.",
  },
  {
    label: "Outreach",
    href: "/admin/vc-outreach",
    icon: Mail,
    description: "Investor lead list + email outreach via Resend.",
  },
  {
    label: "Suggestions",
    href: "/admin/exercise-suggestions",
    icon: Lightbulb,
    description:
      "Community exercise submissions — review and decide what enters the catalog.",
  },
  {
    label: "Moderators",
    href: "/admin/moderator-applications",
    icon: Shield,
    description:
      "Community moderator applications — vet applicants before granting access.",
  },
];
