import crypto from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { withTenant } from "@schoolmitra/database";
import {
  auditLogs,
  bookCopies,
  bookFines,
  bookIssues,
  books,
  libraryMembers,
  staff,
  students,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { decryptData } from "@/lib/encryption";
import { postLibraryFineReceiptVoucher } from "@/lib/erpAccountingPostingService";
import { getLibrarianConsoleMetrics } from "@/lib/roleConsoleEngine";
import { assertQueryBudget } from "@schoolmitra/database";

const LIBRARY_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "LIBRARIAN",
]);

function safeDecrypt(cipher: string | null | undefined, fallback = ""): string {
  if (!cipher) return fallback;
  try {
    return decryptData(cipher) || fallback;
  } catch {
    return fallback || cipher;
  }
}

async function requireLibraryActor() {
  const user = await requireAuth();
  if (!LIBRARY_ROLES.has(user.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Unauthorized: Librarian, Principal, or Admin role required.",
    });
  }
  const school = await requireSchool(user);
  return { user, school };
}

export interface SaveBookInput {
  title: string;
  author: string;
  publisher?: string | null | undefined;
  edition?: string | null | undefined;
  subject?: string | null | undefined;
  category?: string | null | undefined;
  rackLocation?: string | null | undefined;
  copiesCount: number;
}

export interface RegisterLibraryMemberInput {
  memberType: "STUDENT" | "STAFF";
  memberRefId: string;
  memberCardNumber: string;
  maxBooksAllowed: number;
  loanPeriodDays: number;
}

export interface IssueBookInput {
  barcodeNumber: string;
  memberCardNumber: string;
}

export interface ReturnBookInput {
  issueId: string;
  fineAmount?: number | null | undefined;
  condition?: string | null | undefined;
}

export async function getLibraryPageDataForActor() {
  const { user, school } = await requireLibraryActor();

  return await assertQueryBudget(
    () =>
      withTenant(school.id, async (tx) => {
        const [
          booksRaw,
          studentsRaw,
          staffRaw,
          membersRaw,
          issuesRaw,
        ] = await Promise.all([
          tx.query.books.findMany({
            where: and(eq(books.schoolId, school.id), isNull(books.deletedAt)),
            with: {
              copies: {
                where: isNull(bookCopies.deletedAt),
              },
            },
            orderBy: [asc(books.title)],
          }),
          tx.query.students.findMany({
            where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
            limit: 200,
          }),
          tx.query.staff.findMany({
            where: and(eq(staff.schoolId, school.id), eq(staff.isActive, true)),
            limit: 200,
          }),
          tx.query.libraryMembers.findMany({
            where: eq(libraryMembers.schoolId, school.id),
            orderBy: [desc(libraryMembers.createdAt)],
          }),
          tx.query.bookIssues.findMany({
            where: eq(bookIssues.schoolId, school.id),
            with: {
              copy: {
                with: {
                  book: true,
                },
              },
              member: true,
            },
            orderBy: [desc(bookIssues.issuedAt)],
          }),
        ]);

        const studentsList = studentsRaw.map((s) => ({
          id: s.id,
          name: `${safeDecrypt(s.firstNameEncrypted, "Student")} ${safeDecrypt(s.lastNameEncrypted, "")}`.trim(),
        }));
        const staffList = staffRaw.map((s) => ({
          id: s.id,
          name: `${safeDecrypt(s.firstNameEncrypted, "Staff")} ${safeDecrypt(s.lastNameEncrypted, "")}`.trim(),
        }));

        const memberNameMap = new Map<string, string>();
        for (const s of studentsList) memberNameMap.set(s.id, s.name);
        for (const st of staffList) memberNameMap.set(st.id, st.name);

        const membersList = membersRaw.map((m) => ({
          id: m.id,
          memberCardNumber: m.memberCardNumber,
          memberType: m.memberType,
          name: memberNameMap.get(m.memberRefId) || `Member #${m.memberCardNumber}`,
          maxBooksAllowed: m.maxBooksAllowed,
          loanPeriodDays: m.loanPeriodDays,
        }));

        const booksList = booksRaw.map((b) => ({
          id: b.id,
          title: b.title,
          author: b.author,
          publisher: b.publisher,
          edition: b.edition,
          subject: b.subject,
          category: b.category,
          rackLocation: b.rackLocation,
          totalCopies: b.totalCopies,
          availableCopies: b.availableCopies,
          copies: (b.copies || []).map((c) => ({
            id: c.id,
            barcodeNumber: c.barcodeNumber,
            isAvailable: c.isAvailable,
            condition: c.condition,
          })),
        }));

        const finesRaw = await tx
          .select({
            id: bookFines.id,
            bookIssueId: bookFines.bookIssueId,
            fineAmount: bookFines.fineAmount,
            isPaid: bookFines.isPaid,
          })
          .from(bookFines)
          .where(eq(bookFines.schoolId, school.id));
        const fineByIssueId = new Map<
          string,
          { id: string; fineAmount: string; isPaid: boolean }
        >();
        for (const f of finesRaw) {
          fineByIssueId.set(f.bookIssueId, {
            id: f.id,
            fineAmount: String(f.fineAmount),
            isPaid: Boolean(f.isPaid),
          });
        }

        const issuesList = issuesRaw.map((i) => {
          const fine = fineByIssueId.get(i.id);
          return {
            id: i.id,
            barcodeNumber: i.copy?.barcodeNumber || "-",
            title: i.copy?.book?.title || "Unknown Title",
            memberCardNumber: i.member?.memberCardNumber || "-",
            memberName: i.member?.memberRefId
              ? memberNameMap.get(i.member.memberRefId) ||
                `Card ${i.member.memberCardNumber}`
              : "Unknown Member",
            issuedAt: i.issuedAt.toISOString(),
            dueDate: i.dueDate.toISOString(),
            returnedAt: i.returnedAt ? i.returnedAt.toISOString() : null,
            status: i.status,
            fineId: fine?.id ?? null,
            fineAmount: fine?.fineAmount ?? null,
            finePaid: fine?.isPaid ?? null,
          };
        });

        return {
          booksList,
          membersList,
          issuesList,
          studentsList,
          staffList,
          role: user.role,
          userId: user.userId,
        };
      }),
    { maxQueries: 10, label: "Library Management" },
  );
}

