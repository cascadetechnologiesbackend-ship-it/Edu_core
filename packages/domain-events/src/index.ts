// ─── SchoolOS Domain Events Core Engine ───────────────────────────────────────

export interface DomainEvent<T = any> {
  eventId: string;
  eventType: string;
  aggregateId: string;
  tenantId: string;
  occurredOn: Date;
  payload: T;
}

// ─── Standard Event Types ─────────────────────────────────────────────────────

export interface ApplicationSubmittedPayload {
  applicationId: string;
  applicantName: string;
  gradeAppliedFor: string;
  primaryContactEmail: string;
  primaryContactMobile: string;
}

export interface StudentEnrolledPayload {
  studentId: string;
  personId: string;
  admissionNumber: string;
  classId: string;
  sectionId: string;
  academicYearId: string;
}

export interface FeePaidPayload {
  paymentId: string;
  invoiceId: string;
  studentId: string;
  amountPaid: number;
  paymentMode: string;
  transactionReference: string;
}

export interface AttendanceMarkedPayload {
  sectionId: string;
  date: string;
  totalPresent: number;
  totalAbsent: number;
  markedByUserId: string;
}

export interface UserProvisionedPayload {
  userId: string;
  personId: string;
  email: string;
  role: string;
}

// ─── WP6 Student Exit Events ─────────────────────────────────────────────────

export interface StudentExitedPayload {
  studentId: string;
  exitRequestId: string;
  tcId: string;
  tcNumber: string;
  exitType: string;
  effectiveLeavingDate: string;
}

export interface ExitFeeCapAppliedPayload {
  studentId: string;
  exitRequestId: string;
  invoicesWaived: number;
  /** BigInt paise serialised as decimal string */
  cappedPaise: string;
}

// ─── WP7 Timetable Generation Events ──────────────────────────────────────────

export interface TimetablePublishedPayload {
  runId: string;
  configId: string;
  academicYearId: string;
  timetableVersion: number;
  sectionsCount: number;
  effectiveFrom: string;
}

// ─── WP8 Exam Datesheet Approval Events ───────────────────────────────────────

export interface ExamDatesheetPublishedPayload {
  examId: string;
  examName: string;
  examSeriesType: string;
  publishedAt: string;
  publishedById: string;
  isLocked: boolean;
}

// ─── WP9 Fee Operations Hardening Events ──────────────────────────────────────

export interface LateFeeAppliedPayload {
  invoiceId: string;
  studentId: string;
  lateFeeAddedPaise: string;
  newBalancePaise: string;
}

export interface ClassTransferFeeReassignedPayload {
  studentId: string;
  oldClassId: string | null;
  newClassId: string;
  streamId: string | null;
  voidedInvoicesCount: number;
  preservedPaidPaise: string;
}

// ─── WP11 Academic Year Rollover Events ───────────────────────────────────────

export interface AcademicYearSwitchedPayload {
  runId: string;
  fromYearId: string;
  toYearId: string;
  toYearLabel: string;
  promotedCount: number;
  graduatedCount: number;
  switchedById: string;
  boardSwitchActivated: boolean;
}

// ─── Durable Outbox Architecture Note ──────────────────────────────────────────
// S13 Layer 6: In-memory DomainEventPublisher with 0 subscribers has been purged.
// All domain events are now transactionally persisted into the `domain_events` outbox table
// (Migration 0042) and asynchronously consumed by the BullMQ/Valkey worker
// in `backend/src/workers/domainEventWorker.ts` with strict tenant isolation.
