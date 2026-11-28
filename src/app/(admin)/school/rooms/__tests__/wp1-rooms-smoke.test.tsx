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
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Mock Next navigation & sonner
const mockRefresh = vi.fn();
const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, prefetch: _prefetch, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

// Mock Rooms server actions
const mockUpsertRoomAction = vi.fn();
const mockSoftDeleteRoomAction = vi.fn();
const mockBackfillRoomsAction = vi.fn();
vi.mock("../actions", () => ({
  upsertRoomAction: (...args: any[]) => mockUpsertRoomAction(...args),
  softDeleteRoomAction: (...args: any[]) => mockSoftDeleteRoomAction(...args),
  backfillRoomsAction: (...args: any[]) => mockBackfillRoomsAction(...args),
}));

// Mock Academics server actions used by ClassroomsTab & QuickTimetable
const mockSaveSection = vi.fn();
vi.mock("@/app/(admin)/academics/actions", () => ({
  saveClassroom: vi.fn(),
  saveSection: (...args: any[]) => mockSaveSection(...args),
}));

vi.mock("@/app/(admin)/academics/classes/ClassTeacherPanel", () => ({
  default: () => <div data-testid="class-teacher-panel" />,
}));

const mockSaveTimetablePeriod = vi.fn();
const mockCopyMondayToAllDays = vi.fn();
const mockCopyTimetableToSection = vi.fn();
vi.mock("@/app/(admin)/academics/actions/timetable.actions", () => ({
  saveTimetablePeriod: (...args: any[]) => mockSaveTimetablePeriod(...args),
  deleteTimetablePeriod: vi.fn(),
  copyMondayToAllDays: (...args: any[]) => mockCopyMondayToAllDays(...args),
  copyTimetableToSection: (...args: any[]) => mockCopyTimetableToSection(...args),
  clearSectionTimetable: vi.fn(),
  generateSectionTimetablePreview: vi.fn(),
  commitSectionTimetable: vi.fn(),
}));

import { RoomsClient } from "../RoomsClient";
import ClassroomsTab from "@/app/(admin)/academics/ClassroomsTab";
import { QuickTimetable } from "@/components/academics/QuickTimetable";
import type { RoomWithUsage } from "@/lib/roomsService";

const SAMPLE_ROOMS: RoomWithUsage[] = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    schoolId: "school-1",
    code: "R-101",
    name: "Room 101",
    building: "Main Block",
    floor: 1,
    capacity: 40,
    roomType: "CLASSROOM",
    labCategory: "NONE",
    isWheelchairAccessible: true,
    isExamUsable: true,
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    deletedAt: null,
    linkedSectionsCount: 1,
    linkedPeriodsCount: 2,
    linkedExamSchedulesCount: 0,
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    schoolId: "school-1",
    code: "LAB-PHY",
    name: "Physics Laboratory",
    building: "Science Wing",
    floor: 2,
    capacity: 30,
    roomType: "LAB",
    labCategory: "PHYSICS",
    isWheelchairAccessible: false,
    isExamUsable: false,
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    deletedAt: null,
    linkedSectionsCount: 0,
    linkedPeriodsCount: 0,
    linkedExamSchedulesCount: 0,
  },
];

