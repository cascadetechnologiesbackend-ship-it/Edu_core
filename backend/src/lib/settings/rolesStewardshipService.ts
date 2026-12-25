import { db, withAuthContext, withTenant } from "@schoolmitra/database";
import { computeMobileSearchHash } from "../auth/mobilePasswordResetService";
import {
  users,
  userRoles,
  roles,
  staff,
  persons,
  designations,
  departments,
  sessions,
  schools,
  schoolStewardships,
  domainEvents,
} from "@schoolmitra/database/schema";
import { eq, and, sql, desc, count } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { decryptData, encryptData, computeSearchHash } from "@/lib/encryption";
import {
  ROLE_CONFIGS,
  ROLE_ASSIGNMENT_AUTHORITY,
  type UserRole,
} from "@/lib/roleConfig";
import {
  generateRoleTempPassword,
  generateStewardSecretPassword,
} from "@/lib/tempPassword";
import { generateEmployeeCode, normalizeEmployeeCode } from "@/lib/sequenceGenerator";
import { sendStaffWelcomeNotification } from "@/lib/notifications";
import { dispatchRoleOnboardingCredentials } from "@/lib/notifications/roleOnboardingDispatch";
import { getRolePwaInstallUrl } from "@schoolmitra/validators";
import bcrypt from "bcryptjs";
import { getClientRequestContext } from "@/lib/requestContext";
import { insertTenantAuditLogSafely } from "@/lib/auditLogger";

async function logRbacAudit(
  ctx: { userId: string; schoolId: string | null; role: string; email?: string },
  action: "READ" | "WRITE" | "DELETE",
  tableName: string,
  recordId: string,
  metadata?: Record<string, unknown>,
) {
  const reqCtx = getClientRequestContext();
  await insertTenantAuditLogSafely({
    schoolId: ctx.schoolId,
    userId: ctx.userId,
    userEmail:
      ctx.email ||
      (ctx.role === "SUPER_ADMIN"
        ? "super-admin@schoolmitra.internal"
        : "school-admin@schoolmitra.internal"),
    userRole: ctx.role,
    action,
    tableName,
    recordId,
    purposeId: "rbac_governance",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: metadata || {},
  });
}

