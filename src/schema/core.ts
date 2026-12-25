// ─── Core Schema ──────────────────────────────────────────────────────────────
// Tables: schools, academic_years, roles, permissions, role_permissions,
//         users, user_roles, sessions, audit_logs
// DPDP: audit_logs is append-only (enforced via trigger in migration)

import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  pgEnum,
  unique,
  uniqueIndex,
  index,
  jsonb,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// ─── Enums ────────────────────────────────────────────────────────────────────

export const boardEnum = pgEnum("board", [
  "CBSE",
  "ICSE",
  "STATE_BOARD",
  "IGCSE",
  "IB",
]);

export const roleNameEnum = pgEnum("role_name", [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
  "HR_MANAGER",
  "TEACHER",
  "ACCOUNTANT",
  "LIBRARIAN",
  "TRANSPORT_MANAGER",
  "PARENT",
  "STUDENT",
  "DRIVER",
]);

export const auditActionEnum = pgEnum("audit_action", [
  "READ",
  "WRITE",
  "DELETE",
  "EXPORT",
  "CONSENT_GRANT",
  "CONSENT_WITHDRAW",
  "LOGIN",
  "LOGOUT",
  "FAILED_LOGIN",
]);

// ─── schools ─────────────────────────────────────────────────────────────────

export interface EmployeeCodeConfig {
  formatTemplate: "PREFIX_YEAR_SEQ" | "PREFIX_SEQ" | "SCHOOL_PREFIX_SEQ";
  schoolCodePrefix: string;
  sequencePadding: number;
  yearlyReset: boolean;
  rolePrefixes: Record<string, string>;
  allowManualOverride: boolean;
}

export const schools = pgTable(
  "schools",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    board: boardEnum("board").notNull(),
    udiseCode: text("udise_code"),
    address: text("address").notNull(),
    city: text("city").notNull(),
    state: text("state").notNull(),
    pincode: text("pincode").notNull(),
    phone: text("phone").notNull(),
    email: text("email").notNull(),
    principalName: text("principal_name").notNull(),
    principalUserId: uuid("principal_user_id"),
    logoS3Key: text("logo_s3_key"),
    establishedYear: integer("established_year").notNull(),
    website: text("website"),
    motto: text("motto"),
    about: text("about"),
    socialHandles: jsonb("social_handles").default({}),
    themeColors: jsonb("theme_colors").default({ light: "#4f46e5", dark: "#6366f1" }),
    isActive: boolean("is_active").notNull().default(true),
    featureFlags: jsonb("feature_flags").default({}).notNull(),
    employeeCodeConfig: jsonb("employee_code_config").$type<EmployeeCodeConfig>(),
    // Subscription
    subscriptionTier: text("subscription_tier").default("STANDARD").notNull(),
    subscriptionExpiresAt: timestamp("subscription_expires_at", {
      withTimezone: true,
    }),
    // ─── Superadmin Platform Fields ───────────────────────────────────────────
    // R-13: URL slug for path-prefix routing (e.g., schoolmitra.in/school/greenwood)
    slug: text("slug").unique(),
    // R-14: Lifecycle status — ACTIVE | SUSPENDED | ARCHIVED
    status: text("status").notNull().default("ACTIVE"),
    // R-06: School type used to match global template profile
    schoolType: text("school_type"), // PRIMARY | SECONDARY | SENIOR_SECONDARY | INTEGRATED
    // R-14: Free-text admin reason for suspension (generic, no billing language)
    suspensionReason: text("suspension_reason"),
    // R-18: JSON manifest of what was cloned from which template at provisioning time
    provisioningManifest: jsonb("provisioning_manifest"),
    // Timestamps
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    udiseIdx: unique("schools_udise_unique").on(t.udiseCode),
    emailIdx: index("schools_email_idx").on(t.email),
    slugIdx: index("schools_slug_idx").on(t.slug),
    statusIdx: index("schools_status_idx").on(t.status),
  }),
);

// ─── academic_years ───────────────────────────────────────────────────────────

export const academicYears = pgTable(
  "academic_years",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    label: text("label").notNull(), // "2025-26"
    startDate: timestamp("start_date", { withTimezone: true }).notNull(),
    endDate: timestamp("end_date", { withTimezone: true }).notNull(),
    isActive: boolean("is_active").notNull().default(false),
    isLocked: boolean("is_locked").notNull().default(false),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedById: uuid("locked_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    lockReason: text("lock_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    schoolYearIdx: index("academic_years_school_idx").on(t.schoolId),
    uniqueLabel: unique("academic_years_school_label_unique").on(
      t.schoolId,
      t.label,
    ),
  }),
);

// ─── roles ────────────────────────────────────────────────────────────────────

export const roles = pgTable(
  "roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id").references(() => schools.id, {
      onDelete: "restrict",
    }),
    name: roleNameEnum("name").notNull(),
    displayName: text("display_name").notNull(),
    description: text("description"),
    isSystemRole: boolean("is_system_role").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    schoolRoleIdx: index("roles_school_idx").on(t.schoolId),
  }),
);

