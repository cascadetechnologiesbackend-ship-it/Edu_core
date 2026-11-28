/**
 * @vitest-environment jsdom
 */
import * as React from "react";
// @ts-ignore
global.React = React;
// @ts-ignore
globalThis.React = React;

import "@testing-library/jest-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockPush = vi.fn();
const mockRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, prefetch: _prefetch, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/app/(admin)/exams/actions/seatingActions", () => ({
  allocateSeatingAction: vi.fn(async () => ({
    success: true,
    data: { version: 1, status: "DRAFT", seatsAllocated: 30, roomsCount: 1, cwsnAccommodated: 2 },
  })),
  publishSeatingAction: vi.fn(async () => ({
    success: true,
    data: { status: "PUBLISHED", version: 1, roomsCount: 1, totalSeats: 30 },
  })),
  evaluateClassEligibilityAction: vi.fn(async () => ({ success: true, data: [] })),
  startBulkHallTicketJobAction: vi.fn(async () => ({
    success: true,
    data: {
      id: "job-1",
      classId: "cls-1",
      status: "QUEUED",
      totalStudents: 10,
      processedCount: 0,
      failedCount: 0,
      zipS3Key: null,
      errorLog: null,
      createdAt: new Date().toISOString(),
    },
  })),
  listHallTicketJobsAction: vi.fn(async () => ({ success: true, data: [] })),
  retryFailedHallTicketRowsAction: vi.fn(async () => ({ success: true, data: { jobId: "job-1" } })),
  getHallTicketZipDownloadUrlAction: vi.fn(async () => ({
    success: true,
    data: { url: "https://example.com/zip", expiresInSeconds: 3600 },
  })),
  recordAttendanceCondonationAction: vi.fn(async () => ({ success: true })),
}));

import { SeatingPlannerClient } from "@/app/(admin)/exams/[id]/seating/SeatingPlannerClient";
import { SeatingGridView } from "@/components/exams/SeatingGridView";
import { BulkHallTicketsAndGatesPanel } from "@/app/(admin)/exams/admit-cards/BulkHallTicketsAndGatesPanel";
import { canRoleAccessRoute } from "@/lib/routeGuards";

