import { beforeEach, describe, expect, it, vi } from "vitest";
import { UDISE_NO_AADHAAR_SENTINEL } from "@schoolmitra/validators";
import { signSessionToken } from "@/lib/auth/sessionToken";
import { encryptData } from "@/lib/encryption";

const mockFindFirstStudent = vi.fn();
const mockFindManyStudents = vi.fn();
const mockFindFirstSchool = vi.fn();
const mockFindManyClasses = vi.fn();
const mockFindManySections = vi.fn();
const mockUpdateWhere = vi.fn();
const mockUpdateReturning = vi.fn();
const mockInsertValues = vi.fn();

const mockSelectResult = vi.fn();

const mockTx = {
  select: () => ({
    from: () => ({
      where: () => ({
        limit: () => mockSelectResult(),
      }),
      innerJoin: () => ({
        where: () => ({
          limit: () => mockSelectResult(),
        }),
      }),
    }),
  }),
  query: {
    students: {
      findFirst: (...args: any[]) => mockFindFirstStudent(...args),
      findMany: (...args: any[]) => mockFindManyStudents(...args),
    },
    studentFamilyMembers: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    schools: {
      findFirst: (...args: any[]) => mockFindFirstSchool(...args),
    },
    classes: {
      findMany: (...args: any[]) => mockFindManyClasses(...args),
    },
    sections: {
      findMany: (...args: any[]) => mockFindManySections(...args),
    },
  },
  update: () => ({
    set: (patch: any) => ({
      where: (whereClause: any) => {
        mockUpdateWhere(patch, whereClause);
        return {
          returning: () => mockUpdateReturning(patch, whereClause),
        };
      },
    }),
  }),
  insert: (table: any) => ({
    values: (val: any) => {
      mockInsertValues(table, val);
      return Promise.resolve([]);
    },
  }),
};

vi.mock("@/lib/tenant", () => ({
  withTenant: async (_schoolId: string, cb: (tx: any) => Promise<any>) => cb(mockTx),
}));

vi.mock("@schoolmitra/database", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    db: {
      ...actual.db,
      query: {
        ...actual.db.query,
        schools: {
          findFirst: (...args: any[]) => mockFindFirstSchool(...args),
        },
      },
    },
    withTenant: async (_schoolId: string, cb: (tx: any) => Promise<any>) => cb(mockTx),
  };
});

vi.mock("@/lib/apaarConsentService", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    buildAnnexure1FormHtml: vi.fn(async () => "<html><body>Annexure-1</body></html>"),
  };
});

import {
  generateUdiseSdmsExportCsv,
  syncStudentToAadhaarParity,
} from "@/lib/students/complianceSyncService";
import { markTcUdiseDropboxReleased } from "@/lib/studentExitService";
import { buildBackendApp } from "@/server/http";

const SCHOOL_ID = "11111111-1111-4111-8111-111111111111";
const STUDENT_ID = "22222222-2222-4222-8222-222222222222";
const TC_ID = "33333333-3333-4333-8333-333333333333";

async function makeSessionCookie(role: string) {
  const token = await signSessionToken({
    id: "44444444-4444-4444-8444-444444444444",
    email: `${role.toLowerCase()}@dps.edu`,
    role,
    schoolId: SCHOOL_ID,
    name: `${role} User`,
    mustChangePassword: false,
  });
  return `schoolmitra_session=${token}`;
}