// ─── permissions ──────────────────────────────────────────────────────────────

export const permissions = pgTable("permissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  resource: text("resource").notNull(), // e.g. "students", "fees"
  action: text("action").notNull(), // e.g. "read", "write", "delete"
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── role_permissions ─────────────────────────────────────────────────────────

export const rolePermissions = pgTable(
  "role_permissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    permissionId: uuid("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    unique: unique("role_permissions_unique").on(t.roleId, t.permissionId),
    roleIdx: index("role_permissions_role_idx").on(t.roleId),
  }),
);

// ─── users ────────────────────────────────────────────────────────────────────

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id").references(() => schools.id, {
      onDelete: "restrict",
    }),
    email: text("email").notNull(),
    // PII encrypted at application layer (AES-256)
    mobileEncrypted: text("mobile_encrypted"),
    mobileSearchHash: text("mobile_search_hash"),
    passwordHash: text("password_hash"),
    // 2FA
    totpSecret: text("totp_secret"), // encrypted
    totpEnabled: boolean("totp_enabled").notNull().default(false),
    // Status
    isActive: boolean("is_active").notNull().default(true),
    isEmailVerified: boolean("is_email_verified").notNull().default(false),
    isMobileVerified: boolean("is_mobile_verified").notNull().default(false),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    // Password policy
    passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
    sessionVersion: integer("session_version").notNull().default(1),
    failedLoginAttempts: integer("failed_login_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    // Preferences
    prefersDarkMode: boolean("prefers_dark_mode").notNull().default(false),
    languagePreference: text("language_preference").notNull().default("en"),
    // Timestamps
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    emailUnique: unique("users_school_email_unique").on(t.schoolId, t.email),
    schoolIdx: index("users_school_idx").on(t.schoolId),
    emailIdx: index("users_email_idx").on(t.email),
  }),
);

// ─── user_roles ───────────────────────────────────────────────────────────────

export const userRoles = pgTable(
  "user_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    assignedById: uuid("assigned_by_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    unique: unique("user_roles_unique").on(t.userId, t.roleId, t.schoolId),
    userIdx: index("user_roles_user_idx").on(t.userId),
    schoolIdx: index("user_roles_school_idx").on(t.schoolId),
  }),
);

// ─── school_stewardships (Delegated Governance Seats & Succession) ────────────

export const schoolStewardships = pgTable(
  "school_stewardships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    seatRole: roleNameEnum("seat_role").notNull(), // PRINCIPAL | HR_MANAGER | etc.
    isActing: boolean("is_acting").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    appointedById: uuid("appointed_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    handoverFromUserId: uuid("handover_from_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reason: text("reason"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedById: uuid("revoked_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    revocationReason: text("revocation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolIdx: index("school_stewardships_school_idx").on(t.schoolId),
    userIdx: index("school_stewardships_user_idx").on(t.userId),
  }),
);

// ─── sessions ─────────────────────────────────────────────────────────────────

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    sessionToken: text("session_token").notNull(),
    refreshToken: text("refresh_token"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => ({
    tokenIdx: unique("sessions_token_unique").on(t.sessionToken),
    userIdx: index("sessions_user_idx").on(t.userId),
    expiryIdx: index("sessions_expiry_idx").on(t.expiresAt),
  }),
);

// ─── audit_logs ───────────────────────────────────────────────────────────────
// APPEND-ONLY. No UPDATE or DELETE permitted.
// PostgreSQL trigger enforces this (see migration 0001).
// DPDP Act 2023 Section 8(5) — mandatory audit trail

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(), // NOT a FK — user may be deleted but log must persist
    userEmail: text("user_email").notNull(), // denormalised for audit readability
    userRole: text("user_role").notNull(),
    schoolId: uuid("school_id").notNull(),
    action: auditActionEnum("action").notNull(),
    tableName: text("table_name").notNull(),
    recordId: text("record_id"),
    purposeId: text("purpose_id"), // consent purpose if applicable
    ipAddress: text("ip_address").notNull(),
    userAgent: text("user_agent").notNull(),
    // NOTE: metadata must NEVER contain PII field values — only record IDs and non-PII context
    metadata: jsonb("metadata"),
    legalHold: boolean("legal_hold").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // NO updatedAt, NO deletedAt — audit logs are immutable
  },
  (t) => ({
    schoolIdx: index("audit_logs_school_idx").on(t.schoolId),
    userIdx: index("audit_logs_user_idx").on(t.userId),
    tableIdx: index("audit_logs_table_idx").on(t.tableName),
    dateIdx: index("audit_logs_date_idx").on(t.createdAt),
    schoolDateIdx: index("audit_logs_school_date_idx").on(t.schoolId, t.createdAt),
  }),
);

// ─── Relations ────────────────────────────────────────────────────────────────

export const schoolsRelations = relations(schools, ({ many }) => ({
  academicYears: many(academicYears),
  users: many(users),
  roles: many(roles),
  userRoles: many(userRoles),
}));

