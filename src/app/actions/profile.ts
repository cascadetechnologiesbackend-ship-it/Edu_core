"use server";

import { requireAuth } from "@/lib/serverAuth";
import { auth } from "@/lib/auth";
import { getClientRequestContext } from "@/lib/requestContext";
import { db, withTenant } from "@/db";
import {
  users,
  persons,
  staff,
  staffDocuments,
  students,
  drivers,
  auditLogs,
  classes,
  sections,
  classTeacherAssignments,
} from "@/db/schema";
import { eq, and, isNull, sql, desc } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { encryptData, decryptData, computeSearchHash } from "@/lib/encryption";
import { uploadBufferToS3, getPresignedDownloadUrl } from "@/lib/storage";
import {
  calculateUserProfileCompleteness,
  type CompletenessResult,
} from "@/lib/profileCompleteness";
import {
  selfProfileUpdateSchema,
  type SelfProfileUpdateInput,
} from "@schoolmitra/validators";

export interface DecryptedSelfProfile {
  id: string; // userId
  personId: string;
  role: string;
  email: string;
  schoolId: string | null;
  firstName: string;
  middleName?: string | null | undefined;
  lastName: string;
  mobile: string;
  gender: string;
  dateOfBirth?: string | null | undefined;
  aadhaarLast4?: string | null | undefined;
  photoS3Key?: string | null | undefined;
  avatarUrl?: string | null | undefined;
  address?: string | null | undefined;
  emergencyContact?: string | null | undefined;
  bloodGroup?: string | null | undefined;
  preferredLanguage: string;
  prefersDarkMode: boolean;
  mustChangePassword: boolean;
  isEmailVerified: boolean;
  isMobileVerified: boolean;
}

export interface ReadOnlyProfileDetails {
  designationName?: string | undefined;
  departmentName?: string | undefined;
  employeeCode?: string | undefined;
  joiningDate?: string | undefined;
  contractType?: string | undefined;
  admissionNumber?: string | undefined;
  className?: string | undefined;
  sectionName?: string | undefined;
  rollNumber?: string | undefined;
  licenceNumber?: string | undefined;
  assignedVehicle?: string | undefined;
  classTeacherName?: string | undefined;
  classTeacherDesignation?: string | undefined;
}

export interface SelfProfileResult {
  success: boolean;
  profile?: DecryptedSelfProfile | undefined;
  completeness?: CompletenessResult | undefined;
  readOnlyDetails?: ReadOnlyProfileDetails | undefined;
  error?: string | undefined;
}

