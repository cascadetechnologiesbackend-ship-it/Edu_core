import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mergeTeacherFeedWithDbState } from "@schoolmitra/backend/lib/teacherEventEngine/feedPersistence";
import type { DerivedTeacherFeedCard } from "@schoolmitra/backend/lib/teacherEventEngine/types";

describe("Phase P3: Feed API Read-Only GET & Parent Payload Parity", () => {
  it("merges derived teacher feed cards with persisted dismissedAt and viewedAt purely in memory", () => {
    const t1 = new Date("2026-11-30T08:00:00Z");
    const t2 = new Date("2026-11-30T09:00:00Z");
    const exp = new Date("2026-11-30T18:00:00Z");

    const derived: DerivedTeacherFeedCard[] = [
      {
        id: "tmp-1",
        teacherUserId: "teacher-1",
        cardType: "AttendanceNowCard",
        tier: "T1_action_required",
        priority: 100,
        title: { en: "Mark Attendance", hi: "उपस्थिति दर्ज करें" },
        summary: { en: "Class 6-A", hi: "कक्षा 6-A" },
        payload: { sectionId: "sec-6a" },
        activatedAt: t1,
        expiresAt: exp,
      },
      {
        id: "tmp-2",
        teacherUserId: "teacher-1",
        cardType: "NoticeCard",
        tier: "T2_informational",
        priority: 50,
        title: { en: "Staff Meeting", hi: "बैठक" },
        summary: { en: "At 3 PM", hi: "3 बजे" },
        payload: { noticeId: "notice-1" },
        activatedAt: t2,
        expiresAt: exp,
      },
      {
        id: "tmp-3",
        teacherUserId: "teacher-1",
        cardType: "GradingQueueCard",
        tier: "T1_action_required",
        priority: 90,
        title: { en: "Grade Quiz", hi: "मूल्यांकन" },
        summary: { en: "5 pending", hi: "5 लंबित" },
        payload: { assignmentId: "asg-9" },
        activatedAt: t2,
        expiresAt: exp,
      },
    ];

    const dbRows = [
      {
        id: "db-att-uuid",
        cardType: "AttendanceNowCard",
        payload: { sectionId: "sec-6a", viewedAt: "2026-11-30T08:15:00Z" },
        dismissedAt: null,
      },
      {
        id: "db-notice-uuid",
        cardType: "NoticeCard",
        payload: { noticeId: "notice-1" },
        dismissedAt: new Date("2026-11-30T09:10:00Z"),
      },
    ];

    const result = mergeTeacherFeedWithDbState(derived, dbRows);

    // Dismissed NoticeCard is excluded
    expect(result.map((c) => c.cardType)).toEqual(["AttendanceNowCard", "GradingQueueCard"]);
    // Matched DB id & viewedAt are preserved while unsynced derived card falls back to tmp-3
    expect(result[0]!.id).toBe("db-att-uuid");
    expect(result[0]!.payload.viewedAt).toBe("2026-11-30T08:15:00Z");
    expect(result[1]!.id).toBe("tmp-3");
  });

  it("ensures GET /api/teacher/feed executes zero DB write calls", () => {
    const svcSrc = readFileSync(
      path.resolve(__dirname, "../../../../backend/src/lib/teacher/teacherPagesService.ts"),
      "utf8",
    );
    const getSection =
      svcSrc
        .split("export async function getTeacherFeedForActor")[1]
        ?.split("export async function dismissTeacherFeedCardForActor")[0] || "";
    expect(getSection).not.toContain("syncTeacherFeedCards");
    expect(getSection).not.toContain(".insert(");
    expect(getSection).not.toContain(".update(");
    expect(getSection).not.toContain(".delete(");
    expect(getSection).toContain("mergeTeacherFeedWithDbState");
  });

  it("ensures GET /api/parent/feed validates studentId, supports all-wards merge, and enforces withTenant", () => {
    const svcSrc = readFileSync(
      path.resolve(__dirname, "../../../../backend/src/lib/parent/parentService.ts"),
      "utf8",
    );
    const getSection =
      svcSrc
        .split("export async function getParentFeedForActor")[1]
        ?.split("export async function dismissParentFeedCardForActor")[0] || "";
    expect(getSection).toContain('studentId === "all"');
    expect(getSection).toContain("mergeMultiWardFeeds");
    expect(getSection).toContain("withTenant(school.id");
    expect(svcSrc).toContain("isPinned");
    expect(getSection).toContain("wardName");
  });
});
