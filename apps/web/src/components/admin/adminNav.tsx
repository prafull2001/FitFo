import {
  Activity,
  Bell,
  BookOpen,
  ClipboardCheck,
  DollarSign,
  Dumbbell,
  Home,
  Star,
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
    label: "Overview",
    href: "/admin",
    icon: Home,
    description: "All admin tools in one place.",
  },
  {
    label: "App health",
    href: "/admin/dashboard",
    icon: Activity,
    description: "System status, analytics, and embeds.",
  },
  {
    label: "Users",
    href: "/admin/users",
    icon: Users,
    description: "Search accounts, subscriptions, and activity.",
  },
  {
    label: "Creators",
    href: "/admin/creators",
    icon: Star,
    description: "Manage creator profiles for the library.",
  },
  {
    label: "Coaching",
    href: "/admin/coaching",
    icon: Dumbbell,
    description: "Create coaches and set dashboard passwords.",
  },
  {
    label: "Payouts",
    href: "/admin/coaching/payouts",
    icon: DollarSign,
    description: "Track every transaction and what each creator is owed.",
  },
  {
    label: "Library",
    href: "/admin/library",
    icon: BookOpen,
    description: "Ingest and curate the creator workout library.",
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