export async function getSelfProfileAction(): Promise<SelfProfileResult> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false, error: "Unauthorized" };
    }

    const userId = session.user.id;
    const schoolId = session.user.schoolId;

    let user = schoolId
      ? await withTenant(schoolId, (tx) =>
          tx.query.users.findFirst({
            where: eq(users.id, userId),
          })
        )
      : await db.query.users.findFirst({
          where: eq(users.id, userId),
        });

    if (!user && session.user.role === "SUPER_ADMIN") {
      const { superAdminUsers } = await import("@/db/schema/core");
      const superAdminUser = await db.query.superAdminUsers.findFirst({
        where: eq(superAdminUsers.id, userId),
      });
      if (superAdminUser) {
        user = {
          id: superAdminUser.id,
          email: superAdminUser.email,
          schoolId: null,
          isActive: superAdminUser.isActive,
          isEmailVerified: true,
          isMobileVerified: true,
          mustChangePassword: false,
          prefersDarkMode: false,
          languagePreference: "en",
          mobileEncrypted: null,
          createdAt: superAdminUser.createdAt,
          updatedAt: superAdminUser.updatedAt,
          deletedAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: superAdminUser.lastLoginAt,
          passwordChangedAt: null,
          passwordHash: superAdminUser.passwordHash,
          totpEnabled: superAdminUser.totpEnabled,
          totpSecret: superAdminUser.totpSecret,
        } as any;
      }
    }

    if (!user) {
      return { success: false, error: "User account not found" };
    }

    // Find canonical person linked to this user (tenant-scoped when schoolId is present)
    let person = schoolId
      ? await withTenant(schoolId, (tx) =>
          tx.query.persons.findFirst({
            where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
          })
        )
      : await db.query.persons.findFirst({
          where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
        });

  // If no person record exists (e.g. legacy seed user), synthesize or insert canonical shell
  if (!person) {
    const defaultType =
      session.user.role === "STUDENT"
        ? "STUDENT"
        : session.user.role === "PARENT"
          ? "PARENT"
          : session.user.role === "DRIVER"
            ? "DRIVER"
            : "STAFF";

    const nameParts = (session.user.name || "User").split(" ");
    const firstName = nameParts[0] || "User";
    const lastName = nameParts.slice(1).join(" ") || "Member";

    const personValues = {
      schoolId: schoolId || null,
      userId: user.id,
      primaryType: defaultType as any,
      firstNameEncrypted: encryptData(firstName),
      lastNameEncrypted: encryptData(lastName),
      firstNameSearchHash: computeSearchHash(firstName),
      lastNameSearchHash: computeSearchHash(lastName),
      gender: "OTHER" as const,
      primaryEmailEncrypted: encryptData(user.email),
      primaryMobileEncrypted: user.mobileEncrypted,
    };

    const [created] = schoolId
      ? await withTenant(schoolId, (tx) => tx.insert(persons).values(personValues).returning())
      : await db.insert(persons).values(personValues).returning();

    person = created;
  }

  const decryptedFirstName = person ? decryptData(person.firstNameEncrypted) || "" : "";
  const decryptedMiddleName = person?.middleNameEncrypted ? decryptData(person.middleNameEncrypted) : null;
  const decryptedLastName = person ? decryptData(person.lastNameEncrypted) || "" : "";
  const decryptedMobile =
    (person?.primaryMobileEncrypted && decryptData(person.primaryMobileEncrypted)) ||
    (user.mobileEncrypted && decryptData(user.mobileEncrypted)) ||
    "";

  let decryptedAddress: string | null = null;
  let decryptedEmergencyContact: string | null = null;
  let bloodGroup: string | null = null;
  const readOnlyDetails: ReadOnlyProfileDetails = {};

  // Role-specific domain enrichment
  const isStaffRole = [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "HR_MANAGER",
    "TEACHER",
    "ACCOUNTANT",
    "LIBRARIAN",
    "TRANSPORT_MANAGER",
  ].includes(session.user.role);

  let staffRecord: any = null;
  let studentRecord: any = null;
  let driverRecord: any = null;

  if (isStaffRole) {
    staffRecord = await db.query.staff.findFirst({
      where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
      with: {
        department: true,
        designation: true,
      },
    });

    if (staffRecord) {
      decryptedAddress = staffRecord.addressEncrypted
        ? decryptData(staffRecord.addressEncrypted)
        : null;
      decryptedEmergencyContact = staffRecord.emergencyContactEncrypted
        ? decryptData(staffRecord.emergencyContactEncrypted)
        : null;

      readOnlyDetails.departmentName = staffRecord.department?.name || undefined;
      readOnlyDetails.designationName = staffRecord.designation?.title || undefined;
      readOnlyDetails.employeeCode = staffRecord.employeeCode || undefined;
      readOnlyDetails.joiningDate = staffRecord.joiningDate
        ? new Date(staffRecord.joiningDate).toISOString().split("T")[0]
        : undefined;
      readOnlyDetails.contractType = staffRecord.contractType || undefined;
    }
  } else if (session.user.role === "STUDENT") {
    studentRecord = await db.query.students.findFirst({
      where: and(eq(students.userId, userId), isNull(students.deletedAt)),
    });

    if (studentRecord) {
      bloodGroup = studentRecord.bloodGroup || null;
      readOnlyDetails.admissionNumber = studentRecord.admissionNumber || undefined;
      readOnlyDetails.rollNumber = studentRecord.rollNumber || undefined;

      const schoolId = user.schoolId || session.user.schoolId;

      if (studentRecord.currentClassId && schoolId) {
        const cls = await db.query.classes.findFirst({
          where: and(eq(classes.id, studentRecord.currentClassId), eq(classes.schoolId, schoolId)),
        });
        if (cls) {
          readOnlyDetails.className = cls.displayName || undefined;
        }
      }

      if (studentRecord.currentSectionId && schoolId) {
        const sec = await db.query.sections.findFirst({
          where: and(eq(sections.id, studentRecord.currentSectionId), eq(sections.schoolId, schoolId)),
        });
        if (sec) {
          readOnlyDetails.sectionName = sec.name || undefined;
        }

        // Canonical S16 assignment table, with fallback to sections mirror
        const cta = await db.query.classTeacherAssignments.findFirst({
          where: and(
            eq(classTeacherAssignments.sectionId, studentRecord.currentSectionId),
            eq(classTeacherAssignments.isActive, true),
            eq(classTeacherAssignments.schoolId, schoolId)
          ),
        });

        const teacherUserId = cta?.teacherId || sec?.classTeacherId;
        if (teacherUserId) {
          const teacherStaff = await db.query.staff.findFirst({
            where: and(eq(staff.userId, teacherUserId), eq(staff.schoolId, schoolId)),
            with: { designation: true },
          });
          if (teacherStaff) {
            const fn = decryptData(teacherStaff.firstNameEncrypted) || "";
            const ln = decryptData(teacherStaff.lastNameEncrypted) || "";
            const fullName = `${fn} ${ln}`.trim();
            if (fullName) {
              readOnlyDetails.classTeacherName = fullName;
              readOnlyDetails.classTeacherDesignation = teacherStaff.designation?.name || "Class Teacher";
            }
          }
        }
      }
    }
  } else if (session.user.role === "DRIVER") {
    driverRecord = await db.query.drivers.findFirst({
      where: and(eq(drivers.userId, userId), isNull(drivers.deletedAt)),
      with: {
        vehicle: true,
      },
    });

    if (driverRecord) {
      const decryptedLicence = driverRecord.licenceEncrypted
        ? decryptData(driverRecord.licenceEncrypted) || undefined
        : undefined;
      readOnlyDetails.licenceNumber = decryptedLicence;
      readOnlyDetails.assignedVehicle = driverRecord.vehicle
        ? `${driverRecord.vehicle.busNumber} (${driverRecord.vehicle.registrationNumber})`
        : "Not assigned";
    }
  }

  // Pre-signed download URL for avatar (15-min TTL)
  const photoKey = person?.photoS3Key || staffRecord?.photoS3Key || studentRecord?.photoS3Key || null;
  let avatarUrl: string | null = null;
  if (photoKey) {
    try {
      avatarUrl = await getPresignedDownloadUrl(photoKey, 900); // 15 mins
    } catch (err) {
      console.warn("Could not generate presigned avatar download URL", err);
    }
  }

  // Completeness score
  const completeness = calculateUserProfileCompleteness({
    role: session.user.role,
    hasName: Boolean(decryptedFirstName && decryptedLastName),
    hasMobile: Boolean(decryptedMobile),
    hasEmail: Boolean(user.email),
    hasPhoto: Boolean(photoKey),
    hasGender: Boolean(person?.gender),
    hasDob: Boolean(person?.dateOfBirth),
    hasDepartmentOrDesignation: Boolean(staffRecord?.departmentId || staffRecord?.designationId),
    hasAcademicDetails: Boolean(studentRecord?.admissionNumber),
    hasIdentityNumber: Boolean(person?.aadhaarLast4 || staffRecord?.aadhaarLast4),
    hasBloodGroupOrCategory: Boolean(bloodGroup),
    hasLicence: Boolean(driverRecord?.licenceEncrypted),
  });

    let safeDob: string | null = null;
    if (person?.dateOfBirth) {
      try {
        const d = new Date(person.dateOfBirth);
        if (!isNaN(d.getTime())) safeDob = d.toISOString().split("T")[0] ?? null;
      } catch {}
    }

    return {
      success: true,
      profile: {
        id: user.id,
        personId: person ? person.id : "",
        role: session.user.role,
        email: user.email,
        schoolId: user.schoolId || null,
        firstName: decryptedFirstName,
        middleName: decryptedMiddleName,
        lastName: decryptedLastName,
        mobile: decryptedMobile,
        gender: person?.gender || "OTHER",
        dateOfBirth: safeDob,
        aadhaarLast4: person?.aadhaarLast4 || null,
        photoS3Key: photoKey,
        avatarUrl,
        address: decryptedAddress,
        emergencyContact: decryptedEmergencyContact,
        bloodGroup,
        preferredLanguage: user.languagePreference || "en",
        prefersDarkMode: user.prefersDarkMode || false,
        mustChangePassword: user.mustChangePassword || false,
        isEmailVerified: user.isEmailVerified,
        isMobileVerified: user.isMobileVerified,
      },
      completeness,
      readOnlyDetails,
    };
  } catch (err: any) {
    console.error("[PROFILE ACTION] getSelfProfileAction error:", err);
    return { success: false, error: err?.message || "Failed to retrieve profile" };
  }
}