// ─── 1. Fetch Roles & Users List ──────────────────────────────────────────────
export async function getRolesAndUserAccess() {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const data = await withTenant(school.id, async (tx) => {
      const schoolRoles = await tx
        .select({
          id: roles.id,
          name: roles.name,
          displayName: roles.displayName,
          description: roles.description,
          isSystemRole: roles.isSystemRole,
          createdAt: roles.createdAt,
        })
        .from(roles)
        .where(eq(roles.schoolId, school.id))
        .orderBy(roles.displayName);

      const roleCounts = await tx
        .select({
          roleId: userRoles.roleId,
          count: count(userRoles.id),
        })
        .from(userRoles)
        .where(eq(userRoles.schoolId, school.id))
        .groupBy(userRoles.roleId);

      const countMap = new Map<string, number>();
      for (const rc of roleCounts) {
        countMap.set(rc.roleId, Number(rc.count));
      }

      const rolesWithCounts = schoolRoles
        .filter((r) => ctx.role === "SUPER_ADMIN" || r.name !== "SUPER_ADMIN")
        .map((r) => ({
          ...r,
          userCount: countMap.get(r.id) || 0,
        }));

      const schoolUsers = await tx
        .select({
          id: users.id,
          email: users.email,
          isActive: users.isActive,
          mustChangePassword: users.mustChangePassword,
          totpEnabled: users.totpEnabled,
          lastLoginAt: users.lastLoginAt,
          createdAt: users.createdAt,
          staffId: staff.id,
          staffFirstNameEncrypted: staff.firstNameEncrypted,
          staffLastNameEncrypted: staff.lastNameEncrypted,
          staffEmployeeCode: staff.employeeCode,
          designationName: designations.name,
          designationMappedRole: designations.mappedRole,
          departmentName: departments.name,
        })
        .from(users)
        .leftJoin(staff, and(eq(staff.userId, users.id), eq(staff.schoolId, school.id)))
        .leftJoin(designations, eq(staff.designationId, designations.id))
        .leftJoin(departments, eq(staff.departmentId, departments.id))
        .where(eq(users.schoolId, school.id))
        .orderBy(desc(users.createdAt));

      const userRoleAssignments = await tx
        .select({
          id: userRoles.id,
          userId: userRoles.userId,
          roleId: userRoles.roleId,
          roleName: roles.name,
          roleDisplayName: roles.displayName,
        })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(eq(userRoles.schoolId, school.id));

      const activeStewardships = await tx
        .select({
          id: schoolStewardships.id,
          userId: schoolStewardships.userId,
          seatRole: schoolStewardships.seatRole,
          isActing: schoolStewardships.isActing,
          expiresAt: schoolStewardships.expiresAt,
          reason: schoolStewardships.reason,
          createdAt: schoolStewardships.createdAt,
        })
        .from(schoolStewardships)
        .where(
          and(
            eq(schoolStewardships.schoolId, school.id),
            eq(schoolStewardships.isActive, true),
          ),
        )
        .orderBy(desc(schoolStewardships.createdAt));

      const allStaff = await tx
        .select({
          staffId: staff.id,
          userId: staff.userId,
          employeeCode: staff.employeeCode,
          firstNameEncrypted: staff.firstNameEncrypted,
          lastNameEncrypted: staff.lastNameEncrypted,
          isActive: staff.isActive,
          designationName: designations.name,
          mappedRole: designations.mappedRole,
          isTeaching: designations.isTeaching,
          departmentName: departments.name,
        })
        .from(staff)
        .leftJoin(designations, eq(staff.designationId, designations.id))
        .leftJoin(departments, eq(staff.departmentId, departments.id))
        .where(and(eq(staff.schoolId, school.id), eq(staff.isActive, true)));

      return {
        rolesWithCounts,
        schoolUsers,
        userRoleAssignments,
        activeStewardships,
        allStaff,
      };
    });

    const userRolesMap = new Map<
      string,
      Array<{ id: string; roleId: string; name: string; displayName: string }>
    >();
    for (const ura of data.userRoleAssignments) {
      const list = userRolesMap.get(ura.userId) || [];
      list.push({
        id: ura.id,
        roleId: ura.roleId,
        name: ura.roleName,
        displayName: ura.roleDisplayName,
      });
      userRolesMap.set(ura.userId, list);
    }

    const usersWithRoles = data.schoolUsers.map((u) => {
      const staffFirstName = u.staffFirstNameEncrypted
        ? decryptData(u.staffFirstNameEncrypted)
        : null;
      const staffLastName = u.staffLastNameEncrypted
        ? decryptData(u.staffLastNameEncrypted)
        : null;

      return {
        id: u.id,
        email: u.email,
        isActive: u.isActive,
        mustChangePassword: u.mustChangePassword,
        totpEnabled: u.totpEnabled,
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
        staffId: u.staffId,
        staffFirstName,
        staffLastName,
        staffEmployeeId: u.staffEmployeeCode,
        designationName: u.designationName,
        designationMappedRole: u.designationMappedRole,
        departmentName: u.departmentName,
        assignedRoles: userRolesMap.get(u.id) || [],
      };
    });

    const staffCandidates = data.allStaff
      .filter((s) => Boolean(s.userId))
      .map((s) => {
        const first = decryptData(s.firstNameEncrypted) || "";
        const last = decryptData(s.lastNameEncrypted) || "";
        const u = usersWithRoles.find((usr) => usr.id === s.userId);
        return {
          staffId: s.staffId,
          userId: s.userId!,
          fullName: `${first} ${last}`.trim() || u?.email || "Staff",
          email: u?.email || "",
          employeeCode: s.employeeCode,
          designationName: s.designationName || "Staff",
          departmentName: s.departmentName || "",
          currentRole: s.isTeaching ? "TEACHER" : s.mappedRole || "TEACHER",
          isTeaching: Boolean(s.isTeaching),
        };
      });

    const userMap = new Map(usersWithRoles.map((u) => [u.id, u]));
    const stewardSeats = data.activeStewardships.map((st) => {
      const u = userMap.get(st.userId);
      const fullName =
        [u?.staffFirstName, u?.staffLastName].filter(Boolean).join(" ") ||
        u?.email ||
        "Appointed Steward";
      return {
        stewardshipId: st.id,
        userId: st.userId,
        seatRole: st.seatRole as "PRINCIPAL" | "HR_MANAGER",
        isActing: st.isActing,
        expiresAt: st.expiresAt,
        fullName,
        email: u?.email || "",
        employeeCode: u?.staffEmployeeId || null,
        totpEnabled: Boolean(u?.totpEnabled),
        mustChangePassword: Boolean(u?.mustChangePassword),
        lastLoginAt: u?.lastLoginAt || null,
        createdAt: st.createdAt,
      };
    });

    for (const targetSeat of ["PRINCIPAL", "HR_MANAGER"] as const) {
      if (!stewardSeats.some((s) => s.seatRole === targetSeat)) {
        const matchingUsers = usersWithRoles.filter(
          (u) =>
            u.isActive &&
            u.assignedRoles.some((r) => r.name === targetSeat),
        );
        for (const u of matchingUsers) {
          stewardSeats.push({
            stewardshipId: `legacy-${u.id}-${targetSeat}`,
            userId: u.id,
            seatRole: targetSeat,
            isActing: false,
            expiresAt: null,
            fullName:
              [u.staffFirstName, u.staffLastName].filter(Boolean).join(" ") ||
              u.email,
            email: u.email,
            employeeCode: u.staffEmployeeId || null,
            totpEnabled: u.totpEnabled,
            mustChangePassword: u.mustChangePassword,
            lastLoginAt: u.lastLoginAt,
            createdAt: u.createdAt,
          });
        }
      }
    }

    return {
      success: true,
      schoolName: school.name,
      roles: data.rolesWithCounts,
      users: usersWithRoles,
      stewardSeats,
      staffCandidates,
      currentUserRole: ctx.role,
      isSuperAdmin: ctx.role === "SUPER_ADMIN",
    };
  } catch (err: any) {
    return {
      success: false,
      message: err.message || "Failed to load roles and user access.",
    };
  }
}

// ─── 2. Create Role (SUPER_ADMIN Only) ─────────────────────────────────────────
export async function createRole(input: {
  name: UserRole;
  displayName: string;
  description?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);

    if (!input.name || !input.displayName?.trim()) {
      return { success: false, message: "Role name and display name are required." };
    }

    const newRole = await withTenant(school.id, async (tx) => {
      const existing = await tx.query.roles.findFirst({
        where: and(eq(roles.schoolId, school.id), eq(roles.name, input.name)),
      });
      if (existing) {
        throw new Error(`Role "${input.name}" already exists for this school.`);
      }
      const [inserted] = await tx
        .insert(roles)
        .values({
          schoolId: school.id,
          name: input.name,
          displayName: input.displayName.trim(),
          description: input.description?.trim() || null,
          isSystemRole: false,
        })
        .returning();
      return inserted;
    });

    if (!newRole) {
      return { success: false, message: "Failed to create role." };
    }

    await logRbacAudit(ctx, "WRITE", "roles", newRole.id, {
      action: "CREATE_ROLE",
      name: input.name,
      displayName: input.displayName,
    });

    return { success: true, message: "Role created successfully." };
  } catch (err: any) {
    return { success: false, message: err.message || "Failed to create role." };
  }
}

