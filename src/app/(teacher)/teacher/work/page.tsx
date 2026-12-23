export const dynamic = "force-dynamic";

import Link from "next/link";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import {
  BookOpen,
  ClipboardCheck,
  FileQuestion,
  FileText,
  BookMarked,
  Building2,
  ArrowRight,
  CheckCircle2,
  Clock,
  Sparkles,
} from "lucide-react";

export const metadata = {
  title: "Work Hub | Educator PWA",
  description:
    "Central hub for homework, assignments & grading, question bank, question papers, and syllabus.",
};

interface WorkStats {
  pendingHomework: number;
  pendingSubmissionsToGrade: number;
  lessonPlansDue: number;
  syllabusProgressPct: number;
}

export default async function TeacherWorkHubPage() {
  let stats: WorkStats = {
    pendingHomework: 0,
    pendingSubmissionsToGrade: 0,
    lessonPlansDue: 0,
    syllabusProgressPct: 0,
  };

  try {
    stats = await serverTrpcQuery<WorkStats>("teacher.getWorkStats");
  } catch (err) {
    console.error("[TeacherWorkHubPage] Error fetching work stats:", err);
  }

  const workCards = [
    {
      title: "Homework",
      description: "Create, publish, and track section homework assignments.",
      href: "/teacher/homework",
      icon: BookOpen,
      color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
      statLabel: `${stats.pendingHomework} active`,
    },
    {
      title: "Assignments & Submissions",
      description: "Grade pending student submissions and enter exam marks.",
      href: "/teacher/grading",
      icon: ClipboardCheck,
      color: "text-amber-400 bg-amber-500/10 border-amber-500/20",
      statLabel: `${stats.pendingSubmissionsToGrade} to grade`,
    },
    {
      title: "Question Bank",
      description: "Manage reusable questions tagged by chapter, topic, and difficulty.",
      href: "/teacher/question-bank",
      icon: FileQuestion,
      color: "text-indigo-400 bg-indigo-500/10 border-indigo-500/20",
      statLabel: "Repository",
    },
    {
      title: "Question Paper Builder",
      description: "Assemble and export formatted exam question papers.",
      href: "/teacher/question-papers",
      icon: FileText,
      color: "text-purple-400 bg-purple-500/10 border-purple-500/20",
      statLabel: "Builder",
    },
    {
      title: "Syllabus",
      description: "Track NCERT / Board chapter progress and mark topic coverage.",
      href: "/teacher/syllabus",
      icon: BookMarked,
      color: "text-teal-400 bg-teal-500/10 border-teal-500/20",
      statLabel: `${stats.syllabusProgressPct}% covered`,
    },
    {
      title: "Exam Seating & Duties",
      description: "Read-only published exam room seating grids and your invigilation room assignments.",
      href: "/teacher/exam-seating",
      icon: Building2,
      color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
      statLabel: "Published plans",
    },
  ];

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-medium mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Educator Work Hub</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight">
            Teaching Work & LMS
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage homework, grading, question papers, and syllabus progress.
          </p>
        </div>
      </div>

      {/* Live Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border glass-surface p-3.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
            <span>Active Homework</span>
          </div>
          <div className="text-xl font-bold text-foreground mt-1">
            {stats.pendingHomework}
          </div>
        </div>
        <div className="rounded-xl border border-border glass-surface p-3.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ClipboardCheck className="w-3.5 h-3.5 text-amber-400" />
            <span>Pending Grading</span>
          </div>
          <div className="text-xl font-bold text-foreground mt-1">
            {stats.pendingSubmissionsToGrade}
          </div>
        </div>
        <div className="rounded-xl border border-border glass-surface p-3.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Clock className="w-3.5 h-3.5 text-indigo-400" />
            <span>Lesson Plans Due</span>
          </div>
          <div className="text-xl font-bold text-foreground mt-1">
            {stats.lessonPlansDue}
          </div>
        </div>
        <div className="rounded-xl border border-border glass-surface p-3.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <CheckCircle2 className="w-3.5 h-3.5 text-teal-400" />
            <span>Syllabus Progress</span>
          </div>
          <div className="text-xl font-bold text-foreground mt-1">
            {stats.syllabusProgressPct}%
          </div>
        </div>
      </div>

      {/* Work Hub Navigation Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        {workCards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.href}
              href={card.href}
              className="group rounded-2xl border border-border glass-surface hover:bg-accent/40 hover:border-border p-4 transition-all flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-3.5">
                <div
                  className={`p-2.5 rounded-xl border shrink-0 ${card.color}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground group-hover:text-emerald-300 transition-colors">
                      {card.title}
                    </h2>
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-muted text-foreground/80">
                      {card.statLabel}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {card.description}
                  </p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