export async function updateSelfProfileAction(
  data: SelfProfileUpdateInput
): Promise<{ success: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user?.id) {
    return { success: false, error: "Unauthorized" };
  }

  const userId = session.user.id;

  // Runtime prohibited key check (prevent privilege escalation)
  const rawInput = data as Record<string, any>;
  const prohibitedKeys = [
    "id",
    "role",
    "schoolId",
    "salary",
    "panEncrypted",
    "bankAccountEncrypted",
    "passwordHash",
    "mustChangePassword",
    "isActive",
  ];
  for (const key of prohibitedKeys) {
    if (rawInput[key] !== undefined) {
      return { success: false, error: `Forbidden field update: ${key}` };
    }
  }

  const validated = selfProfileUpdateSchema.parse(data);

  // DPDP Consent verification for sensitive health / contact fields
  if (
    (validated.emergencyContact || validated.address || validated.bloodGroup) &&
    !validated.hasGivenDpdpConsent
  ) {
    return {
      success: false,
      error:
        "Explicit DPDP consent is required to process emergency contact, address, or blood group data.",
    };
  }

  const person = await db.query.persons.findFirst({
    where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
  });

  await db.transaction(async (tx) => {
    // S5-T2: Set tenant context on profile write
    if (session.user.schoolId) {
      await tx.execute(sql`SELECT set_config('app.current_school_id', ${session.user.schoolId}, true)`);
    } else if (session.user.role === "SUPER_ADMIN") {
      await tx.execute(sql`SELECT set_config('app.current_role', 'SUPER_ADMIN', true)`);
    }

    // 1. Update users preferences and mobile
    const userUpdates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (validated.themePreference) {
      userUpdates.prefersDarkMode = validated.themePreference === "dark";
    }
    if (validated.preferredLanguage) {
      userUpdates.languagePreference = validated.preferredLanguage;
    }
    if (validated.mobile) {
      userUpdates.mobileEncrypted = encryptData(validated.mobile);
    }

    await tx.update(users).set(userUpdates).where(eq(users.id, userId));

    // 2. Update persons identity
    if (person) {
      const personUpdates: Partial<typeof persons.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (validated.firstName) {
        personUpdates.firstNameEncrypted = encryptData(validated.firstName);
        personUpdates.firstNameSearchHash = computeSearchHash(validated.firstName);
      }
      if (validated.middleName !== undefined) {
        personUpdates.middleNameEncrypted = validated.middleName
          ? encryptData(validated.middleName)
          : null;
      }
      if (validated.lastName) {
        personUpdates.lastNameEncrypted = encryptData(validated.lastName);
        personUpdates.lastNameSearchHash = computeSearchHash(validated.lastName);
      }
      if (validated.mobile) {
        personUpdates.primaryMobileEncrypted = encryptData(validated.mobile);
      }
      if (validated.email) {
        personUpdates.primaryEmailEncrypted = encryptData(validated.email);
      }

      await tx.update(persons).set(personUpdates).where(eq(persons.id, person.id));
    }

    // 3. Update staff domain record if exists
    const staffRow = await tx.query.staff.findFirst({
      where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
    });
    if (staffRow) {
      const staffUpdates: Partial<typeof staff.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (validated.address !== undefined) {
        staffUpdates.addressEncrypted = validated.address
          ? encryptData(validated.address)
          : null;
      }
      if (validated.emergencyContact !== undefined) {
        staffUpdates.emergencyContactEncrypted = validated.emergencyContact
          ? encryptData(validated.emergencyContact)
          : null;
      }
      if (validated.mobile) {
        staffUpdates.mobileEncrypted = encryptData(validated.mobile);
      }
      if (validated.email) {
        staffUpdates.emailEncrypted = encryptData(validated.email);
      }
      await tx.update(staff).set(staffUpdates).where(eq(staff.id, staffRow.id));
    }

    // 4. Update student domain record if exists
    const studentRow = await tx.query.students.findFirst({
      where: and(eq(students.userId, userId), isNull(students.deletedAt)),
    });
    if (studentRow) {
      const studentUpdates: Partial<typeof students.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (validated.bloodGroup !== undefined) {
        studentUpdates.bloodGroup = validated.bloodGroup as any;
      }
      await tx.update(students).set(studentUpdates).where(eq(students.id, studentRow.id));
    }

    const reqCtx = getClientRequestContext();
    // 5. Audit Log (No Plaintext PII logged)
    if (session.user.schoolId) {
      await tx.insert(auditLogs).values({
        userId,
        userEmail: "[audit-redacted]",
        userRole: session.user.role,
        schoolId: session.user.schoolId,
        action: "WRITE",
        tableName: "persons",
        recordId: person?.id || userId,
        purposeId: "self_service_profile_update",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          updatedKeys: Object.keys(validated).filter(
            (k) => k !== "hasGivenDpdpConsent" && validated[k as keyof typeof validated] !== undefined
          ),
          dpdpConsentGranted: validated.hasGivenDpdpConsent ?? false,
        },
      });
    }
  });

  return { success: true };
}