describe("WP4 Smoke: Seating Planner, Dual Grid Copies, Bulk ZIP & RBAC Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders SeatingPlannerClient with Law-1 H1 and surfaces insufficient accessible capacity error", () => {
    render(
      <SeatingPlannerClient
        examId="exam-1"
        examName="Annual Exam 2026"
        schedules={[
          {
            id: "sch-1",
            examDate: "2026-12-18",
            startTime: "09:30",
            durationMinutes: 180,
            subjectName: "Mathematics",
            classId: "cls-1",
            className: "Class 10",
            currentStatus: "NONE",
            currentVersion: 0,
            allocatedSeatsCount: 0,
            allocatedRoomsCount: 0,
            cwsnAccommodatedCount: 0,
          },
        ]}
        selectedScheduleId="sch-1"
        initialProposal={{
          examId: "exam-1",
          scheduleId: "sch-1",
          examDate: "2026-12-18",
          startTime: "09:30",
          durationMinutes: 180,
          classId: "cls-1",
          className: "Class 10",
          totalActiveStudents: 10,
          heldStudentsCount: 1,
          cwsnCount: 3,
          scribeCount: 1,
          accessibleSeatsRequired: 3,
          totalSeatsAvailable: 40,
          accessibleSeatsAvailable: 2,
          hasSufficientAccessibleCapacity: false,
          hasSufficientTotalCapacity: true,
          proposedRooms: [
            {
              roomId: "r-floor2",
              code: "F201",
              name: "Room 201",
              building: "Main",
              floor: 2,
              capacity: 40,
              isWheelchairAccessible: false,
              isAccessible: false,
              roomType: "CLASSROOM",
              hasConflict: false,
              conflictReasons: [],
              recommended: true,
            },
          ],
        }}
        invigilatorOptions={[{ userId: "u-1", label: "invig1@school.edu" }]}
      />,
    );

    expect(screen.getByRole("heading", { name: /Allocate exam rooms and seats/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Allocate Draft Seats/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/INSUFFICIENT_ACCESSIBLE_CAPACITY/i);
  });

  it("renders SeatingGridView showing operational CWSN notes on INVIGILATOR mode and stripping them on NOTICE_BOARD mode", () => {
    const baseSeat = {
      id: "seat-1",
      studentId: "stu-1",
      studentName: "Aarav Sharma",
      admissionNumber: "ADM-101",
      rollNumber: "1",
      sectionName: "A",
      seatNumber: "RG01-1A",
      hallTicketNumber: "ANN-10-G01-001",
    };

    const { rerender } = render(
      <SeatingGridView
        basePathForModeSwitch="/exams/ex-1/seating/grid/sch-1"
        grid={{
          scheduleId: "sch-1",
          examId: "ex-1",
          examName: "Annual Exam",
          subjectName: "Science",
          className: "Class 10",
          examDate: "2026-12-18",
          startTime: "09:30",
          durationMinutes: 180,
          mode: "INVIGILATOR",
          status: "PUBLISHED",
          version: 1,
          rooms: [
            {
              allocationId: "alloc-1",
              roomId: "room-1",
              roomCode: "G01",
              roomName: "Ground Hall",
              building: "Block A",
              floor: 0,
              isWheelchairAccessible: true,
              status: "PUBLISHED",
              version: 1,
              seatsAllocated: 1,
              capacity: 30,
              invigilators: [{ userId: "u1", name: "Anita", email: "anita@s.edu", role: "SCRIBE_SUPERVISOR" }],
              seats: [
                {
                  ...baseSeat,
                  requiresGroundFloor: true,
                  compensatoryMinutes: 60,
                  cwsnAccommodationNote: "Ground-floor desk; Scribe support",
                  isCwsn: true,
                  cwsnNeedsScribe: true,
                },
              ],
            },
          ],
        }}
      />,
    );

    expect(screen.getByText(/Ground-floor desk; Scribe support/i)).toBeInTheDocument();
    expect(screen.getByText(/SCRIBE_SUPERVISOR/i)).toBeInTheDocument();

    rerender(
      <SeatingGridView
        basePathForModeSwitch="/exams/ex-1/seating/grid/sch-1"
        grid={{
          scheduleId: "sch-1",
          examId: "ex-1",
          examName: "Annual Exam",
          subjectName: "Science",
          className: "Class 10",
          examDate: "2026-12-18",
          startTime: "09:30",
          durationMinutes: 180,
          mode: "NOTICE_BOARD",
          status: "PUBLISHED",
          version: 1,
          rooms: [
            {
              allocationId: "alloc-1",
              roomId: "room-1",
              roomCode: "G01",
              roomName: "Ground Hall",
              building: "Block A",
              floor: 0,
              isWheelchairAccessible: true,
              status: "PUBLISHED",
              version: 1,
              seatsAllocated: 1,
              capacity: 30,
              invigilators: [],
              seats: [
                {
                  ...baseSeat,
                  requiresGroundFloor: false,
                  compensatoryMinutes: 0,
                  cwsnAccommodationNote: null,
                  isCwsn: false,
                  cwsnNeedsScribe: false,
                },
              ],
            },
          ],
        }}
      />,
    );

    expect(screen.queryByText(/Ground-floor desk; Scribe support/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Notice-Board Copy active/i)).toBeInTheDocument();
  });

  it("renders BulkHallTicketsAndGatesPanel with retry/download controls and enforces Teacher Amendment 2 guards", () => {
    render(
      <BulkHallTicketsAndGatesPanel
        examId="ex-1"
        isBoardExam={true}
        isPrincipalOrSuperAdmin={true}
        classes={[{ id: "cls-1", displayName: "Class 10" }]}
        initialJobs={[
          {
            id: "job-1",
            classId: "cls-1",
            status: "DONE",
            totalStudents: 20,
            processedCount: 18,
            failedCount: 2,
            zipS3Key: "sch/hall-tickets/bulk_job-1.zip",
            errorLog: {},
            createdAt: new Date().toISOString(),
          },
        ]}
        students={[
          {
            id: "stu-1",
            name: "Rohan",
            admissionNumber: "ADM-1",
            classId: "cls-1",
            className: "Class 10",
          },
        ]}
      />,
    );

    expect(screen.getByText(/Board-Mapped Exam/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry Failed & Rebuild ZIP/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download ZIP \(1h\)/i })).toBeInTheDocument();

    expect(canRoleAccessRoute("TEACHER", "/teacher/exam-seating")).toBe(true);
    expect(canRoleAccessRoute("TEACHER", "/exams/ex-1/seating")).toBe(false);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/ex-1/seating")).toBe(true);
  });
});
