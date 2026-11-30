export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getCachedSession } from "@/lib/serverAuth";
import { withTenant } from "@/db";
import { parentFeedCards, students } from "@/db/schema";
import { eq, and, gt, asc, desc, isNull, inArray, sql } from "drizzle-orm";
import { resolveParentWards } from "@/lib/parentEventEngine/resolveParentWards";
import { mergeMultiWardFeeds } from "@schoolmitra/backend/parentEventEngine/deriveParentFeed";
import type { DerivedFeedCard } from "@/lib/parentEventEngine/types";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizePersistedFeedCard(
  row: typeof parentFeedCards.$inferSelect,
  wardName?: string,
): DerivedFeedCard {
  const payloadObj =
    row.payload && typeof row.payload === "object"
      ? (row.payload as Record<string, any>)
      : {};
  return {
    id: row.id,
    studentId: row.studentId,
    cardType: row.cardType as DerivedFeedCard["cardType"],
    tier: row.tier as DerivedFeedCard["tier"],
    priority: row.priority,
    title: row.title as { en: string; hi: string },
    summary: row.summary as { en: string; hi: string },
    payload: payloadObj,
    activatedAt: row.activatedAt,
    expiresAt: row.expiresAt,
    wardName: wardName ?? (typeof payloadObj.wardName === "string" ? payloadObj.wardName : undefined),
    isPinned:
      typeof payloadObj.isPinned === "boolean"
        ? payloadObj.isPinned
        : row.tier === "T1_action_required",
  };
}

export async function GET(req: Request) {
  try {
    const session = await getCachedSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const studentId = searchParams.get("studentId")?.trim() || null;

    if (!studentId || (studentId !== "all" && !UUID_REGEX.test(studentId))) {
      return NextResponse.json(
        { error: "Valid studentId is required" },
        { status: 400 }
      );
    }

    const schoolId = session.user.schoolId;
    if (!schoolId) {
      return NextResponse.json(
        { error: "School context missing" },
        { status: 400 }
      );
    }

    const now = new Date();

    const feedResult = await withTenant(schoolId, async (tx) => {
      if (studentId === "all") {
        if (session.user.role !== "PARENT") {
          return { status: 400 as const, error: "studentId=all is restricted to parent accounts" };
        }
        const wards = await resolveParentWards(
          { role: session.user.role, userId: session.user.id },
          schoolId,
          null,
          tx,
        );
        if (wards.length === 0) {
          return { status: 200 as const, cards: [] as DerivedFeedCard[] };
        }

        const wardIds = wards.map((w) => w.id);
        const wardFirstNameById = new Map(
          wards.map((w) => [w.id, w.fullName.split(" ")[0] || w.firstName || "Child"]),
        );

        const rows = await tx.query.parentFeedCards.findMany({
          where: and(
            inArray(parentFeedCards.studentId, wardIds),
            gt(parentFeedCards.expiresAt, now),
            isNull(parentFeedCards.dismissedAt),
          ),
          orderBy: [
            asc(parentFeedCards.tier),
            desc(parentFeedCards.priority),
            desc(parentFeedCards.activatedAt),
          ],
        });

        const grouped = wards.map((w) => ({
          studentId: w.id,
          wardName: wardFirstNameById.get(w.id),
          cards: rows
            .filter((r) => r.studentId === w.id)
            .map((r) => normalizePersistedFeedCard(r, wardFirstNameById.get(w.id))),
        }));

        return { status: 200 as const, cards: mergeMultiWardFeeds(grouped, now) };
      }

      if (session.user.role === "PARENT") {
        const wards = await resolveParentWards(
          { role: session.user.role, userId: session.user.id },
          schoolId,
          null,
          tx,
        );
        const targetWard = wards.find((w) => w.id === studentId);
        if (!targetWard) {
          const existsInSchool = await tx.query.students.findFirst({
            where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
            columns: { id: true },
          });
          return existsInSchool
            ? { status: 403 as const, error: "Access denied to this student record" }
            : { status: 404 as const, error: "Student not found" };
        }

        const wardName =
          wards.length > 1 ? targetWard.fullName.split(" ")[0] || targetWard.firstName : undefined;

        const rows = await tx.query.parentFeedCards.findMany({
          where: and(
            eq(parentFeedCards.studentId, studentId),
            gt(parentFeedCards.expiresAt, now),
            isNull(parentFeedCards.dismissedAt),
          ),
          orderBy: [
            asc(parentFeedCards.tier),
            desc(parentFeedCards.priority),
            desc(parentFeedCards.activatedAt),
          ],
        });

        return {
          status: 200 as const,
          cards: rows.map((r) => normalizePersistedFeedCard(r, wardName)),
        };
      }

      const student = await tx.query.students.findFirst({
        where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
        columns: { id: true },
      });
      if (!student) {
        return { status: 404 as const, error: "Student not found" };
      }

      const rows = await tx.query.parentFeedCards.findMany({
        where: and(
          eq(parentFeedCards.studentId, studentId),
          gt(parentFeedCards.expiresAt, now),
          isNull(parentFeedCards.dismissedAt),
        ),
        orderBy: [
          asc(parentFeedCards.tier),
          desc(parentFeedCards.priority),
          desc(parentFeedCards.activatedAt),
        ],
      });

      return {
        status: 200 as const,
        cards: rows.map((r) => normalizePersistedFeedCard(r)),
      };
    });

    if (feedResult.status !== 200) {
      return NextResponse.json({ error: feedResult.error }, { status: feedResult.status });
    }

    return NextResponse.json({
      success: true,
      cards: feedResult.cards,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to fetch feed" },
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

    const body = await req.json();
    const { studentId, cardId, cardType } = body;

    if (!studentId) {
      return NextResponse.json({ error: "studentId is required" }, { status: 400 });
    }

    const schoolId = session.user.schoolId;
    if (!schoolId) {
      return NextResponse.json({ error: "School context missing" }, { status: 400 });
    }

    const now = new Date();

    await withTenant(schoolId, async (tx) => {
      const condition = cardType
        ? and(eq(parentFeedCards.studentId, studentId), eq(parentFeedCards.cardType, cardType))
        : and(eq(parentFeedCards.studentId, studentId), eq(parentFeedCards.id, cardId));

      await tx
        .update(parentFeedCards)
        .set({
          dismissedAt: now,
          payload: sql`jsonb_set(COALESCE(${parentFeedCards.payload}, '{}'::jsonb), '{viewedAt}', ${JSON.stringify(now.toISOString())}::jsonb)`,
          updatedAt: now,
        })
        .where(condition);
    });

    return NextResponse.json({ success: true, timestamp: now });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to update card status" },
      { status: 500 }
    );
  }
}
