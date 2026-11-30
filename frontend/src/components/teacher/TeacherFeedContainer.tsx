"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Eye, ArrowLeft } from "lucide-react";
import { TeacherIdentityHeader } from "./TeacherIdentityHeader";
import { TeacherTodayStrip } from "./TeacherTodayStrip";
import { AttendanceNowFeedCard } from "./cards/AttendanceNowFeedCard";
import { NowNextFeedCard } from "./cards/NowNextFeedCard";
import { GradingQueueFeedCard } from "./cards/GradingQueueFeedCard";
import { MarksEntryFeedCard } from "./cards/MarksEntryFeedCard";
import { LeaveQueueFeedCard } from "./cards/LeaveQueueFeedCard";
import { SubstitutionFeedCard } from "./cards/SubstitutionFeedCard";
import { PTMTodayFeedCard } from "./cards/PTMTodayFeedCard";
import { MessagesFeedCard } from "./cards/MessagesFeedCard";
import { InsightFeedCard } from "./cards/InsightFeedCard";
import { NoticeFeedCard } from "./cards/NoticeFeedCard";
import { HomeworkDueFeedCard } from "./cards/HomeworkDueFeedCard";
import { ClassworkPendingFeedCard } from "./cards/ClassworkPendingFeedCard";
import dynamic from "next/dynamic";

const AttendanceWorkbench = dynamic(
  () => import("./AttendanceWorkbench").then((m) => m.AttendanceWorkbench),
  { ssr: false }
);
import type { DerivedTeacherFeedCard } from "@/lib/teacherEventEngine/types";
import { useQuery } from "@tanstack/react-query";
import { completeLessonPlanAction } from "@/app/(teacher)/teacher/classes/classesActions";
import { queryKeys, type QueryScope } from "@/lib/queryKeys";
import { useOptionalQueryScope } from "@/lib/clientCacheLifecycle";

export interface TeacherPreviewContext {
  isPreviewMode: boolean;
  viewerRole: string;
  returnHref: string;
  previewTeacherId?: string | undefined;
}

export interface TeacherFeedContainerProps {
  initialCards: DerivedTeacherFeedCard[];
  teacherName: string;
  schoolName: string;
  sectionsTaught?: string[] | undefined;
  subjectsTaught?: string[] | undefined;
  isClassTeacher?: boolean | undefined;
  classTeacherSectionName?: string | undefined;
  locale?: string | undefined;
  now?: Date | undefined;
  isNightOverride?: boolean | undefined;
  daySummary?: string | undefined;
  dayCompleteSummary?: string | undefined;
  isWorkingDay?: boolean | undefined;
  isRestDay?: boolean | undefined;
  calendarEventTitle?: string | undefined;
  isSetupMissing?: boolean | undefined;
  missingAllocationsSummary?: string[] | undefined;
  isDayComplete?: boolean | undefined;
  previewContext?: TeacherPreviewContext | undefined;
  isDemo?: boolean | undefined;
  tenantScope?: QueryScope | undefined;
}

export function isNightQuietHours(date: Date = new Date()): boolean {
  const hours = date.getHours() + date.getMinutes() / 60;
  // Quiet hours: 21:30 - 06:30
  return hours >= 21.5 || hours < 6.5;
}