export async function uploadAvatarAction(
  formData: FormData
): Promise<{ success: boolean; avatarUrl?: string; s3Key?: string; error?: string }> {
  const session = await auth();
  if (!session?.user?.id) {
    return { success: false, error: "Unauthorized" };
  }

  const file = formData.get("file") as File | null;
  if (!file) {
    return { success: false, error: "No image file provided" };
  }

  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(file.type)) {
    return { success: false, error: "Only JPEG, PNG, or WebP images are permitted." };
  }

  if (file.size > 2 * 1024 * 1024) {
    return { success: false, error: "Image file exceeds the 2MB size limit." };
  }

  const userId = session.user.id;
  const person = await db.query.persons.findFirst({
    where: and(eq(persons.userId, userId), isNull(persons.deletedAt)),
  });

  const schoolId = session.user.schoolId || "platform";
  const personId = person?.id || userId;
  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const s3Key = `${schoolId}/persons/${personId}/avatar-${Date.now()}.${ext}`;

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  const uploadResult = await uploadBufferToS3(s3Key, buffer, file.type);
  if (!uploadResult.success) {
    return { success: false, error: uploadResult.error || "Failed to upload avatar to S3" };
  }

  // Update persons table
  if (person) {
    await db
      .update(persons)
      .set({ photoS3Key: s3Key, updatedAt: new Date() })
      .where(eq(persons.id, person.id));
  }

  // If staff record exists, update photoS3Key
  const staffRow = await db.query.staff.findFirst({
    where: and(eq(staff.userId, userId), isNull(staff.deletedAt)),
  });
  if (staffRow) {
    await db
      .update(staff)
      .set({ photoS3Key: s3Key, updatedAt: new Date() })
      .where(eq(staff.id, staffRow.id));
  }

  const reqCtx = getClientRequestContext();
  const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
  await insertTenantAuditLogSafely({
    schoolId: session.user.schoolId || null,
    userId,
    userEmail: "[audit-redacted]",
    userRole: session.user.role,
    action: "WRITE",
    tableName: "persons",
    recordId: personId,
    purposeId: "avatar_upload",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { s3Key, mimeType: file.type, sizeBytes: file.size },
  });

  const signedUrl = await getPresignedDownloadUrl(s3Key, 900); // 15-min TTL

  return { success: true, avatarUrl: signedUrl, s3Key };
}

