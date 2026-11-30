export const dynamic = "force-dynamic";

import { withTenant } from "@/db";
import { academicYears, feeInvoices, feeCarryForwards, classes, sections } from "@/db/schema";
import { eq, and, gt, desc, isNull } from "drizzle-orm";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { redirect } from "next/navigation";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { CarryForwardClient } from "./CarryForwardClient";
import { decryptData } from "@/lib/encryption";
import { getCarriedFromYearIdsByStudent } from "@schoolmitra/backend/lib/feeCarryForwardService";

export default async function FeesCarryForwardPage({
  searchParams,
}: {
  searchParams?: { fromYearId?: string };
}) {
  const session = await auth();
  if (!session?.user?.schoolId) redirect("/login");

  const role = session.user.role;
  if (role !== "SUPER_ADMIN" && role !== "SCHOOL_ADMIN") {
    redirect("/school/fees-dashboard");
  }

  const schoolId = session.user.schoolId;

  const { allYears, allClasses, allSections, selectedFromYear, pendingInvoices, carriedFromMap, pastMigrations } =
    await withTenant(schoolId, async (tx) => {
      const years = await tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, schoolId),
        orderBy: [desc(academicYears.startDate)],
      });

      const requestedYear = searchParams?.fromYearId
        ? years.find((y) => y.id === searchParams.fromYearId)
        : undefined;
      const defaultFromYear =
        requestedYear ||
        years.find((y) => !y.isActive) ||
        years.find((y) => y.isActive) ||
        years[0] ||
        null;

      if (!defaultFromYear) {
        return {
          allYears: years,
          allClasses: [],
          allSections: [],
          selectedFromYear: null,
          pendingInvoices: [],
          carriedFromMap: new Map<string, Set<string>>(),
          pastMigrations: [],
        };
      }

      const [classesRows, sectionsRows, invoicesRows, carriedMap, migrations] = await Promise.all([
        tx.query.classes.findMany({ where: eq(classes.schoolId, schoolId) }),
        tx.query.sections.findMany({ where: eq(sections.schoolId, schoolId) }),
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, schoolId),
            eq(feeInvoices.academicYearId, defaultFromYear.id),
            gt(feeInvoices.balanceAmount, "0"),
            isNull(feeInvoices.deletedAt),
          ),
          with: {
            student: true,
          },
        }),
        getCarriedFromYearIdsByStudent(schoolId, tx),
        tx.query.feeCarryForwards.findMany({
          where: eq(feeCarryForwards.schoolId, schoolId),
          with: {
            student: true,
            fromAcademicYear: true,
            toAcademicYear: true,
          },
          orderBy: [desc(feeCarryForwards.createdAt)],
          limit: 25,
        }),
      ]);

      return {
        allYears: years,
        allClasses: classesRows,
        allSections: sectionsRows,
        selectedFromYear: defaultFromYear,
        pendingInvoices: invoicesRows,
        carriedFromMap: carriedMap,
        pastMigrations: migrations,
      };
    });

  if (allYears.length === 0) {
    return (
      <div className="p-8 text-center text-gray-500">
        Please configure at least one academic session before using carry forward.
      </div>
    );
  }

  if (!selectedFromYear) {
    return (
      <div className="p-8 text-center text-gray-500">
        No academic session found.
      </div>
    );
  }

  const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));
  const sectionMap = new Map(allSections.map((s) => [s.id, s.name]));

  // Consolidate balance dues per student (excluding CANCELLED/WAIVED and already-transferred years)
  const studentMap = new Map<
    string,
    {
      studentId: string;
      name: string;
      admissionNumber: string;
      className: string;
      sectionName: string | null;
      pendingDue: number;
    }
  >();

  for (const inv of pendingInvoices) {
    if (!inv.student) continue;
    if (inv.status === "CANCELLED" || inv.status === "WAIVED") continue;
    if (carriedFromMap.get(inv.studentId)?.has(selectedFromYear.id)) continue;

    const existing = studentMap.get(inv.studentId);
    const bal = parseFloat(inv.balanceAmount || "0");
    if (bal <= 0) continue;
    if (existing) {
      existing.pendingDue += bal;
    } else {
      const sFirst = decryptData(inv.student.firstNameEncrypted) || "";
      const sLast = decryptData(inv.student.lastNameEncrypted) || "";
      studentMap.set(inv.studentId, {
        studentId: inv.studentId,
        name: `${sFirst} ${sLast}`.trim() || "Student",
        admissionNumber: inv.student.admissionNumber,
        className: (inv.student.currentClassId && classMap.get(inv.student.currentClassId)) || "N/A",
        sectionName: inv.student.currentSectionId ? (sectionMap.get(inv.student.currentSectionId) ?? null) : null,
        pendingDue: bal,
      });
    }
  }

  const studentsWithDues = Array.from(studentMap.values()).sort(
    (a, b) => b.pendingDue - a.pendingDue
  );

  const formattedPastMigrations = pastMigrations.map((m) => {
    const sFirst = m.student ? decryptData(m.student.firstNameEncrypted) || "" : "";
    const sLast = m.student ? decryptData(m.student.lastNameEncrypted) || "" : "";
    return {
      id: m.id,
      studentName: m.student ? `${sFirst} ${sLast}`.trim() || "Student" : "Unknown Student",
      fromYear: m.fromAcademicYear?.label || "Prior Year",
      toYear: m.toAcademicYear?.label || "Next Year",
      carriedAmount: m.carriedAmount,
      status: m.status,
      appliedAt: m.appliedAt,
    };
  });

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" />

      {/* Header Banner */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#248A3D]/100/10 text-[#248A3D] dark:text-[#30D158] border border-[#248A3D]/20">
            <RefreshCw className="w-3.5 h-3.5" /> End-Of-Year Migration
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Fees Carry Forward Utility
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Roll forward unpaid dues from one academic session into opening balance invoices in the subsequent academic session.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#248A3D] dark:text-[#30D158] dark:text-[#30D158] bg-[#248A3D]/10 dark:bg-[#30D158]/10 px-4 py-2 rounded-xl border border-[#248A3D]/20 dark:border-[#30D158]/20">
          <ShieldCheck className="w-4 h-4 text-[#248A3D] dark:text-[#30D158]" />
          <span>Double-entry verified with audit logging</span>
        </div>
      </div>

      <CarryForwardClient
        academicYears={allYears.map((y) => ({
          id: y.id,
          name: y.label,
          isActive: y.isActive,
        }))}
        initialFromYearId={selectedFromYear.id}
        studentsWithDues={studentsWithDues}
        previousMigrations={formattedPastMigrations}
      />
    </div>
  );
}
