"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { auditLogs, reportCardTemplates } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { upsertReportCardTemplateSchema } from "@schoolmitra/validators";

export async function saveReportCardTemplateAction(input: {
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  classCategory: string;
  templateKey:
    | "CBSE_9PT_COSCHOLASTIC"
    | "ICSE_PERCENTAGE_PROJECT"
    | "STATE_MARKS_DIVISION"
    | "IGCSE_GRADES_COURSEWORK"
    | "IB_CRITERION_DP"
    | "PARAKH_HPC"
    | "CUSTOM";
  layoutJson: Record<string, unknown>;
  isDefault: boolean;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = upsertReportCardTemplateSchema.parse(input);

    await withTenant(school.id, async (tx) => {
      if (parsed.isDefault) {
        await tx
          .update(reportCardTemplates)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            and(
              eq(reportCardTemplates.schoolId, school.id),
              eq(reportCardTemplates.board, parsed.board),
              eq(reportCardTemplates.classCategory, parsed.classCategory),
              eq(reportCardTemplates.isDefault, true),
            ),
          );
      }

      const [created] = await tx
        .insert(reportCardTemplates)
        .values({
          schoolId: school.id,
          board: parsed.board,
          classCategory: parsed.classCategory,
          templateKey: parsed.templateKey,
          layoutJson: parsed.layoutJson,
          isDefault: parsed.isDefault,
        })
        .returning();

      await tx.insert(auditLogs).values({
        schoolId: school.id,
        userId: ctx.userId,
        userEmail: ctx.email || "admin@schoolmitra.internal",
        userRole: ctx.role,
        action: "WRITE",
        tableName: "report_card_templates",
        recordId: created?.id || school.id,
        purposeId: "report_card_template_save",
        ipAddress: "0.0.0.0",
        userAgent: "ReportCardTemplatesAction",
        metadata: {
          board: parsed.board,
          classCategory: parsed.classCategory,
          templateKey: parsed.templateKey,
        },
      });
    });

    revalidatePath("/settings/report-cards");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save template",
    };
  }
}
