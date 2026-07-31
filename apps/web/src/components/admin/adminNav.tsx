import {
  Bell,
  Briefcase,
  Code2,
  Filter,
  Gauge,
  Banknote,
  KeyRound,
  Mail,
  Megaphone,
  MessageSquareText,
  Network,
  Radar,
  Trophy,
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
    label: "Data",
    href: "/admin/board",
    icon: Gauge,
    description:
      "Company metrics, coaching ops, PostHog, and per-user lookups — the full data board on one page.",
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
    label: "Challenges",
    href: "/admin/challenges",
    icon: Trophy,
    description:
      "Drop Challenge of the week, end it, and track joins + progress.",
    category: "Operations",
  },
  {
    label: "Notifications",
    href: "/admin/notifications",
    icon: Bell,
    description: "Send and schedule push broadcasts.",
    category: "Operations",
  },
  {
    label: "Payouts",
    href: "/admin/payouts",
    icon: Banknote,
    description:
      "Send a one-off payment to a creator over Stripe Connect — three-stage authorization before money moves.",
    category: "Business",
  },
  {
    label: "Campaigns",
    href: "/admin/campaigns",
    icon: Megaphone,
    description:
      "SMS and email campaigns to any audience — all users, a coach's roster, one community, or hand-picked people. Also messages one person.",
    category: "Operations",
  },
  {
    label: "SMS",
    href: "/admin/sms",
    icon: MessageSquareText,
    description:
      "Telnyx 10DLC channel health: opt-outs, inbound STOP/START replies, and blast delivery.",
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