const MANDATORY_ONBOARDING_DOC_TYPES = [
  "PAN_CARD",
  "AADHAAR_ID",
  "QUALIFICATION_CERT",
  "BANK_PROOF",
] as const;

export interface OnboardingDocRow {
  id: string;
  documentType: string;
  fileName: string;
  fileS3Key: string;
  createdAt: string;
}

export interface OnboardingDocumentsStatus {
  hasStaffRecord: boolean;
  staffId: string | null;
  schoolId: string | null;
  documents: OnboardingDocRow[];
  uploadedTypes: string[];
  missingMandatoryTypes: string[];
  isOnboardingComplete: boolean;
}

/**
 * Fetches the authenticated staff/teacher user's uploaded onboarding documents
 * and computes whether all mandatory documents have been submitted.
 */
export async function getMyOnboardingDocumentsStatus(): Promise<OnboardingDocumentsStatus> {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;

  if (!schoolId) {
    return {
      hasStaffRecord: false,
      staffId: null,
      schoolId: null,
      documents: [],
      uploadedTypes: [],
      missingMandatoryTypes: [],
      isOnboardingComplete: true,
    };
  }

  return withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt)
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return {
        hasStaffRecord: false,
        staffId: null,
        schoolId,
        documents: [],
        uploadedTypes: [],
        missingMandatoryTypes: [],
        isOnboardingComplete: true,
      };
    }

    const docs = await tx
      .select({
        id: staffDocuments.id,
        documentType: staffDocuments.documentType,
        fileName: staffDocuments.fileName,
        fileS3Key: staffDocuments.fileS3Key,
        createdAt: staffDocuments.createdAt,
      })
      .from(staffDocuments)
      .where(
        and(
          eq(staffDocuments.schoolId, schoolId),
          eq(staffDocuments.staffId, staffRow.id)
        )
      )
      .orderBy(desc(staffDocuments.createdAt));

    const uploadedTypes = Array.from(new Set(docs.map((d) => d.documentType)));
    const missingMandatoryTypes = MANDATORY_ONBOARDING_DOC_TYPES.filter(
      (t) => !uploadedTypes.includes(t)
    );

    return {
      hasStaffRecord: true,
      staffId: staffRow.id,
      schoolId,
      documents: docs.map((d) => ({
        id: d.id,
        documentType: d.documentType,
        fileName: d.fileName,
        fileS3Key: d.fileS3Key,
        createdAt: d.createdAt.toISOString(),
      })),
      uploadedTypes,
      missingMandatoryTypes,
      isOnboardingComplete: missingMandatoryTypes.length === 0,
    };
  });
}

