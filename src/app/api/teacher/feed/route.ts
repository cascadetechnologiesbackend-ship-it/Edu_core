export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getCachedSession } from "@/lib/serverAuth";
import { withTenant } from "@/db";
import { teacherFeedCards, staff } from "@/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { assembleTeacherSnapshot } from "@/lib/teacherEventEngine/snapshotAssembler";
import { deriveTeacherFeed } from "@/lib/teacherEventEngine/deriveTeacherFeed";
import { mergeTeacherFeedWithDbState } from "@/lib/teacherEventEngine/feedPersistence";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  try {
    const session = await getCachedSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const schoolId = session.user.schoolId;
    if (!schoolId) {
      return NextResponse.json(
        { error: "School context missing" },
        { status: 400 }
      );
    }

    const allowed = ["TEACHER", "SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"];
    if (!allowed.includes(session.user.role)) {
      const { persistSecurityAuditEvent } = await import("@/lib/auditLogger");
      await persistSecurityAuditEvent({
        event: "UNAUTHORIZED_API_ACCESS",
        action: "READ",
        tableName: "api",
        recordId: "/api/teacher/feed",
        purposeId: "rbac_security_enforcement",
        userId: session.user.id,
        userEmail: session.user.email,
        userRole: session.user.role,
        schoolId,
        metadata: { endpoint: "/api/teacher/feed", reason: "ROLE_DENIED" },
      });
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const now = new Date();
    const isPreviewRole =
      session.user.role === "SUPER_ADMIN" ||
      session.user.role === "SCHOOL_ADMIN" ||
      session.user.role === "PRINCIPAL";
    const { searchParams } = new URL(req.url);
    const requestedPreviewTeacherId = isPreviewRole
      ? searchParams.get("previewTeacherId")?.trim() || undefined
      : undefined;

    // Assemble snapshot, derive cards, and sync in database inside withTenant
    const result = await withTenant(schoolId, async (tx) => {
      let teacherUserId = session.user.id;
      if (requestedPreviewTeacherId) {
        const previewStaff = await tx.query.staff.findFirst({
          where: and(
            eq(staff.userId, requestedPreviewTeacherId),
            eq(staff.schoolId, schoolId)
          ),
          columns: { userId: true },
        });
        if (previewStaff?.userId) {
          teacherUserId = previewStaff.userId;
        }
      }

      const snapshot = await assembleTeacherSnapshot(schoolId, teacherUserId, now, tx);
      const derivedCards = deriveTeacherFeed(teacherUserId, now, snapshot);

      // Read-only reconciliation: preserve dismissed/viewed state without writing during GET polls
      const existingRows = await tx.query.teacherFeedCards.findMany({
        where: eq(teacherFeedCards.teacherUserId, teacherUserId),
        columns: {
          id: true,
          cardType: true,
          payload: true,
          dismissedAt: true,
        },
      });

      const activeCards = mergeTeacherFeedWithDbState(derivedCards, existingRows);

      return {
        cards: activeCards,
        snapshot,
      };
    });

    return NextResponse.json({
      success: true,
      cards: result.cards,
      snapshot: result.snapshot,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to fetch teacher feed" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const session = await getCachedSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const schoolId = session.user.schoolId;
    if (!schoolId) {
      return NextResponse.json({ error: "School context missing" }, { status: 400 });
    }

    const body = await req.json();
    const { cardId, cardType } = body;

    const now = new Date();
    const teacherUserId = session.user.id;

    await withTenant(schoolId, async (tx) => {
      const condition = cardType
        ? and(eq(teacherFeedCards.teacherUserId, teacherUserId), eq(teacherFeedCards.cardType, cardType))
        : cardId && UUID_REGEX.test(cardId)
          ? and(eq(teacherFeedCards.teacherUserId, teacherUserId), eq(teacherFeedCards.id, cardId))
          : null;

      if (!condition) return;

      await tx
        .update(teacherFeedCards)
        .set({
          dismissedAt: now,
          payload: sql`jsonb_set(COALESCE(${teacherFeedCards.payload}, '{}'::jsonb), '{viewedAt}', ${JSON.stringify(now.toISOString())}::jsonb)`,
          updatedAt: now,
        })
        .where(condition);
    });

    return NextResponse.json({ success: true, timestamp: now });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to dismiss card" },
      { status: 500 }
    );
  }
}
