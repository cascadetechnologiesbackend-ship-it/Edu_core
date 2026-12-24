import { describe, it, expect } from "vitest";
import React from "react";
import { BusLiveCard } from "../BusLiveCard";
import { ReportCardCard } from "../ReportCardCard";
import { LeaveApprovedCard } from "../LeaveApprovedCard";
import { LeaveRejectedCard } from "../LeaveRejectedCard";
import { NoticeCard } from "../NoticeCard";
import { WeeklyDigestCard } from "../WeeklyDigestCard";
import { BusBoardingCard } from "../BusBoardingCard";
import { HomeworkPostCard } from "../HomeworkPostCard";
import { ClassworkPostCard } from "../ClassworkPostCard";
import { SyllabusCoverageCard } from "../SyllabusCoverageCard";
import { CurriculumProgressCard } from "../CurriculumProgressCard";
import { AssessmentScheduledCard } from "../AssessmentScheduledCard";
import { HomeworkDetailModal } from "../modals/HomeworkDetailModal";
import { ClassworkDetailModal } from "../modals/ClassworkDetailModal";
import { SyllabusDetailModal } from "../modals/SyllabusDetailModal";
import { AssessmentDetailModal } from "../modals/AssessmentDetailModal";
import { isNightChoreography, ParentFeedContainer } from "../ParentFeedContainer";
import type { StudentWardOption } from "../ParentIdentityHeader";
import { getParentMessages, formatI18nString } from "@/lib/i18n";

describe("Parent UI Cards, Modals & i18n Frontend Smoke", () => {
  it("exports valid parent card components and night choreography helper", () => {
    for (const Comp of [
      BusLiveCard,
      ReportCardCard,
      LeaveApprovedCard,
      LeaveRejectedCard,
      NoticeCard,
      WeeklyDigestCard,
      BusBoardingCard,
      HomeworkPostCard,
      ClassworkPostCard,
      SyllabusCoverageCard,
      CurriculumProgressCard,
      AssessmentScheduledCard,
    ]) {
      expect(typeof Comp).toBe("function");
    }
    expect(isNightChoreography(new Date("2026-10-14T23:00:00"))).toBe(true);
    expect(isNightChoreography(new Date("2026-10-14T11:00:00"))).toBe(false);
  });

  it("constructs ParentFeedContainer, cards, and detail modals cleanly", () => {
    const now = new Date("2026-10-14T07:30:00Z");
    const studentOpt: StudentWardOption = {
      id: "ward-1",
      name: "Aarav Sharma",
      className: "Class 8",
      sectionName: "A",
      admissionNumber: "ADM-001",
    };
    const container = React.createElement(ParentFeedContainer, {
      initialCards: [],
      currentStudent: studentOpt,
      availableStudents: [studentOpt],
      locale: "en",
    });
    expect(React.isValidElement(container)).toBe(true);

    const el = React.createElement(BusLiveCard, {
      card: {
        id: "bus-live-card-1",
        studentId: "student-1",
        cardType: "BusLiveCard" as const,
        tier: "T1_action_required" as const,
        priority: 100,
        title: { en: "School Bus is 2 stops away", hi: "स्कूल बस 2 स्टॉप दूर है" },
        summary: { en: "Bus approaching Moolchand", hi: "बस मूलचंद पहुँच रही है" },
        payload: { stopsAway: 2 },
        activatedAt: now,
        expiresAt: new Date(now.getTime() + 7200000),
      },
      locale: "en",
    });
    expect(el.props.card.payload.stopsAway).toBe(2);

    expect(
      React.isValidElement(
        React.createElement(HomeworkDetailModal, {
          open: true,
          onClose: () => {},
          homework: {
            id: "hw-1",
            title: "Algebra Worksheet",
            subjectName: "Mathematics",
            description: "Solve 1..10",
            dueDate: now.toISOString(),
            isSubmitted: true,
            submission: { submittedAt: now.toISOString(), marksAwarded: 20 },
            teacherName: "Mr. Sharma",
          },
          locale: "en",
        }),
      ),
    ).toBe(true);

    expect(
      React.isValidElement(
        React.createElement(ClassworkDetailModal, {
          open: true,
          onClose: () => {},
          classwork: {
            id: "lp-1",
            subjectName: "Science",
            chapterName: "Acids",
            topicName: "Indicators",
            objectives: "Test",
            homework: "Read Ch 4",
            teacherName: "Dr. Verma",
            completedDate: now.toISOString(),
          },
          locale: "en",
        }),
      ),
    ).toBe(true);

    expect(
      React.isValidElement(
        React.createElement(SyllabusDetailModal, {
          open: true,
          onClose: () => {},
          data: { termName: "Term 1", subjects: [] },
          locale: "en",
        }),
      ),
    ).toBe(true);

    expect(
      React.isValidElement(
        React.createElement(AssessmentDetailModal, {
          open: true,
          onClose: () => {},
          assessment: {
            id: "asm-1",
            title: "Mid-Term",
            subjectName: "English",
            assessmentType: "MID_TERM",
            scheduledDate: now.toISOString(),
            syllabusCoverage: "Units 1-4",
            maxMarks: 80,
            status: "SCHEDULED",
          },
          locale: "en",
        }),
      ),
    ).toBe(true);
  });

  it("resolves English and Hindi parent i18n messages cleanly", () => {
    const en = getParentMessages("en");
    const hi = getParentMessages("hi");
    expect(formatI18nString(en.paymentCard.dueInDays, { days: 3 })).toBe("Due in 3 days");
    expect(formatI18nString(hi.paymentCard.dueInDays, { days: 3 })).toBe("3 दिनों में देय");
  });
});