/**
 * Self-service document upload record creation for the logged-in teacher/staff member.
 */
export async function saveMyStaffDocument(input: {
  documentType: string;
  fileName: string;
  fileS3Key: string;
}) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false, error: "No school context found." };
  }

  const docType = input.documentType?.trim();
  const fileName = input.fileName?.trim();
  const fileS3Key = input.fileS3Key?.trim();
  if (!docType || !fileName || !fileS3Key) {
    return { success: false, error: "Document type, filename, and storage key are required." };
  }

  // Tenant-scoped key validation (no traversal, strict schoolId prefix)
  if (
    fileS3Key.includes("..") ||
    fileS3Key.includes("\\") ||
    fileS3Key.startsWith("/") ||
    !fileS3Key.startsWith(`${schoolId}/`)
  ) {
    return { success: false, error: "Invalid document storage key for this school." };
  }

  const result = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt)
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return { success: false as const, error: "Staff profile not found for your account." };
    }

    // Atomically replace any prior document of the same type so duplicates never accumulate
    await tx
      .delete(staffDocuments)
      .where(
        and(
          eq(staffDocuments.schoolId, schoolId),
          eq(staffDocuments.staffId, staffRow.id),
          eq(staffDocuments.documentType, docType)
        )
      );

    const [inserted] = await tx
      .insert(staffDocuments)
      .values({
        schoolId,
        staffId: staffRow.id,
        documentType: docType,
        fileName,
        fileS3Key,
        uploadedById: userId,
      })
      .returning({
        id: staffDocuments.id,
        documentType: staffDocuments.documentType,
        fileName: staffDocuments.fileName,
        fileS3Key: staffDocuments.fileS3Key,
        createdAt: staffDocuments.createdAt,
      });

    if (!inserted) {
      return { success: false as const, error: "Failed to save document." };
    }

    return { success: true as const, staffId: staffRow.id, document: inserted };
  });

  if (!result.success) {
    return result;
  }

  const reqCtx = getClientRequestContext();
  const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "WRITE",
    tableName: "staff_documents",
    recordId: result.document.id,
    purposeId: "staff_self_onboarding_doc_upload",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { documentType: docType, fileName, staffId: result.staffId },
  });

  revalidatePath("/teacher");
  revalidatePath("/teacher/profile");
  revalidatePath(`/hr/staff/${result.staffId}`);

  return {
    success: true,
    document: {
      id: result.document.id,
      documentType: result.document.documentType,
      fileName: result.document.fileName,
      fileS3Key: result.document.fileS3Key,
      createdAt: result.document.createdAt.toISOString(),
    },
  };
}

