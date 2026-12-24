export const dynamic = "force-dynamic";

import Link from "next/link";
import {
  CalendarCheck,
  UserCheck,
  Users,
  Receipt,
  User,
  MessageSquare,
  ArrowRight,
  ShieldCheck,
  Sparkles,
  BookOpen,
  FileSpreadsheet,
  FileText,
  GraduationCap,
} from "lucide-react";

export const metadata = {
  title: "More Workspace Services | SchoolMitra ERP",
  description: "Secondary services, leave queue, PTM, payroll, and faculty profile.",
};

interface MoreItem {
  title: string;
  description: string;
  href: string;
  icon: React.ElementType;
  color: string;
  badge?: string;
}

const MORE_SECTIONS: { category: string; items: MoreItem[] }[] = [
  {
    category: "Academics & Authoring",
    items: [
      {
        title: "Homework & Assignments",
        description: "Author, publish, target sections, and grade student submissions.",
        href: "/teacher/homework",
        icon: BookOpen,
        color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
        badge: "Authoring",
      },
      {
        title: "Syllabus & Curriculum Tracker",
        description: "Track NCERT / Board chapter progress and mark topic coverage.",
        href: "/teacher/syllabus",
        icon: FileSpreadsheet,
        color: "text-indigo-400 bg-indigo-500/10 border-indigo-500/20",
      },
      {
        title: "Classes & My Day Timetable",
        description: "Live schedule, rosters, report card matrix, and lesson plan authoring.",
        href: "/teacher/classes",
        icon: GraduationCap,
        color: "text-amber-400 bg-amber-500/10 border-amber-500/20",
      },
    ],
  },
  {
    category: "Operations & Attendance",
    items: [
      {
        title: "Attendance Register",
        description: "Full classroom roll call register and monthly attendance logs.",
        href: "/teacher/attendance",
        icon: CalendarCheck,
        color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
      },
      {
        title: "Student Leave Queue",
        description: "Approve or decline medical and casual leave requests from parents.",
        href: "/teacher/attendance?tab=leaves",
        icon: UserCheck,
        color: "text-amber-500 bg-amber-500/10 border-amber-500/20",
      },
      {
        title: "Absence Substitutions",
        description: "Request absence coverage and respond to incoming substitution requests.",
        href: "/teacher/classes?tab=substitutions",
        icon: Users,
        color: "text-indigo-400 bg-indigo-500/10 border-indigo-500/20",
      },
    ],
  },
  {
    category: "Communication & Community",
    items: [
      {
        title: "Parent-Teacher Meetings (PTM)",
        description: "View booked consultation slots, notes, and mark sessions held.",
        href: "/teacher/ptm",
        icon: Users,
        color: "text-purple-500 bg-purple-500/10 border-purple-500/20",
      },
      {
        title: "Question Bank",
        description: "Create, tag, and filter reusable questions across chapters.",
        href: "/teacher/question-bank",
        icon: BookOpen,
        color: "text-blue-500 bg-blue-500/10 border-blue-500/20",
      },
      {
        title: "Question Papers",
        description: "Assemble structured exam papers from your question bank.",
        href: "/teacher/question-papers",
        icon: FileText,
        color: "text-indigo-500 bg-indigo-500/10 border-indigo-500/20",
      },
      {
        title: "Exam Seating & Duties",
        description: "View assigned invigilation rooms and student seating grids.",
        href: "/teacher/exam-seating",
        icon: CalendarCheck,
        color: "text-emerald-500 bg-emerald-500/10 border-emerald-500/20",
      },
      {
        title: "Parent Messages",
        description: "Direct academic inquiry threads with enrolled student guardians.",
        href: "/teacher/messages",
        icon: MessageSquare,
        color: "text-teal-400 bg-teal-500/10 border-teal-500/20",
      },
    ],
  },
  {
    category: "Faculty Self-Service",
    items: [
      {
        title: "Payroll & Payslips",
        description: "Monthly salary statements, breakdown components, and tax deductions.",
        href: "/teacher/payroll",
        icon: Receipt,
        color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
      },
      {
        title: "Educator Profile",
        description: "Personal details, credentials, biometric ID, and notification preferences.",
        href: "/teacher/profile",
        icon: User,
        color: "text-muted-foreground bg-slate-500/10 border-slate-500/20",
      },
    ],
  },
];

export default function TeacherMorePage() {
  return (
    <div className="space-y-6 pb-6">
      {/* Header */}
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
          Workspace Services
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground mt-1">
          Access leave approvals, PTM consultations, staff payroll, and operational tools.
        </p>
      </div>

      {/* Sections */}
      <div className="space-y-6">
        {MORE_SECTIONS.map((section) => (
          <div key={section.category} className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground px-1">
              {section.category}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href as any}
                    className="p-4 rounded-2xl border border-border glass-surface hover:bg-accent/40 hover:border-border transition flex items-start justify-between gap-3 group shadow-sm"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${item.color}`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold text-foreground group-hover:text-emerald-300 transition-colors">
                            {item.title}
                          </h3>
                          {item.badge && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-muted text-foreground/80 border border-border">
                              {item.badge}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                          {item.description}
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 group-hover:translate-x-0.5 transition shrink-0 mt-1" />
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
