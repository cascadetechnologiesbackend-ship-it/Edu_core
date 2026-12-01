export interface QueryScope {
  schoolId?: string | null | undefined;
  userId?: string | null | undefined;
  role?: string | null | undefined;
  isImpersonating?: boolean | null | undefined;
}

export interface NormalizedQueryScope {
  schoolId: string;
  userId: string;
  role: string;
}

export function normalizeQueryScope(scope?: QueryScope): NormalizedQueryScope {
  return {
    schoolId: scope?.schoolId?.trim() || "public",
    userId: scope?.userId?.trim() || "anon",
    role: scope?.role?.trim() || "GUEST",
  };
}

export function getScopeIdentityKey(scope?: QueryScope): string {
  const s = normalizeQueryScope(scope);
  return scope?.isImpersonating
    ? `${s.userId}:${s.schoolId}:${s.role}:imp`
    : `${s.userId}:${s.schoolId}:${s.role}`;
}

export function buildScopePrefix(scope?: QueryScope) {
  const s = normalizeQueryScope(scope);
  return scope?.isImpersonating
    ? (["tenant", s.schoolId, "user", s.userId, "role", s.role, "imp"] as const)
    : (["tenant", s.schoolId, "user", s.userId, "role", s.role] as const);
}

/**
 * Centralized tenant- and actor-scoped React Query keys.
 * Every cached query key includes [schoolId, userId, role] so tenant switching,
 * impersonation, or multi-account logins can never serve stale cross-tenant data.
 */
export const queryKeys = {
  parentFeed: (scope: QueryScope | undefined, activeStudentId: string) =>
    [...buildScopePrefix(scope), "parent-feed", activeStudentId || "default"] as const,
  parentBus: (scope: QueryScope | undefined, selectedStudentId?: string | null) =>
    [
      ...buildScopePrefix(scope),
      "parent-bus-tracking",
      selectedStudentId?.trim() || "auto",
    ] as const,
  teacherFeed: (scope: QueryScope | undefined, previewTeacherId?: string | null) =>
    [
      ...buildScopePrefix(scope),
      "teacher-feed",
      previewTeacherId?.trim() || "self",
    ] as const,
} as const;