export const academicYearsRelations = relations(academicYears, ({ one }) => ({
  school: one(schools, {
    fields: [academicYears.schoolId],
    references: [schools.id],
  }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  school: one(schools, { fields: [users.schoolId], references: [schools.id] }),
  userRoles: many(userRoles),
  sessions: many(sessions),
}));

export const userRolesRelations = relations(userRoles, ({ one }) => ({
  user: one(users, { fields: [userRoles.userId], references: [users.id] }),
  role: one(roles, { fields: [userRoles.roleId], references: [roles.id] }),
  school: one(schools, {
    fields: [userRoles.schoolId],
    references: [schools.id],
  }),
}));

export const rolesRelations = relations(roles, ({ one, many }) => ({
  school: one(schools, { fields: [roles.schoolId], references: [schools.id] }),
  rolePermissions: many(rolePermissions),
  userRoles: many(userRoles),
}));

export const rolePermissionsRelations = relations(
  rolePermissions,
  ({ one }) => ({
    role: one(roles, {
      fields: [rolePermissions.roleId],
      references: [roles.id],
    }),
    permission: one(permissions, {
      fields: [rolePermissions.permissionId],
      references: [permissions.id],
    }),
  }),
);

// ─── Phase 2 & 4 Tables ───────────────────────────────────────────────────────

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userIdx: index("password_reset_tokens_user_idx").on(t.userId),
    expiresIdx: index("password_reset_tokens_expires_idx").on(t.expiresAt),
  })
);

export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  }
);

export const superAdminUsers = pgTable("super_admin_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  fullName: text("full_name").notNull(),
  totpSecret: text("totp_secret"),
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const platformAuditLogs = pgTable(
  "platform_audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    superAdminId: uuid("super_admin_id").notNull(),
    superAdminEmail: text("super_admin_email").notNull(), // denormalized for readability
    action: text("action").notNull(),
    // R-19: Entity-level tracking
    entityType: text("entity_type"),  // e.g., "school", "global_template_profile"
    entityId: text("entity_id"),      // UUID of the affected record
    targetSchoolId: uuid("target_school_id"),
    // R-08: Before/after snapshots for full forensic traceability
    beforeSnapshot: jsonb("before_snapshot"),
    afterSnapshot: jsonb("after_snapshot"),
    metadata: jsonb("metadata"),
    ipAddress: text("ip_address").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // NO updatedAt — platform audit logs are append-only (immutable)
  },
  (t) => ({
    superAdminIdx: index("pal_super_admin_idx").on(t.superAdminId),
    targetSchoolIdx: index("pal_target_school_idx").on(t.targetSchoolId),
    entityTypeIdx: index("pal_entity_type_idx").on(t.entityType),
    dateIdx: index("pal_date_idx").on(t.createdAt),
    targetSchoolDateIdx: index("pal_target_school_date_idx").on(t.targetSchoolId, t.createdAt),
  }),
);

// ─── school_counters (S13 Monotonic Sequences) ─────────────────────────────────
export const schoolCounters = pgTable(
  "school_counters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    counterKey: text("counter_key").notNull(),
    lastValue: integer("last_value").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolKeyUnique: unique("school_counters_school_key_unique").on(
      t.schoolId,
      t.counterKey,
    ),
    schoolKeyIdx: index("school_counters_school_key_idx").on(
      t.schoolId,
      t.counterKey,
    ),
  }),
);

// ─── domain_events (S13 Durable Outbox Backbone) ──────────────────────────────
export const domainEvents = pgTable(
  "domain_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull().defaultRandom(),
    eventType: text("event_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    payload: jsonb("payload").notNull(),
    status: text("status").notNull().default("PENDING"),
    retryCount: integer("retry_count").notNull().default(0),
    error: text("error"),
    occurredOn: timestamp("occurred_on", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolStatusIdx: index("domain_events_school_status_idx").on(
      t.schoolId,
      t.status,
    ),
    statusCreatedIdx: index("domain_events_status_created_idx").on(
      t.status,
      t.createdAt,
    ),
  }),
);

// ─── WP12a: board_profiles ───────────────────────────────────────────────────

export const boardProfiles = pgTable(
  "board_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    board: boardEnum("board").notNull(),
    udiseCode: text("udise_code"),
    affiliationNumber: text("affiliation_number"),
    boardSchoolCode: text("board_school_code"),
    examCenterCode: text("exam_center_code"),
    indexNumber: text("index_number"),
    statePortalCode: text("state_portal_code"),
    cwsnPortalEnabled: boolean("cwsn_portal_enabled").notNull().default(false),
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolBoardUnique: uniqueIndex("board_profiles_school_board_uidx").on(
      t.schoolId,
      t.board,
    ),
    oneActivePerSchool: uniqueIndex("board_profiles_one_active_per_school_uidx")
      .on(t.schoolId)
      .where(sql`is_active = true`),
  }),
);

export const boardProfilesRelations = relations(boardProfiles, ({ one }) => ({
  school: one(schools, {
    fields: [boardProfiles.schoolId],
    references: [schools.id],
  }),
}));