export async function saveBookForActor(data: SaveBookInput): Promise<{
  success: boolean;
  bookId?: string;
  message?: string;
}> {
  const { user, school } = await requireLibraryActor();

  const title = (data.title || "").trim();
  const author = (data.author || "").trim();
  const copiesCount = Math.max(1, Math.min(500, Math.floor(data.copiesCount || 1)));

  if (!title || !author) {
    return { success: false, message: "Book title and author are required." };
  }

  return await withTenant(school.id, async (tx) => {
    const [newBook] = await tx
      .insert(books)
      .values({
        schoolId: school.id,
        title,
        author,
        publisher: data.publisher?.trim() || null,
        edition: data.edition?.trim() || null,
        subject: data.subject?.trim() || null,
        category: data.category?.trim() || null,
        rackLocation: data.rackLocation?.trim() || null,
        totalCopies: copiesCount,
        availableCopies: copiesCount,
        isActive: true,
      })
      .returning();

    if (!newBook) {
      return { success: false, message: "Failed to save book catalog record." };
    }

    const prefix = `BC-${Date.now().toString().slice(-6)}-${crypto
      .randomBytes(2)
      .toString("hex")
      .toUpperCase()}`;

    await tx.insert(bookCopies).values(
      Array.from({ length: copiesCount }, (_, idx) => ({
        bookId: newBook.id,
        schoolId: school.id,
        barcodeNumber: `${prefix}-${idx + 1}`,
        condition: "GOOD",
        isAvailable: true,
      })),
    );

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "books",
      recordId: newBook.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { title, author, copiesCount },
    });

    return { success: true, bookId: newBook.id };
  });
}