export function TeacherFeedContainer({
  initialCards,
  teacherName,
  schoolName,
  sectionsTaught = [],
  subjectsTaught = [],
  isClassTeacher = false,
  classTeacherSectionName,
  locale = "en",
  now,
  isNightOverride,
  daySummary,
  dayCompleteSummary,
  isWorkingDay = true,
  isRestDay = false,
  calendarEventTitle,
  isSetupMissing = false,
  missingAllocationsSummary = [],
  isDayComplete,
  previewContext,
  isDemo = false,
  tenantScope,
}: TeacherFeedContainerProps) {
  const scope = useOptionalQueryScope(tenantScope);
  const isNight = isNightOverride ?? isNightQuietHours(now ?? new Date());
  const effectiveIsDayComplete =
    isDayComplete !== undefined
      ? isDayComplete
      : (initialCards.length === 0 && sectionsTaught.length > 0);

  const [workbenchModalOpen, setWorkbenchModalOpen] = useState(false);
  const [workbenchSectionId, setWorkbenchSectionId] = useState<string | undefined>(undefined);

  // React Query polling for live updates
  // T1 cards poll at 60s, normal feed at 5min, paused during night quiet hours
  const { data: cards = initialCards, refetch } = useQuery<DerivedTeacherFeedCard[]>({
    queryKey: queryKeys.teacherFeed(scope, previewContext?.previewTeacherId),
    queryFn: async () => {
      const url = previewContext?.previewTeacherId
        ? `/api/teacher/feed?previewTeacherId=${encodeURIComponent(previewContext.previewTeacherId)}`
        : "/api/teacher/feed";
      const res = await fetch(url);
      if (!res.ok) return initialCards;
      const json = await res.json();
      return json.cards || [];
    },
    initialData: initialCards,
    staleTime: 60 * 1000,
    refetchInterval: (query) => {
      if (isNight) return false;
      const currentList = query.state.data ?? initialCards;
      const hasTier1 = currentList.some((c) => c.tier === "T1_action_required");
      return hasTier1 ? 60000 : 300000;
    },
  });

  return (
    <div className="w-full space-y-4 overflow-x-hidden">
      {/* Explicit Preview Mode Banner for Admin/Principal */}
      {previewContext?.isPreviewMode && (
        <div
          data-testid="teacher-preview-banner"
          className="rounded-2xl border border-amber-500/30 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-3 backdrop-blur-sm"
        >
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {locale === "hi"
                ? `${previewContext.viewerRole} प्रीव्यू मोड में शिक्षक कार्यक्षेत्र देख रहे हैं`
                : `Viewing Teacher Workspace in ${previewContext.viewerRole} Preview Mode`}
            </span>
          </div>
          <Link
            href={previewContext.returnHref}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-semibold border border-amber-500/30 transition shrink-0"
          >
            <ArrowLeft className="w-3 h-3" />
            {locale === "hi" ? "अपने डैशबोर्ड पर लौटें" : "Back to Workspace"}
          </Link>
        </div>
      )}

      {/* 1. Teacher Identity Header */}
      <TeacherIdentityHeader
        teacherName={teacherName}
        schoolName={schoolName}
        sectionsTaught={sectionsTaught}
        subjectsTaught={subjectsTaught}
        isClassTeacher={isClassTeacher}
        classTeacherSectionName={classTeacherSectionName}
        locale={locale}
        isDemo={isDemo}
      />

      {/* 2. Today Strip (Day summary, Rest-Day strip, or Calm Day-Complete strip) */}
      <TeacherTodayStrip
        activeCardsCount={cards.length}
        daySummary={daySummary}
        dayCompleteSummary={dayCompleteSummary}
        isDayComplete={effectiveIsDayComplete}
        isRestDay={isRestDay}
        isWorkingDay={isWorkingDay}
        holidayTitle={calendarEventTitle}
        isSetupMissing={isSetupMissing}
        missingAllocationsSummary={missingAllocationsSummary}
        locale={locale}
      />

      {/* Night Quiet Hours Staleness Note */}
      {isNight && (
        <div
          data-testid="night-staleness-note"
          className="rounded-2xl border border-slate-700/60 bg-slate-800/40 p-3.5 text-xs text-slate-300 flex items-center justify-between backdrop-blur-sm shadow-sm"
        >
          <div className="flex items-center gap-2.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>
              {locale === "hi"
                ? "रात के शांत घंटे (21:30 - 06:30) • फ़ीड स्थिर है, सुबह नई सूचनाएं आएंगी"
                : "Quiet hours active (21:30 - 06:30) • Feed paused until morning"}
            </span>
          </div>
          <span className="text-[10px] text-slate-400 font-medium shrink-0 ml-2">
            {locale === "hi" ? "स्थिर फ़ीड" : "Updates paused"}
          </span>
        </div>
      )}

      {/* 3. Event-Driven Feed Cards: Zero cards is a valid, calm state (AC-T1) */}
      {cards.length > 0 && (
        <div className="space-y-3.5 pt-1" data-testid="teacher-feed-cards">
          {cards.map((card) => {
            if (card.cardType === "AttendanceNowCard") {
              return (
                <AttendanceNowFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                  onOpenWorkbench={(secId) => {
                    setWorkbenchSectionId(secId);
                    setWorkbenchModalOpen(true);
                  }}
                />
              );
            }

            if (card.cardType === "NowNextCard") {
              return (
                <NowNextFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                  onLessonComplete={async () => {
                    const currentPeriod = card.payload?.currentPeriod;
                    const res = await completeLessonPlanAction({
                      lessonPlanId: currentPeriod?.lessonPlanId,
                      classSubjectId: currentPeriod?.classSubjectId,
                      sectionId: currentPeriod?.sectionId,
                      title: currentPeriod?.subjectName
                        ? `${currentPeriod.subjectName} — Period ${currentPeriod.periodNumber}`
                        : undefined,
                    });
                    if (!res.success) {
                      throw new Error(res.message);
                    }
                    await refetch();
                  }}
                />
              );
            }

            if (card.cardType === "GradingQueueCard") {
              return (
                <GradingQueueFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "MarksEntryCard") {
              return (
                <MarksEntryFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "LeaveQueueCard") {
              return (
                <LeaveQueueFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "SubstitutionCard") {
              return (
                <SubstitutionFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "PTMTodayCard") {
              return (
                <PTMTodayFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "MessagesCard") {
              return (
                <MessagesFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "InsightCard") {
              return (
                <InsightFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "NoticeCard") {
              return (
                <NoticeFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "HomeworkDueCard") {
              return (
                <HomeworkDueFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            if (card.cardType === "ClassworkPendingCard") {
              return (
                <ClassworkPendingFeedCard
                  key={card.id}
                  card={card}
                  locale={locale}
                />
              );
            }

            return null;
          })}
        </div>
      )}

      {/* Attendance Workbench AppModal for 1-Tap Dashboard Roll Call */}
      {workbenchModalOpen && (
        <AttendanceWorkbench
          isModal={true}
          isOpen={workbenchModalOpen}
          initialSectionId={workbenchSectionId}
          onClose={() => setWorkbenchModalOpen(false)}
          onSaved={() => {
            refetch();
          }}
          locale={locale}
        />
      )}
    </div>
  );
}

export default TeacherFeedContainer;
