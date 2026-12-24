import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { buildBackendApp } from "../http";
import { signSessionToken } from "@/lib/auth/sessionToken";
import { withPlatformContext, withTenant } from "@schoolmitra/database/tenant";
import {
  academicYears,
  admissionApplications,
  admissionWorkflowSteps,
  roles,
  students,
  userRoles,
  users,
} from "@schoolmitra/database/schema";

interface TestActor {
  id: string;
  email: string;
  schoolId: string;
  role: string;
  sessionVersion: number;
}

describe("Checkpoint 3: Fastify Admissions & Student 360 RBAC + DPDP + Cross-Tenant Isolation", () => {
  let app: FastifyInstance;
  let schoolAAdmin: TestActor | null = null;
  let schoolATeacher: TestActor | null = null;
  let schoolAAcademicYearId: string | null = null;
  let schoolBStudentId: string | null = null;
  let schoolBAppId: string | null = null;
  let schoolBId = "22222222-2222-4222-8222-222222222222";
  const createdAppIds: Array<{ id: string; schoolId: string }> = [];

  beforeAll(async () => {
    app = await buildBackendApp();
    await app.ready();

    const adminRows = await withPlatformContext(async (tx) => {
      return await tx
        .select({
          id: users.id,
          email: users.email,
          schoolId: users.schoolId,
          sessionVersion: users.sessionVersion,
          roleName: roles.name,
        })
        .from(users)
        .innerJoin(userRoles, eq(userRoles.userId, users.id))
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(
          and(
            eq(users.isActive, true),
            isNotNull(users.schoolId),
            eq(roles.name, "SCHOOL_ADMIN"),
          ),
        )
        .limit(1);
    });

    const foundAdmin = adminRows[0];
    if (foundAdmin && foundAdmin.schoolId) {
      schoolAAdmin = {
        id: foundAdmin.id,
        email: foundAdmin.email,
        schoolId: foundAdmin.schoolId,
        role: foundAdmin.roleName,
        sessionVersion: foundAdmin.sessionVersion ?? 1,
      };

      const [tRows, ayRows, otherStudents, otherApps] =
        await withPlatformContext(async (tx) => {
          const teachers = await tx
            .select({
              id: users.id,
              email: users.email,
              schoolId: users.schoolId,
              sessionVersion: users.sessionVersion,
              roleName: roles.name,
            })
            .from(users)
            .innerJoin(userRoles, eq(userRoles.userId, users.id))
            .innerJoin(roles, eq(userRoles.roleId, roles.id))
            .where(
              and(
                eq(users.isActive, true),
                eq(users.schoolId, foundAdmin.schoolId!),
                eq(roles.name, "TEACHER"),
              ),
            )
            .limit(1);

          const years = await tx
            .select({ id: academicYears.id })
            .from(academicYears)
            .where(
              and(
                eq(academicYears.schoolId, foundAdmin.schoolId!),
                eq(academicYears.isActive, true),
              ),
            )
            .limit(1);

          const oStudents = await tx
            .select({ id: students.id, schoolId: students.schoolId })
            .from(students)
            .where(ne(students.schoolId, foundAdmin.schoolId!))
            .limit(1);

          const oApps = await tx
            .select({
              id: admissionApplications.id,
              schoolId: admissionApplications.schoolId,
            })
            .from(admissionApplications)
            .where(ne(admissionApplications.schoolId, foundAdmin.schoolId!))
            .limit(1);

          return [teachers, years, oStudents, oApps];
        });

      const foundTeacher = tRows[0];
      if (foundTeacher && foundTeacher.schoolId) {
        schoolATeacher = {
          id: foundTeacher.id,
          email: foundTeacher.email,
          schoolId: foundTeacher.schoolId,
          role: foundTeacher.roleName,
          sessionVersion: foundTeacher.sessionVersion ?? 1,
        };
      }
      schoolAAcademicYearId = ayRows[0]?.id ?? null;
      if (otherStudents[0]) {
        schoolBStudentId = otherStudents[0].id;
        schoolBId = otherStudents[0].schoolId;
      }
      if (otherApps[0]) {
        schoolBAppId = otherApps[0].id;
      }
    }
  });

  afterAll(async () => {
    for (const item of createdAppIds) {
      try {
        await withTenant(item.schoolId, async (tx) => {
          await tx
            .delete(admissionWorkflowSteps)
            .where(
              and(
                eq(admissionWorkflowSteps.applicationId, item.id),
                eq(admissionWorkflowSteps.schoolId, item.schoolId),
              ),
            );
          await tx
            .delete(admissionApplications)
            .where(
              and(
                eq(admissionApplications.id, item.id),
                eq(admissionApplications.schoolId, item.schoolId),
              ),
            );
        });
      } catch {}
    }
    await app?.close();
  });

  async function makeAuthHeader(actor: TestActor) {
    const token = await signSessionToken({
      id: actor.id,
      email: actor.email,
      schoolId: actor.schoolId,
      role: actor.role,
      sessionVersion: actor.sessionVersion,
    });
    return { authorization: `Bearer ${token}` };
  }

  it("rejects unauthenticated requests to Admissions & Students endpoints with 401", async () => {
    const res1 = await app.inject({
      method: "GET",
      url: "/trpc/admissions.getDashboard",
    });
    expect(res1.statusCode).toBe(401);

    const res2 = await app.inject({
      method: "GET",
      url: "/trpc/students.getDirectoryData",
    });
    expect(res2.statusCode).toBe(401);

    const res3 = await app.inject({
      method: "GET",
      url: "/trpc/identity.getWorkspace",
    });
    expect(res3.statusCode).toBe(401);
  });

  it("denies TEACHER access (403) on admin-only Admissions, ID Issuance, and Student deletion/access endpoints", async () => {
    if (!schoolATeacher) return;
    const headers = await makeAuthHeader(schoolATeacher);

    const admRes = await app.inject({
      method: "GET",
      url: "/trpc/admissions.getDashboard",
      headers,
    });
    expect(admRes.statusCode).toBe(403);

    const accRes = await app.inject({
      method: "GET",
      url: "/trpc/students.access.getQueue",
      headers,
    });
    expect(accRes.statusCode).toBe(403);

    const delRes = await app.inject({
      method: "POST",
      url: "/trpc/students.deleteCompletely",
      headers,
      payload: {
        json: { studentId: "11111111-1111-4111-8111-111111111111" },
      },
    });
    expect(delRes.statusCode).toBe(403);
  });

  it("denies SCHOOL_ADMIN from Principal-only merit release (403) and blocks cross-tenant Student/Admission reads", async () => {
    if (!schoolAAdmin) return;
    const headers = await makeAuthHeader(schoolAAdmin);

    const meritRes = await app.inject({
      method: "POST",
      url: "/trpc/admissions.entrance.approveMeritList",
      headers: { ...headers, "x-tenant-id": schoolBId },
      payload: {
        json: {
          assessmentId: "11111111-1111-4111-8111-111111111111",
          availableGeneralSeats: 10,
        },
      },
    });
    expect(meritRes.statusCode).toBe(403);

    if (schoolBAppId) {
      const crossAppRes = await app.inject({
        method: "GET",
        url: `/trpc/admissions.getDetail?input=${encodeURIComponent(
          JSON.stringify({ json: { applicationId: schoolBAppId } }),
        )}`,
        headers: { ...headers, "x-tenant-id": schoolBId },
      });
      expect(crossAppRes.statusCode).toBe(404);
    }

    if (schoolBStudentId) {
      const crossStuRes = await app.inject({
        method: "GET",
        url: `/trpc/students.get360?input=${encodeURIComponent(
          JSON.stringify({ json: { studentId: schoolBStudentId } }),
        )}`,
        headers: { ...headers, "x-tenant-id": schoolBId },
      });
      expect(crossStuRes.statusCode).toBe(200);
      const parsed = crossStuRes.json();
      expect(parsed?.result?.data?.json?.found).toBe(false);
    }
  });

  it("allows SCHOOL_ADMIN Admissions read/write round-trip and masks Aadhaar PII under DPDP", async () => {
    if (!schoolAAdmin || !schoolAAcademicYearId) return;
    const headers = await makeAuthHeader(schoolAAdmin);

    const submitRes = await app.inject({
      method: "POST",
      url: "/trpc/admissions.submitWizardApplication",
      headers,
      payload: {
        json: {
          formData: {
            academicYearId: schoolAAcademicYearId,
            applicantName: "Checkpoint Three Pupil",
            dateOfBirth: "2018-04-12",
            gender: "FEMALE",
            category: "GENERAL",
            gradeAppliedFor: "CLASS_1",
            fatherName: "Vikram Pupil",
            motherName: "Meera Pupil",
            primaryContactMobile: "9876501234",
            primaryContactEmail: "vikram.pupil@example.com",
            address: "12 Rose Garden, New Delhi",
            pincode: "110001",
            aadhaarNumber: "234567894321",
            isRteApplicant: false,
            optInTransport: false,
            optInHostel: false,
            hasSiblingInSchool: false,
          },
          consentData: { admission_data: true },
          documentKeys: {},
        },
      },
    });
    expect(submitRes.statusCode).toBe(200);
    const submitJson = submitRes.json();
    const createdId = submitJson?.result?.data?.json?.applicationId;
    expect(submitJson?.result?.data?.json?.success).toBe(true);
    expect(createdId).toBeTruthy();

    createdAppIds.push({ id: createdId, schoolId: schoolAAdmin.schoolId });

    const detailRes = await app.inject({
      method: "GET",
      url: `/trpc/admissions.getDetail?input=${encodeURIComponent(
        JSON.stringify({ json: { applicationId: createdId } }),
      )}`,
      headers,
    });
    expect(detailRes.statusCode).toBe(200);
    const detailJson = detailRes.json();
    const appDetail = detailJson?.result?.data?.json?.application;
    expect(appDetail?.applicantName).toBe("Checkpoint Three Pupil");
    expect(appDetail?.aadhaarMasked).toBe("XXXX-XXXX-4321");
    expect(JSON.stringify(detailJson)).not.toContain("234567894321");

    const dirRes = await app.inject({
      method: "GET",
      url: "/trpc/students.getDirectoryData",
      headers,
    });
    expect(dirRes.statusCode).toBe(200);
    const dirJson = dirRes.json();
    expect(Array.isArray(dirJson?.result?.data?.json?.mappedStudents)).toBe(
      true,
    );
  });
});
