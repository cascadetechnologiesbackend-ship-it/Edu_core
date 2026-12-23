import { z } from "zod";
import { createTRPCRouter, librarianProcedure } from "../trpc";
import {
  getLibrarianDashboardMetricsForActor,
  getLibraryPageDataForActor,
  issueBookForActor,
  registerLibraryMemberForActor,
  returnBookForActor,
  saveBookForActor,
} from "@/lib/library/libraryService";

export const libraryRouter = createTRPCRouter({
  getPageData: librarianProcedure.query(() => getLibraryPageDataForActor()),

  getDashboardMetrics: librarianProcedure.query(() =>
    getLibrarianDashboardMetricsForActor(),
  ),

  saveBook: librarianProcedure
    .input(
      z.object({
        title: z.string().min(1).max(200),
        author: z.string().min(1).max(160),
        publisher: z.string().max(160).nullable().optional(),
        edition: z.string().max(80).nullable().optional(),
        subject: z.string().max(120).nullable().optional(),
        category: z.string().max(120).nullable().optional(),
        rackLocation: z.string().max(80).nullable().optional(),
        copiesCount: z.number().int().min(1).max(500),
      }),
    )
    .mutation(({ input }) => saveBookForActor(input)),

  registerMember: librarianProcedure
    .input(
      z.object({
        memberType: z.enum(["STUDENT", "STAFF"]),
        memberRefId: z.string().uuid(),
        memberCardNumber: z.string().min(1).max(60),
        maxBooksAllowed: z.number().int().min(1).max(20),
        loanPeriodDays: z.number().int().min(1).max(180),
      }),
    )
    .mutation(({ input }) => registerLibraryMemberForActor(input)),

  issueBook: librarianProcedure
    .input(
      z.object({
        barcodeNumber: z.string().min(1).max(80),
        memberCardNumber: z.string().min(1).max(60),
      }),
    )
    .mutation(({ input }) => issueBookForActor(input)),

  returnBook: librarianProcedure
    .input(
      z.object({
        issueId: z.string().uuid(),
        fineAmount: z.number().min(0).max(100000).nullable().optional(),
        condition: z.string().max(60).nullable().optional(),
      }),
    )
    .mutation(({ input }) => returnBookForActor(input)),
});
