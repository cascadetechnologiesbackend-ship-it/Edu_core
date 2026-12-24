import { describe, it, expect, vi } from "vitest";
import React from "react";
import type { StudentHomeworkData } from "../homeworkActions";
import { HomeworkCenterClient } from "@/components/student/homework/HomeworkCenterClient";
import { SubmitHomeworkSheet } from "@/components/student/homework/SubmitHomeworkSheet";
import { HomeworkViewModal } from "@/components/student/homework/HomeworkViewModal";

describe("Student Homework UI Components Smoke", () => {
  const mockInitialData: StudentHomeworkData = {
    success: true,
    studentInfo: {
      studentId: "student-100",
      studentName: "Aditya Sharma",
      className: "Class 10",
      sectionName: "A",
      rollNumber: "12",
      admissionNumber: "ADM-2026-001",
    },
    pending: [
      {
        id: "hw-pending-1",
        title: "Math Exercise 3.2",
        description: "Solve linear equations",
        subjectName: "Mathematics",
        className: "Class 10",
        sectionName: "A",
        teacherName: "Ramesh Gupta",
        dueDate: "2026-10-25T10:00:00Z",
        isPastDue: false,
        maxMarks: 50,
        attachmentS3Key: null,
        status: "PUBLISHED",
        isSubmitted: false,
        submission: null,
      },
    ],
    submitted: [],
    graded: [],
  };

  it("constructs HomeworkCenterClient, SubmitHomeworkSheet, and HomeworkViewModal cleanly", () => {
    const el = React.createElement(HomeworkCenterClient, { initialData: mockInitialData });
    expect(React.isValidElement(el)).toBe(true);

    const sheetEl = React.createElement(SubmitHomeworkSheet, {
      open: true,
      onClose: vi.fn(),
      homework: mockInitialData.pending[0] || null,
      locale: "en",
      onSuccess: vi.fn(),
    });
    expect(React.isValidElement(sheetEl)).toBe(true);

    const modalEl = React.createElement(HomeworkViewModal, {
      open: true,
      onClose: vi.fn(),
      homework: mockInitialData.pending[0] || null,
      locale: "en",
      onResubmit: vi.fn(),
    });
    expect(React.isValidElement(modalEl)).toBe(true);
  });
});