describe("WP1 Rooms Master & Academics Pickers Smoke Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. (admin)/school/rooms renders H1 'Manage school rooms', bilingual subtitle, and zero-clutter empty state", () => {
    render(<RoomsClient initialRooms={[]} isWritable={true} />);

    expect(
      screen.getByRole("heading", { level: 1, name: /Manage school rooms/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/विद्यालय कक्ष प्रबंधन/i)).toBeInTheDocument();
    expect(screen.getByText(/No rooms configured yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("2. RoomsClient creates a room -> shows visible finished state banner & updates table", async () => {
    const newRoom: RoomWithUsage = {
      ...SAMPLE_ROOMS[0]!,
      id: "11111111-1111-4111-8111-111111111103",
      code: "HALL-A",
      name: "Assembly Hall",
      capacity: 120,
      roomType: "HALL",
      linkedSectionsCount: 0,
      linkedPeriodsCount: 0,
      linkedExamSchedulesCount: 0,
    };
    mockUpsertRoomAction.mockResolvedValue({ success: true, room: newRoom });

    render(<RoomsClient initialRooms={SAMPLE_ROOMS} isWritable={true} />);

    expect(screen.getByText("R-101")).toBeInTheDocument();
    expect(screen.getByText("Physics Laboratory")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Add Room/i }));

    fireEvent.change(screen.getByLabelText(/Room Code/i), {
      target: { value: "hall-a" },
    });
    fireEvent.change(screen.getByLabelText(/Room Name/i), {
      target: { value: "Assembly Hall" },
    });
    fireEvent.change(screen.getByLabelText(/Capacity/i), {
      target: { value: "120" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Create Room/i }));

    await waitFor(() => {
      expect(mockUpsertRoomAction).toHaveBeenCalledWith(
        expect.objectContaining({
          code: "hall-a",
          name: "Assembly Hall",
          capacity: 120,
        }),
      );
    });

    expect(screen.getByText(/Room saved: HALL-A/i)).toBeInTheDocument();
    expect(screen.getByText("HALL-A")).toBeInTheDocument();
  });

  it("3. RoomsClient soft-delete surfaces ROOM_IN_USE blocking referencing entities", async () => {
    mockSoftDeleteRoomAction.mockResolvedValue({
      success: false,
      errorCode: "ROOM_IN_USE",
      error: 'ROOM_IN_USE: Room "R-101" cannot be deleted.',
      referencingEntities: [
        {
          type: "SECTION",
          id: "sec-1",
          label: "Class 6 — Section A",
        },
      ],
    });

    render(<RoomsClient initialRooms={SAMPLE_ROOMS} isWritable={true} />);

    fireEvent.click(screen.getByTitle("Delete R-101"));
    fireEvent.click(screen.getByRole("button", { name: /Archive Room/i }));

    await waitFor(() => {
      expect(screen.getByText(/ROOM_IN_USE/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Class 6 — Section A/i)).toBeInTheDocument();
  });

  it("4. ClassroomsTab section editor uses Room select showing capacities and saves roomId", async () => {
    mockSaveSection.mockResolvedValue({ success: true });

    render(
      <ClassroomsTab
        classrooms={[
          {
            id: "cls-6",
            gradeLevel: "CLASS_6",
            displayName: "Class 6",
            sortOrder: 6,
            sections: [
              {
                id: "sec-6a",
                name: "A",
                capacity: 40,
                classTeacherId: null,
                roomId: SAMPLE_ROOMS[0]!.id,
                roomNumber: "R-101",
              },
            ],
          },
        ]}
        teachers={[{ id: "t-1", email: "t1@school.edu" }]}
        rooms={SAMPLE_ROOMS}
        isAdmin={true}
      />,
    );

    expect(screen.getByText(/Room R-101 \(Cap: 40\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Edit Section/i }));
    const select = screen.getByLabelText(/Room \/ कमरा/i) as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(screen.getByText(/LAB-PHY — Physics Laboratory \(LAB, Cap: 30\)/i)).toBeInTheDocument();

    fireEvent.change(select, { target: { value: SAMPLE_ROOMS[1]!.id } });
    fireEvent.click(screen.getByRole("button", { name: /Update Section/i }));

    await waitFor(() => {
      expect(mockSaveSection).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "sec-6a",
          roomId: SAMPLE_ROOMS[1]!.id,
          roomNumber: "LAB-PHY",
        }),
      );
    });
  });

  it("5. QuickTimetable unified conflict UI displays both returned ROOM_CONFLICT and thrown teacher conflict errors", async () => {
    mockSaveTimetablePeriod
      .mockResolvedValueOnce({
        success: false,
        errorType: "ROOM_CONFLICT",
        error: "Room R-101 is already booked on MONDAY from 08:00 to 08:45.",
      })
      .mockRejectedValueOnce(
        new Error("Teacher Conflict: Already teaching Class 7 at 08:00 - 08:45"),
      );

    render(
      <QuickTimetable
        classId="cls-6"
        sectionId="sec-6a"
        sections={[{ id: "sec-6a", name: "A" }]}
        classSubjects={[
          {
            id: "cs-math",
            subjectId: "subj-math",
            assignedTeacherId: "t-1",
            subject: { id: "subj-math", name: "Mathematics", code: "MATH" },
            teacher: { id: "t-1", email: "t1@school.edu" },
          },
        ]}
        teachers={[{ id: "t-1", email: "t1@school.edu", name: "Ms. Rao" }]}
        rooms={SAMPLE_ROOMS}
        bellPeriods={[
          {
            id: "bp-1",
            periodNumber: 1,
            name: "Period 1",
            startTime: "08:00",
            endTime: "08:45",
            periodType: "REGULAR",
          },
        ]}
        timetable={[]}
        isAdmin={true}
      />,
    );

    // Open Monday Period 1 cell (desktop table Add button)
    const addButtons = screen.getAllByText("Add");
    fireEvent.click(addButtons[0]!);

    // Expand advanced settings and choose room R-101 from picker
    fireEvent.click(screen.getByText(/Show Advanced Settings/i));
    const roomSelect = screen.getByLabelText(/Room \/ कमरा/i) as HTMLSelectElement;
    expect(roomSelect.tagName).toBe("SELECT");
    fireEvent.change(roomSelect, { target: { value: SAMPLE_ROOMS[0]!.id } });

    // First save -> structured ROOM_CONFLICT return
    fireEvent.click(screen.getByRole("button", { name: /Save Period/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Room R-101 is already booked/i,
      );
    });

    // Second save -> thrown teacher conflict mapped into the exact same alert surface
    fireEvent.click(screen.getByRole("button", { name: /Save Period/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Teacher Conflict: Already teaching Class 7/i,
      );
    });
  });

  it("6. WP1 Delta UI: supports CWSN filter toggle, Lab Category creation, and wheelchair checkbox", async () => {
    const newLab: RoomWithUsage = {
      ...SAMPLE_ROOMS[1]!,
      id: "11111111-1111-4111-8111-111111111109",
      code: "LAB-CS",
      name: "Computer Lab",
      floor: 0,
      capacity: 40,
      roomType: "LAB",
      labCategory: "COMPUTER",
      isWheelchairAccessible: true,
      isExamUsable: true,
    };
    mockUpsertRoomAction.mockResolvedValue({ success: true, room: newLab });

    render(<RoomsClient initialRooms={SAMPLE_ROOMS} isWritable={true} />);

    // Physics Lab badge visible initially; toggle CWSN filter hides non-accessible floor-2 non-exam room
    expect(screen.getByText("Physics Lab")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /CWSN Exam Accessible/i }));
    expect(screen.getByText("R-101")).toBeInTheDocument();
    expect(screen.queryByText("LAB-PHY")).not.toBeInTheDocument();

    // Open Add Room modal, verify Lab Category disabled for CLASSROOM, enable for LAB
    fireEvent.click(screen.getByRole("button", { name: /Add Room/i }));
    const labCatSelect = screen.getByLabelText(/Lab Category/i) as HTMLSelectElement;
    expect(labCatSelect).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Room Code/i), {
      target: { value: "lab-cs" },
    });
    fireEvent.change(screen.getByLabelText(/Room Name/i), {
      target: { value: "Computer Lab" },
    });
    fireEvent.change(screen.getByLabelText(/Room Type/i), {
      target: { value: "LAB" },
    });
    expect(labCatSelect).toBeEnabled();
    fireEvent.change(labCatSelect, { target: { value: "COMPUTER" } });
    fireEvent.click(screen.getByLabelText(/Wheelchair accessible/i));
    fireEvent.click(screen.getByRole("button", { name: /Create Room/i }));

    await waitFor(() => {
      expect(mockUpsertRoomAction).toHaveBeenCalledWith(
        expect.objectContaining({
          code: "lab-cs",
          roomType: "LAB",
          labCategory: "COMPUTER",
          isWheelchairAccessible: true,
        }),
      );
    });
  });
});
