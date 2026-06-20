import {
  Activity,
  Bell,
  BookOpen,
  ClipboardCheck,
  Dumbbell,
  Home,
  LayoutDashboard,
  Sparkles,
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
    icon: Sparkles,
    description: "Manage creator profiles for the library.",
  },
  {
    label: "Coach portal",
    href: "/coaching",
    icon: LayoutDashboard,
    description: "Coach sign-in and client dashboard.",
  },
  {
    label: "Coaching admin",
    href: "/admin/coaching",
    icon: Dumbbell,
    description: "Create coaches and set dashboard passwords.",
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