export async function registerLibraryMemberForActor(
  data: RegisterLibraryMemberInput,
): Promise<{ success: boolean; memberId?: string; message?: string }> {
  const { user, school } = await requireLibraryActor();

  const cardNumber = (data.memberCardNumber || "").trim();
  if (!cardNumber || !data.memberRefId) {
    return {
      success: false,
      message: "Member selection and library card number are required.",
    };
  }

  return await withTenant(school.id, async (tx) => {
    if (data.memberType === "STUDENT") {
      const student = await tx.query.students.findFirst({
        where: and(eq(students.id, data.memberRefId), eq(students.schoolId, school.id)),
        columns: { id: true },
      });
      if (!student) {
        return { success: false, message: "Student not found in this school." };
      }
    } else {
      const staffRow = await tx.query.staff.findFirst({
        where: and(eq(staff.id, data.memberRefId), eq(staff.schoolId, school.id)),
        columns: { id: true },
      });
      if (!staffRow) {
        return { success: false, message: "Staff member not found in this school." };
      }
    }

    const existingCard = await tx.query.libraryMembers.findFirst({
      where: and(
        eq(libraryMembers.schoolId, school.id),
        eq(libraryMembers.memberCardNumber, cardNumber),
      ),
      columns: { id: true },
    });
    if (existingCard) {
      return { success: false, message: `Library card ${cardNumber} is already registered.` };
    }

    const existingPerson = await tx.query.libraryMembers.findFirst({
      where: and(
        eq(libraryMembers.schoolId, school.id),
        eq(libraryMembers.memberRefId, data.memberRefId),
        eq(libraryMembers.memberType, data.memberType),
      ),
      columns: { id: true },
    });
    if (existingPerson) {
      return { success: false, message: "This person is already registered as a library member." };
    }

    const [created] = await tx
      .insert(libraryMembers)
      .values({
        schoolId: school.id,
        memberType: data.memberType,
        memberRefId: data.memberRefId,
        memberCardNumber: cardNumber,
        maxBooksAllowed: Math.max(1, Math.min(20, Math.floor(data.maxBooksAllowed || 2))),
        loanPeriodDays: Math.max(1, Math.min(180, Math.floor(data.loanPeriodDays || 14))),
        isActive: true,
      })
      .returning();

    if (!created) {
      return { success: false, message: "Failed to register library member." };
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "library_members",
      recordId: created.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        memberType: data.memberType,
        memberCardNumber: cardNumber,
      },
    });

    return { success: true, memberId: created.id };
  });
}

export async function issueBookForActor(data: IssueBookInput): Promise<{
  success: boolean;
  issueId?: string;
  message?: string;
}> {
  const { user, school } = await requireLibraryActor();

  const barcode = (data.barcodeNumber || "").trim();
  const cardNumber = (data.memberCardNumber || "").trim();
  if (!barcode || !cardNumber) {
    return {
      success: false,
      message: "Barcode number and member card number are required.",
    };
  }

  return await withTenant(school.id, async (tx) => {
    const [copy, member] = await Promise.all([
      tx.query.bookCopies.findFirst({
        where: and(
          eq(bookCopies.schoolId, school.id),
          eq(bookCopies.barcodeNumber, barcode),
          isNull(bookCopies.deletedAt),
        ),
      }),
      tx.query.libraryMembers.findFirst({
        where: and(
          eq(libraryMembers.schoolId, school.id),
          eq(libraryMembers.memberCardNumber, cardNumber),
        ),
      }),
    ]);

    if (!copy) {
      return { success: false, message: `Book copy barcode '${barcode}' not found.` };
    }
    if (!copy.isAvailable) {
      return { success: false, message: "This book copy is currently checked out." };
    }
    if (!member) {
      return { success: false, message: `Library card '${cardNumber}' not found.` };
    }
    if (!member.isActive) {
      return { success: false, message: "This library membership is inactive." };
    }

    const activeIssues = await tx.query.bookIssues.findMany({
      where: and(
        eq(bookIssues.schoolId, school.id),
        eq(bookIssues.libraryMemberId, member.id),
        isNull(bookIssues.returnedAt),
      ),
      columns: { id: true },
    });

    if (activeIssues.length >= member.maxBooksAllowed) {
      return {
        success: false,
        message: `Member has reached the maximum limit of ${member.maxBooksAllowed} active books.`,
      };
    }

    const [claimedCopy] = await tx
      .update(bookCopies)
      .set({ isAvailable: false, updatedAt: new Date() })
      .where(
        and(
          eq(bookCopies.id, copy.id),
          eq(bookCopies.schoolId, school.id),
          eq(bookCopies.isAvailable, true),
        ),
      )
      .returning();

    if (!claimedCopy) {
      return {
        success: false,
        message: "Book copy was checked out concurrently. Please retry.",
      };
    }

    const [updatedBook] = await tx
      .update(books)
      .set({
        availableCopies: sql`GREATEST(0, ${books.availableCopies} - 1)`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(books.id, copy.bookId),
          eq(books.schoolId, school.id),
          gte(books.availableCopies, 1),
        ),
      )
      .returning({ id: books.id });

    if (!updatedBook) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "No available book inventory remaining for this title.",
      });
    }

    const now = new Date();
    const dueDate = new Date(now.getTime() + member.loanPeriodDays * 86_400_000);

    const [issue] = await tx
      .insert(bookIssues)
      .values({
        schoolId: school.id,
        bookCopyId: copy.id,
        libraryMemberId: member.id,
        issuedAt: now,
        dueDate,
        status: "ISSUED",
      })
      .returning();

    if (!issue) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to record book issue.",
      });
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "book_issues",
      recordId: issue.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        barcodeNumber: barcode,
        memberCardNumber: cardNumber,
        dueDate: dueDate.toISOString(),
      },
    });

    return { success: true, issueId: issue.id };
  });
}