// ─── 3. Update Role (SUPER_ADMIN Only) ─────────────────────────────────────────
export async function updateRole(input: {
  roleId: string;
  displayName: string;
  description?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN"] as const);
    const school = await requireSchool(ctx);

    await withTenant(school.id, async (tx) => {
      const existingRole = await tx.query.roles.findFirst({
        where: and(eq(roles.id, input.roleId), eq(roles.schoolId, school.id)),
      });
      if (!existingRole) {
        throw new Error("Role not found in this school.");
      }
      if (existingRole.isSystemRole) {
        throw new Error("System roles cannot be renamed or modified.");
      }
      await tx
        .update(roles)
        .set({
          displayName: input.displayName.trim(),
          description: input.description?.trim() || null,
          updatedAt: new Date(),
        })
        .where(and(eq(roles.id, existingRole.id), eq(roles.schoolId, school.id)));
    });

    await logRbacAudit(ctx, "WRITE", "roles", input.roleId, {
      action: "UPDATE_ROLE",
      displayName: input.displayName,
    });

    return { success: true, message: "Role updated successfully." };
  } catch (err: any) {
    return { success: false, message: err.message || "Failed to update role." };
  }
}

// ─── 4. Assign User Role (SUPER_ADMIN + SCHOOL_ADMIN, Privilege-Gated) ────────
export async function assignUserRole(input: {
  userId: string;
  roleId: string;
  reason?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const { assignment, targetRole } = await withTenant(school.id, async (tx) => {
      const targetUser = await tx.query.users.findFirst({
        where: and(eq(users.id, input.userId), eq(users.schoolId, school.id)),
      });
      if (!targetUser) {
        throw new Error("User not found in this school.");
      }

      const roleRow = await tx.query.roles.findFirst({
        where: and(eq(roles.id, input.roleId), eq(roles.schoolId, school.id)),
      });
      if (!roleRow) {
        throw new Error("Role not found in this school.");
      }

      const allowedTargets = ROLE_ASSIGNMENT_AUTHORITY[ctx.role as UserRole] ?? [];
      if (!allowedTargets.includes(roleRow.name as UserRole)) {
        throw new Error(
          `Privilege Guard: Role "${ctx.role}" cannot assign "${roleRow.name}".`,
        );
      }

      const alreadyAssigned = await tx.query.userRoles.findFirst({
        where: and(
          eq(userRoles.userId, targetUser.id),
          eq(userRoles.roleId, roleRow.id),
          eq(userRoles.schoolId, school.id),
        ),
      });
      if (alreadyAssigned) {
        throw new Error("User already possesses this role.");
      }

      const [inserted] = await tx
        .insert(userRoles)
        .values({
          userId: targetUser.id,
          roleId: roleRow.id,
          schoolId: school.id,
          assignedById: ctx.userId,
        })
        .returning();

      if (!inserted) {
        throw new Error("Failed to assign role.");
      }

      return { assignment: inserted, targetRole: roleRow };
    });

    await logRbacAudit(ctx, "WRITE", "user_roles", assignment.id, {
      action: "ASSIGN_ROLE",
      userId: input.userId,
      roleName: targetRole.name,
      reason: input.reason || "Administrative assignment",
    });

    return {
      success: true,
      message: `Role "${targetRole.displayName}" assigned to user.`,
    };
  } catch (err: any) {
    return { success: false, message: err.message || "Failed to assign role." };
  }
}