/**
 * Self-service deletion of an uploaded onboarding document owned by the logged-in staff member.
 */
export async function deleteMyStaffDocument(docId: string) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false, error: "No school context found." };
  }

  const result = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt)
      ),
      columns: { id: true },
    });

    if (!staffRow) {
      return { success: false as const, error: "Staff profile not found." };
    }

    const deleted = await tx
      .delete(staffDocuments)
      .where(
        and(
          eq(staffDocuments.id, docId),
          eq(staffDocuments.schoolId, schoolId),
          eq(staffDocuments.staffId, staffRow.id)
        )
      )
      .returning({ id: staffDocuments.id, documentType: staffDocuments.documentType });

    const deletedDoc = deleted[0];
    if (!deletedDoc) {
      return { success: false as const, error: "Document not found or access denied." };
    }

    return { success: true as const, staffId: staffRow.id, deleted: deletedDoc };
  });

  if (!result.success) {
    return result;
  }

  const reqCtx = getClientRequestContext();
  const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "DELETE",
    tableName: "staff_documents",
    recordId: docId,
    purposeId: "staff_self_onboarding_doc_delete",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { documentType: result.deleted.documentType, staffId: result.staffId },
  });

  revalidatePath("/teacher");
  revalidatePath("/teacher/profile");
  revalidatePath(`/hr/staff/${result.staffId}`);

  return { success: true };
}

/**
 * Returns a short-lived signed preview URL for an onboarding document owned by the logged-in staff member.
 */
export async function getMyStaffDocumentPreviewUrl(docId: string) {
  const ctx = await requireAuth();
  const userId = ctx.userId;
  const schoolId = ctx.schoolId;
  if (!schoolId) {
    return { success: false as const, error: "No school context found." };
  }

  const doc = await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, userId),
        isNull(staff.deletedAt)
      ),
      columns: { id: true },
    });

    if (!staffRow) return null;

    return tx.query.staffDocuments.findFirst({
      where: and(
        eq(staffDocuments.id, docId),
        eq(staffDocuments.schoolId, schoolId),
        eq(staffDocuments.staffId, staffRow.id)
      ),
      columns: { fileS3Key: true, fileName: true },
    });
  });

  if (!doc) {
    return { success: false as const, error: "Document not found or access denied." };
  }

  const url = await getPresignedDownloadUrl(doc.fileS3Key, 900);

  const reqCtx = getClientRequestContext();
  const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
  await insertTenantAuditLogSafely({
    schoolId,
    userId,
    userEmail: "[audit-redacted]",
    userRole: ctx.role,
    action: "READ",
    tableName: "staff_documents",
    recordId: docId,
    purposeId: "staff_self_onboarding_doc_preview",
    ipAddress: reqCtx.ipAddress,
    userAgent: reqCtx.userAgent,
    metadata: { fileName: doc.fileName },
  });

  return { success: true as const, url, fileName: doc.fileName };
}