export async function returnBookForActor(data: ReturnBookInput): Promise<{
  success: boolean;
  message?: string;
}> {
  const { user, school } = await requireLibraryActor();

  return await withTenant(school.id, async (tx) => {
    const existing = await tx.query.bookIssues.findFirst({
      where: and(eq(bookIssues.id, data.issueId), eq(bookIssues.schoolId, school.id)),
      with: { copy: true },
    });

    if (!existing) {
      return { success: false, message: "Book issue record not found in this school." };
    }
    if (existing.returnedAt) {
      return { success: false, message: "This book issue has already been returned." };
    }

    const now = new Date();
    const [closedIssue] = await tx
      .update(bookIssues)
      .set({
        returnedAt: now,
        status: "RETURNED",
        updatedAt: now,
      })
      .where(
        and(
          eq(bookIssues.id, data.issueId),
          eq(bookIssues.schoolId, school.id),
          isNull(bookIssues.returnedAt),
        ),
      )
      .returning();

    if (!closedIssue) {
      return { success: false, message: "This book issue was already returned." };
    }

    await tx
      .update(bookCopies)
      .set({
        isAvailable: true,
        condition: (data.condition || existing.copy?.condition || "GOOD").trim(),
        updatedAt: now,
      })
      .where(
        and(
          eq(bookCopies.id, existing.bookCopyId),
          eq(bookCopies.schoolId, school.id),
        ),
      );

    if (existing.copy?.bookId) {
      await tx
        .update(books)
        .set({
          availableCopies: sql`LEAST(${books.totalCopies}, ${books.availableCopies} + 1)`,
          updatedAt: now,
        })
        .where(
          and(eq(books.id, existing.copy.bookId), eq(books.schoolId, school.id)),
        );
    }

    const fineAmountNum = Number(data.fineAmount ?? 0);
    if (Number.isFinite(fineAmountNum) && fineAmountNum > 0) {
      const overdueDays = Math.max(
        1,
        Math.ceil((now.getTime() - existing.dueDate.getTime()) / 86_400_000),
      );
      const [fine] = await tx
        .insert(bookFines)
        .values({
          schoolId: school.id,
          bookIssueId: existing.id,
          overdueDays,
          fineAmount: fineAmountNum.toFixed(2),
          isPaid: true,
          paidAt: now,
        })
        .returning();

      if (fine) {
        await postLibraryFineReceiptVoucher(
          school.id,
          {
            fineId: fine.id,
            issueId: existing.id,
            amount: fineAmountNum.toFixed(2),
          },
          user.userId,
          tx,
        );
      }
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "book_issues",
      recordId: existing.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        status: "RETURNED",
        fineAmount: fineAmountNum > 0 ? fineAmountNum : 0,
        condition: data.condition || "GOOD",
      },
    });

    return { success: true };
  });
}

export async function getLibrarianDashboardMetricsForActor() {
  const { user } = await requireLibraryActor();
  const school = await requireSchool(user);

  const metrics = await assertQueryBudget(
    () => getLibrarianConsoleMetrics(school.id),
    { maxQueries: 10, label: "Librarian Console" },
  );

  return {
    schoolName: school.name,
    metrics,
  };
}

export async function updateBookForActor(data: {
  bookId: string;
  title?: string | undefined;
  author?: string | undefined;
  publisher?: string | null | undefined;
  edition?: string | null | undefined;
  subject?: string | null | undefined;
  category?: string | null | undefined;
  rackLocation?: string | null | undefined;
}) {
  const { user, school } = await requireLibraryActor();

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select()
      .from(books)
      .where(and(eq(books.id, data.bookId), eq(books.schoolId, school.id)))
      .limit(1);
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Book not found in this school." });
    }

    const patch: Record<string, any> = { updatedAt: new Date() };
    if (data.title !== undefined) patch.title = data.title.trim();
    if (data.author !== undefined) patch.author = data.author.trim();
    if (data.publisher !== undefined) patch.publisher = data.publisher?.trim() || null;
    if (data.edition !== undefined) patch.edition = data.edition?.trim() || null;
    if (data.subject !== undefined) patch.subject = data.subject?.trim() || null;
    if (data.category !== undefined) patch.category = data.category?.trim() || null;
    if (data.rackLocation !== undefined) patch.rackLocation = data.rackLocation?.trim() || null;

    const [updated] = await tx
      .update(books)
      .set(patch)
      .where(and(eq(books.id, data.bookId), eq(books.schoolId, school.id)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "books",
      recordId: data.bookId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { action: "UPDATE_BOOK", fields: Object.keys(patch) },
    });

    return { success: true, book: updated };
  });
}