// ─── 5. Remove User Role (SUPER_ADMIN + SCHOOL_ADMIN, Last-Admin Protected) ───
export async function removeUserRole(input: {
  userId: string;
  roleId: string;
  reason?: string | undefined;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const { deleted, targetRole } = await withTenant(school.id, async (tx) => {
      const roleRow = await tx.query.roles.findFirst({
        where: and(eq(roles.id, input.roleId), eq(roles.schoolId, school.id)),
      });
      if (!roleRow) {
        throw new Error("Role not found in this school.");
      }

      if (roleRow.name === "SUPER_ADMIN" && ctx.role !== "SUPER_ADMIN") {
        throw new Error("Privilege Guard: Only SUPER_ADMIN can revoke SUPER_ADMIN.");
      }

      if (roleRow.name === "SUPER_ADMIN" || roleRow.name === "SCHOOL_ADMIN") {
        const adminCountRows = await tx
          .select({ count: count(userRoles.id) })
          .from(userRoles)
          .innerJoin(roles, eq(userRoles.roleId, roles.id))
          .innerJoin(users, eq(userRoles.userId, users.id))
          .where(
            and(
              eq(roles.schoolId, school.id),
              eq(roles.name, roleRow.name),
              eq(users.isActive, true),
            ),
          );

        if (Number(adminCountRows[0]?.count || 0) <= 1) {
          throw new Error(
            `Guard Violation: Cannot remove the last active ${roleRow.name} of this school.`,
          );
        }
      }

      const [removed] = await tx
        .delete(userRoles)
        .where(
          and(
            eq(userRoles.userId, input.userId),
            eq(userRoles.roleId, input.roleId),
            eq(userRoles.schoolId, school.id),
          ),
        )
        .returning();

      if (!removed) {
        throw new Error("Role assignment not found for this user.");
      }

      await tx
        .update(users)
        .set({
          sessionVersion: sql`${users.sessionVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, input.userId), eq(users.schoolId, school.id)));

      await tx.delete(sessions).where(eq(sessions.userId, input.userId));

      return { deleted: removed, targetRole: roleRow };
    });

    await logRbacAudit(ctx, "DELETE", "user_roles", deleted.id, {
      action: "REMOVE_ROLE",
      userId: input.userId,
      roleName: targetRole.name,
      reason: input.reason || "Administrative removal",
    });

    return {
      success: true,
      message: `Role "${targetRole.displayName}" revoked from user.`,
    };
  } catch (err: any) {
    return { success: false, message: err.message || "Failed to remove role." };
  }
}

// ─── 6. Toggle User Access (SUPER_ADMIN + SCHOOL_ADMIN) ────────────────────────
export async function toggleUserAccess(input: {
  userId: string;
  isActive: boolean;
  reason: string;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const trimmedReason = input.reason?.trim();
    if (!trimmedReason) {
      return {
        success: false,
        message: "A mandatory audit reason is required to modify user access.",
      };
    }

    if (!input.isActive && input.userId === ctx.userId) {
      return {
        success: false,
        message: "Guard Violation: You cannot deactivate your own active session.",
      };
    }

    const targetUser = await withTenant(school.id, async (tx) => {
      const u = await tx.query.users.findFirst({
        where: and(eq(users.id, input.userId), eq(users.schoolId, school.id)),
      });
      if (!u) {
        throw new Error("User not found in this school.");
      }

      if (!input.isActive) {
        const targetRoles = await tx
          .select({ roleName: roles.name })
          .from(userRoles)
          .innerJoin(roles, eq(userRoles.roleId, roles.id))
          .where(
            and(
              eq(userRoles.userId, u.id),
              eq(roles.schoolId, school.id),
            ),
          );

        for (const protectedRole of ["SUPER_ADMIN", "SCHOOL_ADMIN"] as const) {
          if (targetRoles.some((r) => r.roleName === protectedRole)) {
            if (protectedRole === "SUPER_ADMIN" && ctx.role !== "SUPER_ADMIN") {
              throw new Error("Privilege Guard: Only SUPER_ADMIN can deactivate a SUPER_ADMIN.");
            }
            const activeCountRows = await tx
              .select({ count: count(userRoles.id) })
              .from(userRoles)
              .innerJoin(roles, eq(userRoles.roleId, roles.id))
              .innerJoin(users, eq(userRoles.userId, users.id))
              .where(
                and(
                  eq(roles.schoolId, school.id),
                  eq(roles.name, protectedRole),
                  eq(users.isActive, true),
                ),
              );
            if (Number(activeCountRows[0]?.count || 0) <= 1) {
              throw new Error(
                `Guard Violation: Cannot deactivate the last active ${protectedRole} of this school.`,
              );
            }
          }
        }
      }

      await tx
        .update(users)
        .set({
          isActive: input.isActive,
          ...(!input.isActive ? { sessionVersion: sql`${users.sessionVersion} + 1` } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, u.id), eq(users.schoolId, school.id)));

      if (!input.isActive) {
        await tx.delete(sessions).where(eq(sessions.userId, u.id));
      }

      return u;
    });

    await logRbacAudit(ctx, "WRITE", "users", targetUser.id, {
      action: input.isActive ? "ACTIVATE_USER_ACCESS" : "DEACTIVATE_USER_ACCESS",
      targetEmail: targetUser.email,
      reason: trimmedReason,
    });

    return {
      success: true,
      message: `User account ${input.isActive ? "activated" : "deactivated"} successfully.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err.message || "Failed to toggle user access.",
    };
  }
}

// ─── 7. Reset Staff Credential Action (WhatsApp + SMS + Always Copy Card) ─────
export async function resetStaffCredentialAction(input: {
  userId: string;
  reason: string;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const trimmedReason = input.reason?.trim();
    if (!trimmedReason) {
      return {
        success: false,
        message: "A mandatory audit reason is required to reset credentials.",
      };
    }

    const { targetUser, primaryRole, roleDisplayName, phone, fullName } =
      await withTenant(school.id, async (tx) => {
        const u = await tx.query.users.findFirst({
          where: and(eq(users.id, input.userId), eq(users.schoolId, school.id)),
        });
        if (!u) {
          throw new Error("User not found in this school.");
        }

        const staffRecord = await tx.query.staff.findFirst({
          where: and(eq(staff.userId, u.id), eq(staff.schoolId, school.id)),
          with: { designation: true },
        });

        const userRoleRows = await tx
          .select({ name: roles.name, displayName: roles.displayName })
          .from(userRoles)
          .innerJoin(roles, eq(userRoles.roleId, roles.id))
          .where(and(eq(userRoles.userId, u.id), eq(userRoles.schoolId, school.id)));

        let pRole: UserRole = "SCHOOL_ADMIN";
        let rDisplay = "Staff Member";
        if (staffRecord?.designation?.mappedRole) {
          pRole = staffRecord.designation.mappedRole as UserRole;
          rDisplay = staffRecord.designation.name;
        } else if (userRoleRows.length > 0 && userRoleRows[0]) {
          pRole = userRoleRows[0].name as UserRole;
          rDisplay = userRoleRows[0].displayName;
        }

        let mobile = "";
        if (staffRecord?.mobileEncrypted) {
          mobile = decryptData(staffRecord.mobileEncrypted) || "";
        } else if (u.mobileEncrypted) {
          mobile = decryptData(u.mobileEncrypted) || "";
        }

        const first = staffRecord?.firstNameEncrypted
          ? decryptData(staffRecord.firstNameEncrypted) || ""
          : "";
        const last = staffRecord?.lastNameEncrypted
          ? decryptData(staffRecord.lastNameEncrypted) || ""
          : "";

        return {
          targetUser: u,
          primaryRole: pRole,
          roleDisplayName: rDisplay,
          phone: mobile,
          fullName: `${first} ${last}`.trim() || u.email,
        };
      });

    const isPrivileged = primaryRole === "SCHOOL_ADMIN";
    const tempPassword = isPrivileged
      ? generateStewardSecretPassword()
      : generateRoleTempPassword(primaryRole, phone);
    const passwordHash = await bcrypt.hash(tempPassword, 12);

    await withTenant(school.id, async (tx) => {
      await tx
        .update(users)
        .set({
          passwordHash,
          mustChangePassword: true,
          failedLoginAttempts: 0,
          lockedUntil: null,
          sessionVersion: sql`${users.sessionVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, targetUser.id), eq(users.schoolId, school.id)));

      await tx.delete(sessions).where(eq(sessions.userId, targetUser.id));
    });

    const defaultDashboard = ROLE_CONFIGS[primaryRole]?.defaultDashboard || "/dashboard";
    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.APP_URL ||
      process.env.NEXT_PUBLIC_PWA_URL ||
      (process.env.NODE_ENV === "production" ? "" : "http://localhost:3002");
    if (!baseUrl) {
      throw new Error("FATAL: NEXT_PUBLIC_APP_URL (or APP_URL) must be configured in production.");
    }
    const cleanPhone = phone.replace(/\D/g, "").slice(-10);
    const installUrl = getRolePwaInstallUrl(primaryRole, baseUrl);

    const dispatchRes = await dispatchRoleOnboardingCredentials({
      schoolName: school.name,
      recipientName: fullName,
      role: primaryRole,
      roleTitle: roleDisplayName,
      loginId: targetUser.email,
      tempPassword,
      ...(cleanPhone.length === 10 ? { mobile: cleanPhone } : {}),
      baseUrl,
    });

    const delivery = {
      whatsapp: {
        delivered: dispatchRes.whatsapp === "sent",
        ...(dispatchRes.whatsapp === "skipped" ? { unconfigured: true } : {}),
        ...(dispatchRes.whatsappError ? { error: dispatchRes.whatsappError } : {}),
      },
      sms: {
        delivered: dispatchRes.sms === "sent",
        ...(dispatchRes.sms === "skipped" ? { unconfigured: true } : {}),
        ...(dispatchRes.smsError ? { error: dispatchRes.smsError } : {}),
      },
      channelStatus: dispatchRes,
      installUrl,
    };

    await logRbacAudit(ctx, "WRITE", "users", targetUser.id, {
      action: "RESET_STAFF_CREDENTIALS",
      targetEmail: targetUser.email,
      reason: trimmedReason,
      whatsappDelivered: delivery.whatsapp.delivered,
      smsDelivered: delivery.sms.delivered,
      maskedMobile: dispatchRes.maskedMobile,
    });

    return {
      success: true,
      message: "Credentials reset and active sessions revoked.",
      delivery,
      credentials: {
        email: targetUser.email,
        tempPassword,
        roleDisplayName,
        dashboardUrl: defaultDashboard,
        installUrl,
      },
    };
  } catch (err: any) {
    return { success: false, message: err.message || "Failed to reset credentials." };
  }
}

// ─── 8. Appoint Institutional Steward (PRINCIPAL or HR_MANAGER) ──────────────
export interface AppointStewardInput {
  seatRole: "PRINCIPAL" | "HR_MANAGER";
  mode: "PROMOTE" | "CREATE";
  staffId?: string | undefined;
  keepTeacherRole?: boolean | undefined;
  firstName?: string | undefined;
  lastName?: string | undefined;
  email?: string | undefined;
  mobile?: string | undefined;
  employeeCode?: string | undefined;
  joiningDate?: string | undefined;
  handoverMode?: "TRANSFER" | "ACTING" | undefined;
  actingExpiresAt?: string | undefined;
  reason: string;
}

export async function appointStewardAction(input: AppointStewardInput) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    const trimmedReason = input.reason?.trim() || "Institutional leadership appointment";
    const seatRole = input.seatRole;
    if (seatRole !== "PRINCIPAL" && seatRole !== "HR_MANAGER") {
      return { success: false as const, message: "Invalid stewardship seat role." };
    }

    let generatedTempPassword: string | null = null;
    let stewardName = "";
    let stewardEmail = "";
    let stewardMobile = "";
    let stewardUserId = "";
    let stewardEmployeeCode = "";
    let handoverFromUserId: string | null = null;

    if (input.mode === "CREATE") {
      const firstName = input.firstName?.trim() || "";
      const lastName = input.lastName?.trim() || "";
      const emailNorm = input.email?.trim().toLowerCase() || "";
      const cleanMobile = (input.mobile || "").replace(/\D/g, "").slice(-10);

      if (!firstName || !emailNorm || cleanMobile.length < 10) {
        return {
          success: false as const,
          message: "Full name, valid work email, and 10-digit mobile number are required.",
        };
      }

      const globalConflict = await withAuthContext(async (authTx) => {
        return await authTx.query.users.findFirst({
          where: sql`lower(${users.email}) = ${emailNorm}`,
          columns: { id: true, schoolId: true },
        });
      });
      if (globalConflict) {
        return {
          success: false as const,
          message: `An account with email "${emailNorm}" already exists.`,
        };
      }

      generatedTempPassword = generateRoleTempPassword(seatRole, cleanMobile);
      const passwordHash = await bcrypt.hash(generatedTempPassword, 12);
      stewardName = `${firstName} ${lastName}`.trim();
      stewardEmail = emailNorm;
      stewardMobile = cleanMobile;

      await withTenant(school.id, async (tx) => {
        const targetDeptName =
          seatRole === "PRINCIPAL" ? "School-Wide Administration" : "Human Resources";
        const targetDesigName =
          seatRole === "PRINCIPAL" ? "Principal" : "HR Manager / Executive";

        let dept = await tx.query.departments.findFirst({
          where: and(eq(departments.schoolId, school.id), eq(departments.name, targetDeptName)),
        });
        if (!dept) {
          const [createdDept] = await tx
            .insert(departments)
            .values({
              schoolId: school.id,
              name: targetDeptName,
              isActive: true,
            })
            .returning();
          dept = createdDept;
        }
        if (!dept) throw new Error("Failed to provision department.");

        let desig = await tx.query.designations.findFirst({
          where: and(eq(designations.schoolId, school.id), eq(designations.name, targetDesigName)),
        });
        if (!desig) {
          const [createdDesig] = await tx
            .insert(designations)
            .values({
              schoolId: school.id,
              departmentId: dept.id,
              name: targetDesigName,
              mappedRole: seatRole,
              isTeaching: false,
              isActive: true,
            })
            .returning();
          desig = createdDesig;
        } else if (desig.mappedRole !== seatRole) {
          await tx
            .update(designations)
            .set({ mappedRole: seatRole, updatedAt: new Date() })
            .where(and(eq(designations.id, desig.id), eq(designations.schoolId, school.id)));
        }
        if (!desig) throw new Error("Failed to provision designation.");

        const [createdUser] = await tx
          .insert(users)
          .values({
            schoolId: school.id,
            email: emailNorm,
            mobileEncrypted: encryptData(cleanMobile),
            mobileSearchHash: computeMobileSearchHash(cleanMobile),
            passwordHash,
            mustChangePassword: true,
            isActive: true,
            isEmailVerified: true,
          })
          .returning();
        if (!createdUser) throw new Error("Failed to create steward user.");
        stewardUserId = createdUser.id;

        await tx.insert(persons).values({
          schoolId: school.id,
          userId: createdUser.id,
          primaryType: "STAFF",
          firstNameEncrypted: encryptData(firstName),
          lastNameEncrypted: encryptData(lastName || "-"),
          firstNameSearchHash: computeSearchHash(firstName),
          lastNameSearchHash: computeSearchHash(lastName || "-"),
          gender: "OTHER",
          dateOfBirth: new Date("1985-01-01"),
          primaryEmailEncrypted: encryptData(emailNorm),
          primaryMobileEncrypted: encryptData(cleanMobile),
          isActive: true,
        });

        const joinDate = input.joiningDate ? new Date(input.joiningDate) : new Date();
        const manualCode = input.employeeCode?.trim()
          ? normalizeEmployeeCode(input.employeeCode)
          : "";
        const empCode =
          manualCode ||
          (await generateEmployeeCode(
            school.id,
            seatRole,
            { year: joinDate.getFullYear() },
            tx,
          ));
        stewardEmployeeCode = empCode;

        await tx.insert(staff).values({
          schoolId: school.id,
          userId: createdUser.id,
          employeeCode: empCode,
          firstNameEncrypted: encryptData(firstName),
          lastNameEncrypted: encryptData(lastName || "-"),
          dateOfBirthEncrypted: encryptData("1985-01-01"),
          genderEncrypted: encryptData("OTHER"),
          emailEncrypted: encryptData(emailNorm),
          mobileEncrypted: encryptData(cleanMobile),
          departmentId: dept.id,
          designationId: desig.id,
          joiningDate: joinDate,
          contractType: "PERMANENT",
          isActive: true,
        });

        if (seatRole === "PRINCIPAL" && input.handoverMode !== "ACTING") {
          handoverFromUserId = await performPrincipalHandoverInTx(
            tx,
            school.id,
            createdUser.id,
            stewardName,
            ctx.userId,
            trimmedReason,
          );
        }

        await ensureAndAssignRoleInTx(tx, school.id, createdUser.id, seatRole, ctx.userId);

        await tx.insert(schoolStewardships).values({
          schoolId: school.id,
          userId: createdUser.id,
          seatRole,
          isActing: seatRole === "PRINCIPAL" && input.handoverMode === "ACTING",
          isActive: true,
          appointedById: ctx.userId,
          handoverFromUserId,
          reason: trimmedReason,
          expiresAt: input.actingExpiresAt ? new Date(input.actingExpiresAt) : null,
        });
      });
    } else {
      if (!input.staffId) {
        return { success: false as const, message: "Select a staff member to promote." };
      }

      await withTenant(school.id, async (tx) => {
        const staffRec = await tx.query.staff.findFirst({
          where: and(eq(staff.id, input.staffId!), eq(staff.schoolId, school.id)),
          with: { designation: true },
        });
        if (!staffRec || !staffRec.userId || !staffRec.isActive) {
          throw new Error("Selected staff member is not active or has no user account.");
        }

        const userRec = await tx.query.users.findFirst({
          where: and(eq(users.id, staffRec.userId), eq(users.schoolId, school.id)),
        });
        if (!userRec) throw new Error("Linked user account not found.");

        const first = decryptData(staffRec.firstNameEncrypted) || "";
        const last = decryptData(staffRec.lastNameEncrypted) || "";
        stewardName = `${first} ${last}`.trim() || userRec.email;
        stewardEmail = userRec.email;
        stewardMobile =
          (staffRec.mobileEncrypted ? decryptData(staffRec.mobileEncrypted) : null) ||
          (userRec.mobileEncrypted ? decryptData(userRec.mobileEncrypted) : null) ||
          "";
        stewardUserId = userRec.id;
        stewardEmployeeCode = staffRec.employeeCode;

        if (seatRole === "PRINCIPAL" && input.handoverMode !== "ACTING") {
          handoverFromUserId = await performPrincipalHandoverInTx(
            tx,
            school.id,
            userRec.id,
            stewardName,
            ctx.userId,
            trimmedReason,
          );
        }

        if (!(input.keepTeacherRole && staffRec.designation?.isTeaching)) {
          const targetDesigName =
            seatRole === "PRINCIPAL" ? "Principal" : "HR Manager / Executive";
          const targetDesig = await tx.query.designations.findFirst({
            where: and(
              eq(designations.schoolId, school.id),
              eq(designations.name, targetDesigName),
            ),
          });
          if (targetDesig) {
            await tx
              .update(staff)
              .set({ designationId: targetDesig.id, updatedAt: new Date() })
              .where(and(eq(staff.id, staffRec.id), eq(staff.schoolId, school.id)));
          }
        }

        await ensureAndAssignRoleInTx(tx, school.id, userRec.id, seatRole, ctx.userId);

        await tx
          .update(users)
          .set({
            sessionVersion: sql`${users.sessionVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(and(eq(users.id, userRec.id), eq(users.schoolId, school.id)));

        await tx.insert(schoolStewardships).values({
          schoolId: school.id,
          userId: userRec.id,
          seatRole,
          isActing: seatRole === "PRINCIPAL" && input.handoverMode === "ACTING",
          isActive: true,
          appointedById: ctx.userId,
          handoverFromUserId,
          reason: trimmedReason,
          expiresAt: input.actingExpiresAt ? new Date(input.actingExpiresAt) : null,
        });
      });
    }

    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.NEXT_PUBLIC_PWA_URL ||
      process.env.NEXTAUTH_URL ||
      "https://app.schoolmitra.in";
    const roleDisplayName = ROLE_CONFIGS[seatRole]?.displayName || seatRole;
    let delivery: Awaited<ReturnType<typeof sendStaffWelcomeNotification>> = {
      whatsapp: { delivered: false, unconfigured: true },
      sms: { delivered: false, unconfigured: true },
    };

    const installUrl = getRolePwaInstallUrl(seatRole, baseUrl);
    let dispatchRes: Awaited<ReturnType<typeof dispatchRoleOnboardingCredentials>> = {
      sms: "skipped",
      whatsapp: "skipped",
      installUrl,
      maskedMobile: null,
    };

    if (generatedTempPassword) {
      dispatchRes = await dispatchRoleOnboardingCredentials({
        schoolName: school.name,
        recipientName: stewardName,
        role: seatRole,
        roleTitle: roleDisplayName,
        loginId: stewardEmail,
        tempPassword: generatedTempPassword,
        ...(stewardMobile ? { mobile: stewardMobile } : {}),
        baseUrl,
      });
      delivery = {
        whatsapp: {
          delivered: dispatchRes.whatsapp === "sent",
          ...(dispatchRes.whatsapp === "skipped" ? { unconfigured: true } : {}),
          ...(dispatchRes.whatsappError ? { error: dispatchRes.whatsappError } : {}),
        },
        sms: {
          delivered: dispatchRes.sms === "sent",
          ...(dispatchRes.sms === "skipped" ? { unconfigured: true } : {}),
          ...(dispatchRes.smsError ? { error: dispatchRes.smsError } : {}),
        },
      };
    }

    await logRbacAudit(ctx, "WRITE", "school_stewardships", stewardUserId, {
      action: handoverFromUserId ? "PRINCIPAL_HANDOVER" : "APPOINT_STEWARD",
      seatRole,
      stewardEmail,
      employeeCode: stewardEmployeeCode || undefined,
      generationMode: input.employeeCode?.trim() ? "MANUAL" : "AUTO",
      handoverFromUserId,
      reason: trimmedReason,
      smsStatus: dispatchRes.sms,
      whatsappStatus: dispatchRes.whatsapp,
      maskedMobile: dispatchRes.maskedMobile,
    });

    try {
      await withTenant(school.id, async (tx) => {
        await tx.insert(domainEvents).values({
          schoolId: school.id,
          aggregateId: stewardUserId,
          eventType: handoverFromUserId ? "PrincipalHandoverCompleted" : "StewardAppointed",
          payload: {
            seatRole,
            stewardUserId,
            handoverFromUserId,
            appointedByUserId: ctx.userId,
          },
          status: "PENDING",
        });
      });
    } catch {}

    return {
      success: true as const,
      message: `${stewardName} appointed as ${roleDisplayName}.`,
      receipt: {
        stewardName,
        stewardEmail,
        employeeCode: stewardEmployeeCode || undefined,
        seatRole,
        roleDisplayName,
        landingPath: ROLE_CONFIGS[seatRole]?.defaultDashboard || "/dashboard",
        installUrl,
        handoverCompleted: Boolean(handoverFromUserId),
        tempPassword: generatedTempPassword,
        delivery,
        channelStatus: dispatchRes,
      },
    };
  } catch (err: any) {
    return {
      success: false as const,
      message: err?.message || "Failed to appoint steward.",
    };
  }
}

async function performPrincipalHandoverInTx(
  tx: any,
  schoolId: string,
  incomingUserId: string,
  incomingName: string,
  actorUserId: string,
  reason: string,
): Promise<string | null> {
  const existingPrincipalRole = await tx.query.roles.findFirst({
    where: and(eq(roles.schoolId, schoolId), eq(roles.name, "PRINCIPAL")),
  });

  const existingSteward = await tx.query.schoolStewardships.findFirst({
    where: and(
      eq(schoolStewardships.schoolId, schoolId),
      eq(schoolStewardships.seatRole, "PRINCIPAL"),
      eq(schoolStewardships.isActive, true),
      eq(schoolStewardships.isActing, false),
    ),
  });

  let previousUserId: string | null = existingSteward?.userId || null;

  if (existingSteward && existingSteward.userId !== incomingUserId) {
    await tx
      .update(schoolStewardships)
      .set({
        isActive: false,
        revokedAt: new Date(),
        revokedById: actorUserId,
        revocationReason: `Handover: ${reason}`,
        updatedAt: new Date(),
      })
      .where(eq(schoolStewardships.id, existingSteward.id));
  }

  if (existingPrincipalRole) {
    const legacyPrincipalRows = await tx
      .select({ id: userRoles.id, userId: userRoles.userId })
      .from(userRoles)
      .where(
        and(
          eq(userRoles.schoolId, schoolId),
          eq(userRoles.roleId, existingPrincipalRole.id),
        ),
      );

    for (const row of legacyPrincipalRows) {
      if (row.userId !== incomingUserId) {
        if (!previousUserId) previousUserId = row.userId;
        await tx.delete(userRoles).where(eq(userRoles.id, row.id));
        await tx
          .update(users)
          .set({
            sessionVersion: sql`${users.sessionVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(and(eq(users.id, row.userId), eq(users.schoolId, schoolId)));
        await tx.delete(sessions).where(eq(sessions.userId, row.userId));
      }
    }
  }

  await tx
    .update(schools)
    .set({
      principalUserId: incomingUserId,
      principalName: incomingName,
      updatedAt: new Date(),
    })
    .where(eq(schools.id, schoolId));

  return previousUserId;
}

async function ensureAndAssignRoleInTx(
  tx: any,
  schoolId: string,
  userId: string,
  roleName: UserRole,
  actorUserId: string,
) {
  let roleRow = await tx.query.roles.findFirst({
    where: and(eq(roles.schoolId, schoolId), eq(roles.name, roleName as any)),
  });
  if (!roleRow) {
    const [created] = await tx
      .insert(roles)
      .values({
        schoolId,
        name: roleName as any,
        displayName: ROLE_CONFIGS[roleName]?.displayName || roleName,
        description: `System role for ${roleName}`,
        isSystemRole: true,
      })
      .returning();
    roleRow = created;
  }
  if (roleRow) {
    const existing = await tx.query.userRoles.findFirst({
      where: and(
        eq(userRoles.userId, userId),
        eq(userRoles.roleId, roleRow.id),
        eq(userRoles.schoolId, schoolId),
      ),
    });
    if (!existing) {
      await tx.insert(userRoles).values({
        userId,
        roleId: roleRow.id,
        schoolId,
        assignedById: actorUserId,
      });
    }
  }
}

export async function revokeStewardSeatAction(input: {
  userId: string;
  seatRole: "PRINCIPAL" | "HR_MANAGER";
  reason: string;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    const trimmedReason = input.reason?.trim() || "Stewardship seat revoked";

    await withTenant(school.id, async (tx) => {
      await tx
        .update(schoolStewardships)
        .set({
          isActive: false,
          revokedAt: new Date(),
          revokedById: ctx.userId,
          revocationReason: trimmedReason,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schoolStewardships.schoolId, school.id),
            eq(schoolStewardships.userId, input.userId),
            eq(schoolStewardships.seatRole, input.seatRole),
            eq(schoolStewardships.isActive, true),
          ),
        );

      const roleRow = await tx.query.roles.findFirst({
        where: and(eq(roles.schoolId, school.id), eq(roles.name, input.seatRole)),
      });
      if (roleRow) {
        await tx
          .delete(userRoles)
          .where(
            and(
              eq(userRoles.schoolId, school.id),
              eq(userRoles.userId, input.userId),
              eq(userRoles.roleId, roleRow.id),
            ),
          );
      }

      if (input.seatRole === "PRINCIPAL") {
        await tx
          .update(schools)
          .set({ principalUserId: null, updatedAt: new Date() })
          .where(and(eq(schools.id, school.id), eq(schools.principalUserId, input.userId)));
      }

      await tx
        .update(users)
        .set({
          sessionVersion: sql`${users.sessionVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, input.userId), eq(users.schoolId, school.id)));

      await tx.delete(sessions).where(eq(sessions.userId, input.userId));
    });

    await logRbacAudit(ctx, "DELETE", "school_stewardships", input.userId, {
      action: "REVOKE_STEWARD",
      seatRole: input.seatRole,
      reason: trimmedReason,
    });

    return { success: true as const, message: `${input.seatRole} seat revoked.` };
  } catch (err: any) {
    return { success: false as const, message: err?.message || "Failed to revoke seat." };
  }
}
