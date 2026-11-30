import {
  BarChart3,
  BookOpen,
  ClipboardList,
  FileQuestion,
  GraduationCap,
  Home,
  Layers,
  LineChart,
  Scale,
  ScrollText,
  Settings,
  ShieldQuestion,
  ShieldCheck,
  Target,
  Accessibility,
  Users,
  type LucideIcon,
} from "lucide-react";

import type { Role } from "@/auth/AuthProvider";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Also shown in the mobile bottom bar (max 5 per role). */
  mobile?: boolean;
  /** Shorter label for the mobile bottom bar. */
  short?: string;
  end?: boolean;
}

export const NAV: Record<Role, { section?: string; items: NavItem[] }[]> = {
  admin: [
    { items: [{ to: "/admin", label: "Overview", icon: Home, mobile: true, end: true }] },
    {
      section: "People",
      items: [
        { to: "/admin/users", label: "Users", icon: Users, mobile: true },
        { to: "/admin/provisions", label: "PwD provisions", icon: Accessibility },
      ],
    },
    {
      section: "Academics",
      items: [
        { to: "/admin/academics", label: "Programmes & terms", icon: GraduationCap },
        { to: "/admin/courses", label: "Courses", icon: BookOpen, mobile: true },
        { to: "/admin/classes", label: "Classes & enrolment", short: "Classes", icon: Layers, mobile: true },
      ],
    },
    {
      section: "Governance",
      items: [
        { to: "/admin/attainment", label: "Attainment", icon: Target },
        { to: "/admin/quality", label: "Assessment quality", icon: Scale },
        { to: "/admin/integrity", label: "Writing integrity", icon: ShieldQuestion },
        { to: "/admin/settings", label: "Institute & privacy", short: "Settings", icon: ShieldCheck, mobile: true },
        { to: "/admin/audit", label: "Audit log", icon: ScrollText },
      ],
    },
  ],
  faculty: [
    { items: [{ to: "/faculty", label: "Home", icon: Home, mobile: true, end: true }] },
    {
      section: "Teach",
      items: [
        { to: "/faculty/courses", label: "My courses", short: "Courses", icon: BookOpen, mobile: true },
        { to: "/faculty/questions", label: "Question bank", short: "Questions", icon: FileQuestion, mobile: true },
        { to: "/faculty/assessments", label: "Assessments", icon: ClipboardList, mobile: true },
      ],
    },
    {
      section: "Understand",
      items: [
        { to: "/faculty/students", label: "Students", icon: Users, mobile: true },
        { to: "/faculty/attainment", label: "Attainment", icon: Target },
      ],
    },
  ],
  student: [
    {
      items: [
        { to: "/student", label: "Home", icon: Home, mobile: true, end: true },
        { to: "/student/assessments", label: "Tests", icon: ClipboardList, mobile: true },
        { to: "/student/results", label: "Results", icon: BarChart3, mobile: true },
        { to: "/student/progress", label: "Progress", icon: LineChart, mobile: true },
        { to: "/student/privacy", label: "My data", icon: ShieldCheck, mobile: true },
      ],
    },
  ],
};

export const ACCOUNT_ITEM: NavItem = { to: "/account", label: "Account", icon: Settings };

export const ROLE_LABEL: Record<Role, string> = { admin: "Administrator", faculty: "Faculty", student: "Student" };