describe("UDISE+ / PEN / APAAR compliance sync, export & RBAC routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelectResult.mockResolvedValue([
      {
        id: "44444444-4444-4444-8444-444444444444",
        isActive: true,
        sessionVersion: 1,
        mustChangePassword: false,
      },
    ]);
    mockFindFirstSchool.mockResolvedValue({
      id: SCHOOL_ID,
      name: "Delhi Public School",
      slug: "dps",
      udiseCode: "29200100101",
      isActive: true,
      status: "ACTIVE",
      deletedAt: null,
      subscriptionExpiresAt: null,
    });
    mockFindManyClasses.mockResolvedValue([{ id: "c1", displayName: "Class 1" }]);
    mockFindManySections.mockResolvedValue([{ id: "s1", name: "A" }]);
  });

  it("encrypts Aadhaar parity fields, syncs confirmed split, and redacts auditLogs", async () => {
    mockFindFirstStudent.mockResolvedValue({
      id: STUDENT_ID,
      schoolId: SCHOOL_ID,
      firstNameEncrypted: encryptData("Aarav"),
      lastNameEncrypted: encryptData("Sharma"),
      dateOfBirth: new Date("2018-05-10T00:00:00.000Z"),
      gender: "MALE",
      admissionType: "FRESH",
      penNumber: "12345678901",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "GRANTED",
      apaarId: null,
      apaarIdStatus: "CONSENT_PENDING",
    });

    const res = await syncStudentToAadhaarParity(
      SCHOOL_ID,
      {
        studentId: STUDENT_ID,
        nameAsPerAadhaar: "B. G. Aarav Sharma",
        dobAsPerAadhaar: "2018-05-10",
        genderAsPerAadhaar: "MALE",
        syncSchoolRecord: true,
        confirmedFirstName: "B. G. Aarav",
        confirmedLastName: "Sharma",
      },
      { id: "admin-1", email: "admin@dps.edu", role: "SCHOOL_ADMIN" },
    );

    expect(res.success).toBe(true);
    expect(res.demographicParityStatus).toBe("MATCHED");

    const patch = mockUpdateWhere.mock.calls[0]![0];
    // Stored as ciphertext — never plaintext PII
    expect(patch.nameAsPerAadhaar).not.toContain("B. G. Aarav Sharma");
    expect(patch.dobAsPerAadhaar).not.toBe("2018-05-10");
    expect(patch.firstNameEncrypted).not.toContain("B. G. Aarav");
    expect(patch.aadhaarNameMatch).toBe(true);

    // Audit log contains only field names + event — zero plaintext PII
    const auditPayload = JSON.stringify(mockInsertValues.mock.calls[0]![1]);
    expect(auditPayload).toContain("AADHAAR_PARITY_SYNCED_TO_SCHOOL_RECORD");
    expect(auditPayload).not.toContain("B. G. Aarav Sharma");
    expect(auditPayload).not.toContain("2018-05-10");
  });

  it("emits 999999999999 sentinel, DD/MM/YYYY date, and neutralizes Excel formula cells in SDMS CSV", async () => {
    mockFindManyStudents.mockResolvedValue([
      {
        id: STUDENT_ID,
        admissionNumber: "=CMD|' /C calc'!A0",
        admissionType: "TRANSFER",
        penNumber: "12345678901",
        penStatus: "PENDING_SDMS_IMPORT",
        apaarId: null,
        apaarIdStatus: "NOT_REQUESTED",
        apaarConsentStatus: "NOT_COLLECTED",
        currentClassId: "c1",
        currentSectionId: "s1",
        firstNameEncrypted: encryptData("=SUM(A1:A2)"),
        lastNameEncrypted: encryptData("Rao"),
        dateOfBirth: new Date("2018-05-10T00:00:00.000Z"),
        gender: "MALE",
        hasAadhaar: false,
        aadhaarLast4: null,
        previousSchoolUdiseCode: "29200100999",
        previousTcNumber: "TC-99",
        udiseTransferStatus: "WAITING_PREVIOUS_SCHOOL_DROPBOX",
      },
    ]);

    const exported = await generateUdiseSdmsExportCsv(SCHOOL_ID);
    expect(exported.rowCount).toBe(1);
    expect(exported.csv).toContain(`"${UDISE_NO_AADHAAR_SENTINEL}"`);
    expect(exported.csv).toContain('"10/05/2018"');
    expect(exported.csv).toContain("\"'=CMD|' /C calc'!A0\"");
    expect(exported.csv).toContain("\"'=SUM(A1:A2) Rao\"");
  });

  it("marks outgoing TC as released in UDISE+ Dropbox and writes audit log", async () => {
    mockUpdateReturning.mockResolvedValue([
      {
        id: TC_ID,
        tcNumber: "TC-2026-0001",
        udiseDropboxReleased: true,
        udiseDropboxReleasedAt: new Date("2026-12-25T00:00:00.000Z"),
      },
    ]);

    const updated = await markTcUdiseDropboxReleased(
      SCHOOL_ID,
      TC_ID,
      true,
      { id: "admin-1", email: "admin@dps.edu", role: "PRINCIPAL" },
    );

    expect(updated?.udiseDropboxReleased).toBe(true);
    const patch = mockUpdateWhere.mock.calls[0]![0];
    expect(patch.udiseDropboxReleased).toBe(true);
    expect(patch.udiseDropboxReleasedAt).toBeInstanceOf(Date);
    expect(mockInsertValues).toHaveBeenCalledTimes(1);
  });

  it("enforces 403 for TEACHER/ACCOUNTANT/PARENT and 200 with no-store, private for SCHOOL_ADMIN/PRINCIPAL", async () => {
    mockFindManyStudents.mockResolvedValue([]);
    mockFindFirstStudent.mockResolvedValue({
      id: STUDENT_ID,
      schoolId: SCHOOL_ID,
      primaryParentUserId: "99999999-9999-4999-8999-999999999999",
      apaarConsentFormUrl: null,
    });
    const app = await buildBackendApp();
    await app.ready();

    try {
      for (const role of ["TEACHER", "ACCOUNTANT", "PARENT"]) {
        const cookie = await makeSessionCookie(role);
        const csvRes = await app.inject({
          method: "GET",
          url: "/api/compliance/udise-export",
          headers: { cookie },
        });
        expect(csvRes.statusCode).toBe(403);

        const pdfRes = await app.inject({
          method: "GET",
          url: `/api/students/${STUDENT_ID}/annexure-1-pdf`,
          headers: { cookie },
        });
        expect(pdfRes.statusCode).toBe(403);
      }

      for (const role of ["SCHOOL_ADMIN", "PRINCIPAL"]) {
        const cookie = await makeSessionCookie(role);
        const csvRes = await app.inject({
          method: "GET",
          url: "/api/compliance/udise-export",
          headers: { cookie },
        });
        expect(csvRes.statusCode).toBe(200);
        expect(csvRes.headers["cache-control"]).toBe("no-store, private");

        const pdfRes = await app.inject({
          method: "GET",
          url: `/api/students/${STUDENT_ID}/annexure-1-pdf`,
          headers: { cookie },
        });
        expect(pdfRes.statusCode).toBe(200);
        expect(pdfRes.headers["cache-control"]).toBe("no-store, private");
      }
    } finally {
      await app.close();
    }
  });
});
