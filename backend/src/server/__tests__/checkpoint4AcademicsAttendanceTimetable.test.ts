import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { buildBackendApp } from "../http";
import { signSessionToken } from "@/lib/auth/sessionToken";
import { withPlatformContext } from "@schoolmitra/database/tenant";
import {
  classes,
  classSubjects,
  roles,
  rooms,
  sections,
  sectionSubjectTeachers,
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

describe("Checkpoint 4: Fastify Academics, Attendance, Timetable & Rooms RBAC + Tenant Isolation", () => {
  let app: FastifyInstance;
  let schoolAAdmin: TestActor | null = null;
  let schoolATeacher: TestActor | null = null;
  let schoolAParent: TestActor | null = null;
  let assignedSectionId: string | null = null;
  let unassignedSectionId: string | null = null;
  let schoolAClassId: string | null = null;
  let schoolASectionId: string | null = null;
  let schoolBId = "22222222-2222-4222-8222-222222222222";
  let schoolBClassId = "33333333-3333-4333-8333-333333333333";
  let schoolBSectionId = "44444444-4444-4444-8444-444444444444";
  let schoolBRoomId = "55555555-5555-4555-8555-555555555555";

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

      const [tRows, pRows, secA, clsA, secOther, clsOther, roomOther] =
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

          const schoolASections = await tx
            .select({
              id: sections.id,
              classId: sections.classId,
              classTeacherId: sections.classTeacherId,
            })
            .from(sections)
            .where(and(eq(sections.schoolId, foundAdmin.schoolId!), eq(sections.isActive, true)))
            .limit(20);

          const schoolAClasses = await tx
            .select({ id: classes.id })
            .from(classes)
            .where(and(eq(classes.schoolId, foundAdmin.schoolId!), eq(classes.isActive, true)))
            .limit(5);

          const otherSecs = await tx
            .select({ id: sections.id, schoolId: sections.schoolId, classId: sections.classId })
            .from(sections)
            .where(ne(sections.schoolId, foundAdmin.schoolId!))
            .limit(1);

          const otherClasses = await tx
            .select({ id: classes.id, schoolId: classes.schoolId })
            .from(classes)
            .where(ne(classes.schoolId, foundAdmin.schoolId!))
            .limit(1);

          const otherRooms = await tx
            .select({ id: rooms.id, schoolId: rooms.schoolId })
            .from(rooms)
            .where(ne(rooms.schoolId, foundAdmin.schoolId!))
            .limit(1);

          return [teachers, parents, schoolASections, schoolAClasses, otherSecs, otherClasses, otherRooms];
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

        const [sstRows, csRows] = await withPlatformContext(async (tx) => {
          const ssts = await tx
            .select({ sectionId: sectionSubjectTeachers.sectionId })
            .from(sectionSubjectTeachers)
            .where(
              and(
                eq(sectionSubjectTeachers.schoolId, foundAdmin.schoolId!),
                eq(sectionSubjectTeachers.teacherId, foundTeacher.id),
                eq(sectionSubjectTeachers.isActive, true),
              ),
            );
          const css = await tx
            .select({ classId: classSubjects.classId })
            .from(classSubjects)
            .where(
              and(
                eq(classSubjects.schoolId, foundAdmin.schoolId!),
                eq(classSubjects.assignedTeacherId, foundTeacher.id),
              ),
            );
          return [ssts, css];
        });

        const assignedSstIds = new Set(sstRows.map((r) => r.sectionId));
        const assignedClassIds = new Set(csRows.map((r) => r.classId));

        for (const s of secA) {
          const isAssigned =
            s.classTeacherId === foundTeacher.id ||
            assignedSstIds.has(s.id) ||
            assignedClassIds.has(s.classId);
          if (isAssigned && !assignedSectionId) {
            assignedSectionId = s.id;
          }
          if (!isAssigned && !unassignedSectionId) {
            unassignedSectionId = s.id;
          }
        }
      }

      const foundParent = pRows[0];
      if (foundParent && foundParent.schoolId) {
        schoolAParent = {
          id: foundParent.id,
          email: foundParent.email,
          schoolId: foundParent.schoolId,
          role: foundParent.roleName,
          sessionVersion: foundParent.sessionVersion ?? 1,
        };
      }

      schoolAClassId = clsA[0]?.id ?? null;
      schoolASectionId = secA[0]?.id ?? null;

      if (secOther[0]) {
        schoolBSectionId = secOther[0].id;
        schoolBId = secOther[0].schoolId;
        schoolBClassId = secOther[0].classId;
      } else if (clsOther[0]) {
        schoolBClassId = clsOther[0].id;
        schoolBId = clsOther[0].schoolId;
      }
      if (roomOther[0]) {
        schoolBRoomId = roomOther[0].id;
      }
    }
  });

  afterAll(async () => {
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

  it("rejects unauthenticated requests across Academics, Attendance, Timetable, Rooms, and REST eligible-teachers with 401", async () => {
    const [r1, r2, r3, r4, r5] = await Promise.all([
      app.inject({ method: "GET", url: "/trpc/academics.getClassrooms" }),
      app.inject({
        method: "GET",
        url: `/trpc/attendance.getSectionStudents?input=${encodeURIComponent(
          JSON.stringify({
            json: {
              sectionId: "11111111-1111-4111-8111-111111111111",
              date: "2026-12-23",
            },
          }),
        )}`,
      }),
      app.inject({
        method: "POST",
        url: "/trpc/timetable.saveTimetablePeriod",
        payload: {
          json: {
            sectionId: "11111111-1111-4111-8111-111111111111",
            dayOfWeek: "MONDAY",
            periodNumber: 1,
            startTime: "08:00",
            endTime: "08:45",
            periodType: "REGULAR",
          },
        },
      }),
      app.inject({ method: "GET", url: "/trpc/rooms.list" }),
      app.inject({ method: "GET", url: "/api/academics/eligible-teachers" }),
    ]);

    expect(r1.statusCode).toBe(401);
    expect(r2.statusCode).toBe(401);
    expect(r3.statusCode).toBe(401);
    expect(r4.statusCode).toBe(401);
    expect(r5.statusCode).toBe(401);
  });

  it("enforces admin RBAC (403) on TEACHER & PARENT for classroom, teacherAssignment.upsert, timetable copy, and rooms mutations", async () => {
    const nonAdmins = [schoolATeacher, schoolAParent].filter(Boolean) as TestActor[];
    expect(nonAdmins.length).toBeGreaterThan(0);

    for (const actor of nonAdmins) {
      const headers = await makeAuthHeader(actor);

      const resSaveClass = await app.inject({
        method: "POST",
        url: "/trpc/academics.saveClassroom",
        headers,
        payload: {
          json: {
            gradeLevel: "CLASS_1",
            displayName: "Unauthorized Class",
            sortOrder: 99,
          },
        },
      });
      expect(resSaveClass.statusCode).toBe(403);

      const resUpsertAssign = await app.inject({
        method: "POST",
        url: "/trpc/academics.teacherAssignment.upsert",
        headers,
        payload: {
          json: {
            sectionId: schoolASectionId ?? "11111111-1111-4111-8111-111111111111",
            teacherId: actor.id,
          },
        },
      });
      expect(resUpsertAssign.statusCode).toBe(403);

      const resCopyTt = await app.inject({
        method: "POST",
        url: "/trpc/timetable.copyMondayToAllDays",
        headers,
        payload: {
          json: {
            sectionId: schoolASectionId ?? "11111111-1111-4111-8111-111111111111",
          },
        },
      });
      expect(resCopyTt.statusCode).toBe(403);

      const resRoomUpsert = await app.inject({
        method: "POST",
        url: "/trpc/rooms.upsert",
        headers,
        payload: {
          json: {
            code: "UNAUTH-1",
            name: "Unauthorized Room",
            capacity: 30,
          },
        },
      });
      expect(resRoomUpsert.statusCode).toBe(403);
    }
  });

  it("enforces TEACHER section scope on attendance: blocks unassigned section (403) and allows assigned section (200)", async () => {
    if (!schoolATeacher) return;
    const headers = await makeAuthHeader(schoolATeacher);
    const fakeForeignSectionId = unassignedSectionId ?? "99999999-9999-4999-8999-999999999999";

    const getUnassignedRes = await app.inject({
      method: "GET",
      url: `/trpc/attendance.getSectionStudents?input=${encodeURIComponent(
        JSON.stringify({
          json: {
            sectionId: fakeForeignSectionId,
            date: "2026-12-23",
          },
        }),
      )}`,
      headers,
    });
    expect(getUnassignedRes.statusCode).toBe(403);

    const markUnassignedRes = await app.inject({
      method: "POST",
      url: "/trpc/attendance.markSectionAttendance",
      headers,
      payload: {
        json: {
          sectionId: fakeForeignSectionId,
          date: "2026-12-23",
          records: [
            {
              studentId: "88888888-8888-4888-8888-888888888888",
              status: "PRESENT",
            },
          ],
        },
      },
    });
    expect(markUnassignedRes.statusCode).toBe(403);

    if (assignedSectionId) {
      const getAssignedRes = await app.inject({
        method: "GET",
        url: `/trpc/attendance.getSectionStudents?input=${encodeURIComponent(
          JSON.stringify({
            json: {
              sectionId: assignedSectionId,
              date: "2026-12-23",
            },
          }),
        )}`,
        headers,
      });
      expect(getAssignedRes.statusCode).toBe(200);
    }
  });

  it("blocks cross-tenant access even with spoofed x-tenant-id header on Academics, Attendance & Rooms", async () => {
    if (!schoolAAdmin) return;
    const headers = {
      ...(await makeAuthHeader(schoolAAdmin)),
      "x-tenant-id": schoolBId,
    };

    const listRes = await app.inject({
      method: "GET",
      url: "/trpc/academics.getClassrooms",
      headers,
    });
    expect(listRes.statusCode).toBe(200);
    const body = listRes.json();
    const returnedClasses = body?.result?.data?.json ?? [];
    for (const c of returnedClasses) {
      expect(c.schoolId).toBe(schoolAAdmin.schoolId);
      expect(c.schoolId).not.toBe(schoolBId);
    }

    const crossClassRes = await app.inject({
      method: "GET",
      url: `/trpc/academics.classSetup.getWithDetails?input=${encodeURIComponent(
        JSON.stringify({ json: { classId: schoolBClassId } }),
      )}`,
      headers,
    });
    if (crossClassRes.statusCode === 200) {
      expect(crossClassRes.json()?.result?.data?.json).toBeNull();
    } else {
      expect([403, 404]).toContain(crossClassRes.statusCode);
    }

    const crossSectionSave = await app.inject({
      method: "POST",
      url: "/trpc/academics.saveSection",
      headers,
      payload: {
        json: {
          id: schoolBSectionId,
          classId: schoolBClassId,
          name: "Pwned",
        },
      },
    });
    expect([400, 403, 404]).toContain(crossSectionSave.statusCode);

    const crossAttRes = await app.inject({
      method: "GET",
      url: `/trpc/attendance.getSectionStudents?input=${encodeURIComponent(
        JSON.stringify({ json: { sectionId: schoolBSectionId, date: "2026-12-23" } }),
      )}`,
      headers,
    });
    expect([403, 404]).toContain(crossAttRes.statusCode);

    const crossRoomDel = await app.inject({
      method: "POST",
      url: "/trpc/rooms.delete",
      headers,
      payload: { json: { roomId: schoolBRoomId } },
    });
    if (crossRoomDel.statusCode === 200) {
      expect(crossRoomDel.json()?.result?.data?.json?.success).toBe(false);
    } else {
      expect([400, 403, 404]).toContain(crossRoomDel.statusCode);
    }

    if (schoolAClassId) {
      const ownClassRes = await app.inject({
        method: "GET",
        url: `/trpc/academics.classSetup.getWithDetails?input=${encodeURIComponent(
          JSON.stringify({ json: { classId: schoolAClassId } }),
        )}`,
        headers,
      });
      expect(ownClassRes.statusCode).toBe(200);
      expect(ownClassRes.json()?.result?.data?.json?.id).toBe(schoolAClassId);
    }
  });

  it("enforces auth and role checks on GET /api/academics/eligible-teachers", async () => {
    if (schoolAAdmin) {
      const adminHeaders = await makeAuthHeader(schoolAAdmin);
      const adminRes = await app.inject({
        method: "GET",
        url: "/api/academics/eligible-teachers?class_block=all",
        headers: adminHeaders,
      });
      expect(adminRes.statusCode).toBe(200);
      const payload = adminRes.json();
      expect(payload.success).toBe(true);
      expect(Array.isArray(payload.teachers)).toBe(true);
    }

    if (schoolATeacher) {
      const teacherHeaders = await makeAuthHeader(schoolATeacher);
      const teacherRes = await app.inject({
        method: "GET",
        url: "/api/academics/eligible-teachers?class_block=all",
        headers: teacherHeaders,
      });
      expect(teacherRes.statusCode).toBe(200);
    }

    if (schoolAParent) {
      const parentHeaders = await makeAuthHeader(schoolAParent);
      const parentRes = await app.inject({
        method: "GET",
        url: "/api/academics/eligible-teachers",
        headers: parentHeaders,
      });
      expect(parentRes.statusCode).toBe(403);
    }
  });
});