export async function deleteBookForActor(bookId: string) {
  const { user, school } = await requireLibraryActor();

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.schoolId, school.id)))
      .limit(1);
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Book not found in this school." });
    }

    const activeCopies = await tx
      .select({ id: bookCopies.id })
      .from(bookCopies)
      .where(and(eq(bookCopies.schoolId, school.id), eq(bookCopies.bookId, bookId)));

    if (activeCopies.length > 0) {
      const copyIds = activeCopies.map((c) => c.id);
      const activeIssue = await tx
        .select({ id: bookIssues.id })
        .from(bookIssues)
        .where(
          and(
            eq(bookIssues.schoolId, school.id),
            eq(bookIssues.status, "ISSUED"),
            inArray(bookIssues.bookCopyId, copyIds),
          ),
        )
        .limit(1);

      if (activeIssue.length > 0) {
        return {
          success: false,
          message: "Cannot delete book while copies are currently issued.",
        };
      }
    }

    await tx
      .update(books)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(books.id, bookId), eq(books.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "DELETE",
      tableName: "books",
      recordId: bookId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { action: "ARCHIVE_BOOK", title: existing.title },
    });

    return { success: true };
  });
}

export async function updateMemberForActor(data: {
  memberId: string;
  maxBooksAllowed?: number | undefined;
  loanPeriodDays?: number | undefined;
  isActive?: boolean | undefined;
}) {
  const { user, school } = await requireLibraryActor();

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select()
      .from(libraryMembers)
      .where(and(eq(libraryMembers.id, data.memberId), eq(libraryMembers.schoolId, school.id)))
      .limit(1);
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Library member not found." });
    }

    const patch: Record<string, any> = { updatedAt: new Date() };
    if (data.maxBooksAllowed !== undefined) patch.maxBooksAllowed = data.maxBooksAllowed;
    if (data.loanPeriodDays !== undefined) patch.loanPeriodDays = data.loanPeriodDays;
    if (data.isActive !== undefined) patch.isActive = data.isActive;

    const [updated] = await tx
      .update(libraryMembers)
      .set(patch)
      .where(and(eq(libraryMembers.id, data.memberId), eq(libraryMembers.schoolId, school.id)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "library_members",
      recordId: data.memberId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { action: "UPDATE_MEMBER", fields: Object.keys(patch) },
    });

    return { success: true, member: updated };
  });
}

export async function settleFineForActor(data: {
  fineId: string;
  settlementType: "COLLECTED" | "WAIVED";
  reason?: string | undefined;
}) {
  const { user, school } = await requireLibraryActor();

  if (data.settlementType === "WAIVED" && !data.reason?.trim()) {
    return { success: false, message: "A reason is required to waive a library fine." };
  }

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select()
      .from(bookFines)
      .where(and(eq(bookFines.id, data.fineId), eq(bookFines.schoolId, school.id)))
      .limit(1);
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Library fine not found in this school." });
    }
    if (existing.isPaid) {
      return { success: false, message: "This fine has already been settled." };
    }

    const now = new Date();
    const [updated] = await tx
      .update(bookFines)
      .set({
        isPaid: true,
        paidAt: now,
        updatedAt: now,
      })
      .where(and(eq(bookFines.id, data.fineId), eq(bookFines.schoolId, school.id)))
      .returning();

    if (data.settlementType === "COLLECTED" && updated) {
      await postLibraryFineReceiptVoucher(
        school.id,
        {
          fineId: updated.id,
          issueId: updated.bookIssueId,
          amount: String(updated.fineAmount),
        },
        user.userId,
        tx,
      );
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "library_fines",
      recordId: data.fineId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        action: data.settlementType === "COLLECTED" ? "COLLECT_FINE" : "WAIVE_FINE",
        amount: String(existing.fineAmount),
        reason: data.reason?.trim() || null,
      },
    });

    return { success: true, fine: updated };
  });
}
