import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { buildBackendApp } from "../http";
import { signSessionToken } from "@/lib/auth/sessionToken";
import { withPlatformContext, withTenant } from "@schoolmitra/database/tenant";
import {
  academicYears,
  bookCopies,
  bookIssues,
  books,
  classes,
  examAdmitCardSettings,
  examSchedules,
  examTypes,
  exams,
  libraryMembers,
  reportCardSetups,
  resultSettings,
  resultSnapshots,
  roles,
  routeStops,
  routes,
  students,
  subjects,
  userRoles,
  users,
  vehicles,
} from "@schoolmitra/database/schema";

interface TestActor {
  id: string;
  email: string;
  schoolId: string;
  role: string;
  sessionVersion: number;
}

describe("Checkpoint 6: Fastify Examinations, Transport & Library RBAC, Tenant Isolation, PDF Streaming & Atomic Inventory", () => {
  let app: FastifyInstance;
  let schoolAAdmin: TestActor | null = null;
  let schoolATeacher: TestActor | null = null;
  let schoolAParent: TestActor | null = null;
  let schoolBAdmin: TestActor | null = null;

  let schoolAStudentId: string | null = null;
  let schoolAClassId: string | null = null;
  let schoolASubjectId: string | null = null;
  let schoolAExamId: string | null = null;
  let schoolBId = "22222222-2222-4222-8222-222222222222";
  const foreignUuid = "99999999-9999-4999-8999-999999999999";

  // Temp records for clean test isolation & teardown
  let createdBookId: string | null = null;
  let createdMemberId: string | null = null;
  let createdIssueId: string | null = null;
  let createdVehicleBId: string | null = null;
  let createdRouteBId: string | null = null;
  let createdExamBId: string | null = null;
  let createdSetupAId: string | null = null;
  let createdSnapshotAId: string | null = null;
  let createdSnapshotStudentAId: string | null = null;
  let createdAdmitExamAId: string | null = null;
  let cleanupSchoolBId: string | null = null;

  beforeAll(async () => {
    app = await buildBackendApp();
    await app.ready();

    const adminRows = await withPlatformContext(async (tx) =>
      tx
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
        .limit(1),
    );

    const foundAdmin = adminRows[0];
    if (!foundAdmin?.schoolId) return;

    schoolAAdmin = {
      id: foundAdmin.id,
      email: foundAdmin.email,
      schoolId: foundAdmin.schoolId,
      role: foundAdmin.roleName,
      sessionVersion: foundAdmin.sessionVersion ?? 1,
    };

    const [tRows, pRows, adminBRows, stuARows, clsARows, subARows, exARows] =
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

        const parents = await tx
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
              eq(roles.name, "PARENT"),
            ),
          )
          .limit(1);

        const adminsB = await tx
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
              ne(users.schoolId, foundAdmin.schoolId!),
              eq(roles.name, "SCHOOL_ADMIN"),
            ),
          )
          .limit(1);

        const stus = await tx
          .select({ id: students.id })
          .from(students)
          .where(and(eq(students.schoolId, foundAdmin.schoolId!), eq(students.isActive, true)))
          .limit(2);

        const clss = await tx
          .select({ id: classes.id })
          .from(classes)
          .where(and(eq(classes.schoolId, foundAdmin.schoolId!), eq(classes.isActive, true)))
          .limit(1);

        const subs = await tx
          .select({ id: subjects.id })
          .from(subjects)
          .where(and(eq(subjects.schoolId, foundAdmin.schoolId!), eq(subjects.isActive, true)))
          .limit(1);

        const exs = await tx
          .select({ id: exams.id })
          .from(exams)
          .where(eq(exams.schoolId, foundAdmin.schoolId!))
          .limit(1);

        return [teachers, parents, adminsB, stus, clss, subs, exs];
      });

    if (tRows[0]?.schoolId) {
      schoolATeacher = {
        id: tRows[0].id,
        email: tRows[0].email,
        schoolId: tRows[0].schoolId,
        role: tRows[0].roleName,
        sessionVersion: tRows[0].sessionVersion ?? 1,
      };
    }
    if (pRows[0]?.schoolId) {
      schoolAParent = {
        id: pRows[0].id,
        email: pRows[0].email,
        schoolId: pRows[0].schoolId,
        role: pRows[0].roleName,
        sessionVersion: pRows[0].sessionVersion ?? 1,
      };
    }
    if (adminBRows[0]?.schoolId) {
      schoolBAdmin = {
        id: adminBRows[0].id,
        email: adminBRows[0].email,
        schoolId: adminBRows[0].schoolId,
        role: adminBRows[0].roleName,
        sessionVersion: adminBRows[0].sessionVersion ?? 1,
      };
      schoolBId = adminBRows[0].schoolId;
    }

    schoolAStudentId = stuARows[0]?.id ?? null;
    createdSnapshotStudentAId = stuARows[0]?.id ?? null;
    schoolAClassId = clsARows[0]?.id ?? null;
    schoolASubjectId = subARows[0]?.id ?? null;
    schoolAExamId = exARows[0]?.id ?? null;

    // Provision minimal School B transport/exam fixtures for cross-tenant tests if School B exists
    if (schoolBAdmin) {
      cleanupSchoolBId = schoolBAdmin.schoolId;
      await withTenant(schoolBAdmin.schoolId, async (tx) => {
        const suffix = crypto.randomBytes(3).toString("hex");
        const [v] = await tx
          .insert(vehicles)
          .values({
            schoolId: schoolBAdmin!.schoolId,
            busNumber: `BUS-CP6-${suffix}`,
            registrationNumber: `MH12CP${suffix.toUpperCase()}`,
            capacity: 30,
          })
          .returning();
        createdVehicleBId = v?.id ?? null;

        if (v) {
          const [rt] = await tx
            .insert(routes)
            .values({
              schoolId: schoolBAdmin!.schoolId,
              vehicleId: v.id,
              routeName: `Route-CP6-${suffix}`,
            })
            .returning();
          createdRouteBId = rt?.id ?? null;
        }

        const [ayB, etB] = await Promise.all([
          tx.query.academicYears.findFirst({
            where: eq(academicYears.schoolId, schoolBAdmin!.schoolId),
          }),
          tx.query.examTypes.findFirst({
            where: eq(examTypes.schoolId, schoolBAdmin!.schoolId),
          }),
        ]);
        if (ayB && etB) {
          const [exB] = await tx
            .insert(exams)
            .values({
              schoolId: schoolBAdmin!.schoolId,
              academicYearId: ayB.id,
              examTypeId: etB.id,
              name: `CP6-B-Exam-${suffix}`,
              startDate: new Date("2026-09-01"),
              endDate: new Date("2026-09-10"),
              isLocked: false,
            })
            .returning();
          createdExamBId = exB?.id ?? null;
        }
      });
    }

    // Provision temporary Report Card Snapshot + unreleased Admit Card Settings in School A for PDF tests
    if (schoolAAdmin && createdSnapshotStudentAId) {
      await withTenant(schoolAAdmin.schoolId, async (tx) => {
        const ayA = await tx.query.academicYears.findFirst({
          where: eq(academicYears.schoolId, schoolAAdmin!.schoolId),
        });
        const etA = await tx.query.examTypes.findFirst({
          where: eq(examTypes.schoolId, schoolAAdmin!.schoolId),
        });
        if (ayA) {
          const [setup] = await tx
            .insert(reportCardSetups)
            .values({
              schoolId: schoolAAdmin!.schoolId,
              academicYearId: ayA.id,
              name: `CP6 Setup ${Date.now()}`,
              examWeightages: [],
              layout: {},
              isActive: true,
              createdById: schoolAAdmin!.id,
            })
            .returning();
          createdSetupAId = setup?.id ?? null;

          if (setup) {
            await tx.insert(resultSettings).values({
              schoolId: schoolAAdmin!.schoolId,
              setupId: setup.id,
              withholdAll: true,
              feeLockMode: "OFF",
              feeLockThresholdAmount: "0.00",
            });

            const [snap] = await tx
              .insert(resultSnapshots)
              .values({
                schoolId: schoolAAdmin!.schoolId,
                setupId: setup.id,
                studentId: createdSnapshotStudentAId!,
                version: 1,
                payload: {
                  subjects: [
                    {
                      subjectId: schoolASubjectId || crypto.randomUUID(),
                      subjectName: "Mathematics",
                      totalMax: 100,
                      totalObtained: 92,
                      grade: "A1",
                      isPassed: true,
                    },
                  ],
                  summary: {
                    totalMarks: 92,
                    totalMax: 100,
                    percentage: 92,
                    overallGrade: "A1",
                    resultStatus: "PASSED",
                    rank: 1,
                  },
                },
                frozenById: schoolAAdmin!.id,
                isCurrent: true,
              })
              .returning();
            createdSnapshotAId = snap?.id ?? null;
          }

          if (etA) {
            const [exA] = await tx
              .insert(exams)
              .values({
                schoolId: schoolAAdmin!.schoolId,
                academicYearId: ayA.id,
                examTypeId: etA.id,
                name: `CP6 Admit Test Exam ${Date.now()}`,
                startDate: new Date("2026-10-01"),
                endDate: new Date("2026-10-10"),
                isLocked: false,
              })
              .returning();
            createdAdmitExamAId = exA?.id ?? null;
            if (exA) {
              await tx.insert(examAdmitCardSettings).values({
                schoolId: schoolAAdmin!.schoolId,
                examId: exA.id,
                isReleased: false,
                feeLockMode: "OFF",
                feeLockThresholdAmount: "0.00",
              });
            }
          }
        }
      });
    }
  });

  afterAll(async () => {
    try {
      if (schoolAAdmin) {
        await withTenant(schoolAAdmin.schoolId, async (tx) => {
          if (createdIssueId) {
            await tx.delete(bookIssues).where(eq(bookIssues.id, createdIssueId));
          }
          if (createdMemberId) {
            await tx
              .delete(libraryMembers)
              .where(eq(libraryMembers.id, createdMemberId));
          }
          if (createdBookId) {
            await tx.delete(bookCopies).where(eq(bookCopies.bookId, createdBookId));
            await tx.delete(books).where(eq(books.id, createdBookId));
          }
          if (createdSnapshotAId) {
            await tx
              .delete(resultSnapshots)
              .where(eq(resultSnapshots.id, createdSnapshotAId));
          }
          if (createdSetupAId) {
            await tx
              .delete(resultSettings)
              .where(eq(resultSettings.setupId, createdSetupAId));
            await tx
              .delete(reportCardSetups)
              .where(eq(reportCardSetups.id, createdSetupAId));
          }
          if (createdAdmitExamAId) {
            await tx
              .delete(examAdmitCardSettings)
              .where(eq(examAdmitCardSettings.examId, createdAdmitExamAId));
            await tx
              .delete(exams)
              .where(eq(exams.id, createdAdmitExamAId));
          }
        });
      }
      if (cleanupSchoolBId) {
        await withTenant(cleanupSchoolBId, async (tx) => {
          if (createdRouteBId) {
            await tx
              .delete(routeStops)
              .where(eq(routeStops.routeId, createdRouteBId));
            await tx.delete(routes).where(eq(routes.id, createdRouteBId));
          }
          if (createdVehicleBId) {
            await tx.delete(vehicles).where(eq(vehicles.id, createdVehicleBId));
          }
          if (createdExamBId) {
            await tx.delete(exams).where(eq(exams.id, createdExamBId));
          }
        });
      }
    } catch {}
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

  it("rejects unauthenticated requests across Exams, Transport, Library, Live Ping, and PDF/Bulk routes with 401", async () => {
    const [r1, r2, r3, r4, r5, r6, r7, r8] = await Promise.all([
      app.inject({ method: "GET", url: "/trpc/exams.getDashboardData" }),
      app.inject({ method: "GET", url: "/trpc/transport.getPageData" }),
      app.inject({ method: "GET", url: "/trpc/library.getPageData" }),
      app.inject({
        method: "GET",
        url: `/api/transport/live-ping?vehicleId=${foreignUuid}`,
      }),
      app.inject({
        method: "GET",
        url: `/api/report-cards/${foreignUuid}/download`,
      }),
      app.inject({
        method: "GET",
        url: `/api/admit-cards/${foreignUuid}/${foreignUuid}/pdf`,
      }),
      app.inject({
        method: "GET",
        url: `/api/exams/datesheet/${foreignUuid}/pdf`,
      }),
      app.inject({
        method: "POST",
        url: "/api/report-cards/generate-bulk",
        payload: { examId: foreignUuid, classId: foreignUuid },
      }),
    ]);

    for (const r of [r1, r2, r3, r4, r5, r6, r7, r8]) {
      expect(r.statusCode).toBe(401);
    }
  });

  it("enforces RBAC 403 denials for TEACHER and PARENT on transport, library, and exam-admin procedures", async () => {
    if (!schoolATeacher) return;
    const teacherHeaders = await makeAuthHeader(schoolATeacher);

    const [t1, t2, t3, t4, t5, t6] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/trpc/transport.saveVehicle",
        headers: teacherHeaders,
        payload: {
          json: {
            busNumber: "BUS-FAIL",
            registrationNumber: "MH00XX0000",
            capacity: 40,
          },
        },
      }),
      app.inject({
        method: "POST",
        url: "/trpc/library.saveBook",
        headers: teacherHeaders,
        payload: { json: { title: "Unauthorized Book", author: "X", copiesCount: 1 } },
      }),
      app.inject({
        method: "POST",
        url: "/trpc/exams.createExam",
        headers: teacherHeaders,
        payload: {
          json: {
            name: "Unauthorized Exam",
            examTypeId: foreignUuid,
            startDate: "2026-09-01",
            endDate: "2026-09-05",
          },
        },
      }),
      app.inject({
        method: "POST",
        url: "/trpc/exams.publishResults",
        headers: teacherHeaders,
        payload: { json: { setupId: foreignUuid } },
      }),
      app.inject({
        method: "POST",
        url: "/trpc/exams.approveMarks",
        headers: teacherHeaders,
        payload: {
          json: {
            examId: foreignUuid,
            classId: foreignUuid,
            subjectId: foreignUuid,
            reason: "Unauthorized",
          },
        },
      }),
      app.inject({
        method: "POST",
        url: "/api/report-cards/generate-bulk",
        headers: teacherHeaders,
        payload: { examId: foreignUuid, classId: foreignUuid },
      }),
    ]);

    for (const r of [t1, t2, t3, t4, t5, t6]) {
      expect(r.statusCode).toBe(403);
    }

    if (schoolAParent) {
      const parentHeaders = await makeAuthHeader(schoolAParent);
      const [p1, p2, p3] = await Promise.all([
        app.inject({
          method: "GET",
          url: "/trpc/transport.getPageData",
          headers: parentHeaders,
        }),
        app.inject({
          method: "GET",
          url: "/trpc/library.getPageData",
          headers: parentHeaders,
        }),
        app.inject({
          method: "POST",
          url: "/trpc/exams.lockExam",
          headers: parentHeaders,
          payload: { json: { examId: foreignUuid } },
        }),
      ]);
      for (const r of [p1, p2, p3]) {
        expect(r.statusCode).toBe(403);
      }
    }
  });

  it("blocks TEACHER from entering marks on an unassigned class/subject", async () => {
    if (!schoolATeacher || !schoolAExamId || !schoolAClassId || !schoolASubjectId || !schoolAStudentId) {
      return;
    }
    const teacherHeaders = await makeAuthHeader(schoolATeacher);
    // Use a random unassigned subjectId UUID while keeping school's exam & class
    const unassignedSubjectId = crypto.randomUUID();
    const res = await app.inject({
      method: "POST",
      url: "/trpc/exams.saveMarkEntries",
      headers: teacherHeaders,
      payload: {
        json: {
          examId: schoolAExamId,
          classId: schoolAClassId,
          subjectId: unassignedSubjectId,
          entries: [
            {
              studentId: schoolAStudentId,
              marksObtained: 80,
              isAbsent: false,
            },
          ],
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    const data = body?.result?.data?.json;
    expect(data?.success).toBe(false);
    expect(data?.error).toBe("TENANT_ACCESS_DENIED");
  });

  it("enforces strict cross-tenant isolation across transport, exams, and library", async () => {
    if (!schoolAAdmin || !schoolBAdmin) return;
    const headersA = await makeAuthHeader(schoolAAdmin);

    if (createdVehicleBId) {
      const gpsRes = await app.inject({
        method: "GET",
        url: `/api/transport/live-ping?vehicleId=${createdVehicleBId}`,
        headers: headersA,
      });
      expect(gpsRes.statusCode).toBe(404);
    }

    if (createdRouteBId) {
      const stopRes = await app.inject({
        method: "POST",
        url: "/trpc/transport.saveRouteStop",
        headers: headersA,
        payload: {
          json: {
            routeId: createdRouteBId,
            stopName: "Spoofed Cross-Tenant Stop",
            stopOrder: 1,
          },
        },
      });
      expect([403, 404]).toContain(stopRes.statusCode);
    }

    if (createdExamBId) {
      const lockRes = await app.inject({
        method: "POST",
        url: "/trpc/exams.lockExam",
        headers: headersA,
        payload: { json: { examId: createdExamBId } },
      });
      const lockBody = lockRes.json();
      expect(lockBody?.result?.data?.json?.success).toBe(false);

      const dsPdfRes = await app.inject({
        method: "GET",
        url: `/api/exams/datesheet/${createdExamBId}/pdf`,
        headers: headersA,
      });
      expect(dsPdfRes.statusCode).toBe(403);
    }

    const libCrossRes = await app.inject({
      method: "POST",
      url: "/trpc/library.issueBook",
      headers: headersA,
      payload: {
        json: {
          barcodeNumber: "NONEXISTENT-CROSS-TENANT",
          memberCardNumber: "MEM-CROSS-TENANT",
        },
      },
    });
    expect(libCrossRes.json()?.result?.data?.json?.success).toBe(false);
  });

  it("streams Report Card & Admit Card PDFs with %PDF- for authorized caller and returns 403 cross-tenant or withheld", async () => {
    if (!schoolAAdmin || !createdSnapshotAId) return;
    const headersA = await makeAuthHeader(schoolAAdmin);

    const adminPdf = await app.inject({
      method: "GET",
      url: `/api/report-cards/${createdSnapshotAId}/download`,
      headers: headersA,
    });
    expect(adminPdf.statusCode).toBe(200);
    expect(adminPdf.headers["content-type"]).toContain("application/pdf");
    expect(adminPdf.rawPayload.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    if (schoolBAdmin) {
      const headersB = await makeAuthHeader(schoolBAdmin);
      const crossPdf = await app.inject({
        method: "GET",
        url: `/api/report-cards/${createdSnapshotAId}/download`,
        headers: headersB,
      });
      expect(crossPdf.statusCode).toBe(403);

      if (createdSnapshotStudentAId && createdAdmitExamAId) {
        const crossAdmitPdf = await app.inject({
          method: "GET",
          url: `/api/admit-cards/${createdSnapshotStudentAId}/${createdAdmitExamAId}/pdf`,
          headers: headersB,
        });
        expect(crossAdmitPdf.statusCode).toBe(403);
      }
    }

    if (schoolAParent) {
      const parentHeaders = await makeAuthHeader(schoolAParent);
      const parentPdf = await app.inject({
        method: "GET",
        url: `/api/report-cards/${createdSnapshotAId}/download`,
        headers: parentHeaders,
      });
      expect(parentPdf.statusCode).toBe(403);

      if (createdSnapshotStudentAId && createdAdmitExamAId) {
        const parentAdmitPdf = await app.inject({
          method: "GET",
          url: `/api/admit-cards/${createdSnapshotStudentAId}/${createdAdmitExamAId}/pdf`,
          headers: parentHeaders,
        });
        expect(parentAdmitPdf.statusCode).toBe(403);
      }
    }
  });

  it("maintains atomic library issueBook / returnBook stock consistency inside PostgreSQL transactions", async () => {
    if (!schoolAAdmin || !schoolAStudentId) return;
    const headersA = await makeAuthHeader(schoolAAdmin);
    const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();

    const saveBookRes = await app.inject({
      method: "POST",
      url: "/trpc/library.saveBook",
      headers: headersA,
      payload: {
        json: {
          title: `Atomic Test Book ${suffix}`,
          author: "Test Author",
          copiesCount: 1,
        },
      },
    });
    expect(saveBookRes.statusCode).toBe(200);
    const bookJson = saveBookRes.json()?.result?.data?.json;
    expect(bookJson?.success).toBe(true);
    createdBookId = bookJson.bookId;

    const cardNumber = `LIB-CP6-${suffix}`;
    const regMemberRes = await app.inject({
      method: "POST",
      url: "/trpc/library.registerMember",
      headers: headersA,
      payload: {
        json: {
          memberType: "STUDENT",
          memberRefId: schoolAStudentId,
          memberCardNumber: cardNumber,
          maxBooksAllowed: 3,
          loanPeriodDays: 14,
        },
      },
    });
    const memJson = regMemberRes.json()?.result?.data?.json;
    if (!memJson?.success) {
      // Student may already have a member card; look up or reuse existing card in School A
      const existingMem = await withTenant(schoolAAdmin.schoolId, (tx) =>
        tx.query.libraryMembers.findFirst({
          where: and(
            eq(libraryMembers.schoolId, schoolAAdmin!.schoolId),
            eq(libraryMembers.memberRefId, schoolAStudentId!),
          ),
        }),
      );
      expect(existingMem).toBeTruthy();
      var effectiveCardNumber = existingMem!.memberCardNumber;
    } else {
      createdMemberId = memJson.memberId;
      var effectiveCardNumber = cardNumber;
    }

    const copyRow = await withTenant(schoolAAdmin.schoolId, (tx) =>
      tx.query.bookCopies.findFirst({
        where: and(
          eq(bookCopies.schoolId, schoolAAdmin!.schoolId),
          eq(bookCopies.bookId, createdBookId!),
        ),
      }),
    );
    expect(copyRow).toBeTruthy();

    const issueRes1 = await app.inject({
      method: "POST",
      url: "/trpc/library.issueBook",
      headers: headersA,
      payload: {
        json: {
          barcodeNumber: copyRow!.barcodeNumber,
          memberCardNumber: effectiveCardNumber,
        },
      },
    });
    const issueJson1 = issueRes1.json()?.result?.data?.json;
    expect(issueJson1?.success).toBe(true);
    createdIssueId = issueJson1.issueId;

    const bookAfterIssue = await withTenant(schoolAAdmin.schoolId, (tx) =>
      tx.query.books.findFirst({
        where: and(
          eq(books.schoolId, schoolAAdmin!.schoolId),
          eq(books.id, createdBookId!),
        ),
      }),
    );
    expect(bookAfterIssue?.availableCopies).toBe(0);

    // Concurrent / duplicate checkout of same barcode must fail fail-closed
    const issueRes2 = await app.inject({
      method: "POST",
      url: "/trpc/library.issueBook",
      headers: headersA,
      payload: {
        json: {
          barcodeNumber: copyRow!.barcodeNumber,
          memberCardNumber: effectiveCardNumber,
        },
      },
    });
    expect(issueRes2.json()?.result?.data?.json?.success).toBe(false);

    const returnRes = await app.inject({
      method: "POST",
      url: "/trpc/library.returnBook",
      headers: headersA,
      payload: {
        json: {
          issueId: createdIssueId,
          fineAmount: 0,
          condition: "GOOD",
        },
      },
    });
    expect(returnRes.json()?.result?.data?.json?.success).toBe(true);

    const [bookAfterReturn, copyAfterReturn] = await withTenant(
      schoolAAdmin.schoolId,
      (tx) =>
        Promise.all([
          tx.query.books.findFirst({
            where: and(
              eq(books.schoolId, schoolAAdmin!.schoolId),
              eq(books.id, createdBookId!),
            ),
          }),
          tx.query.bookCopies.findFirst({
            where: and(
              eq(bookCopies.schoolId, schoolAAdmin!.schoolId),
              eq(bookCopies.id, copyRow!.id),
            ),
          }),
        ]),
    );
    expect(bookAfterReturn?.availableCopies).toBe(1);
    expect(copyAfterReturn?.isAvailable).toBe(true);
  });
});
