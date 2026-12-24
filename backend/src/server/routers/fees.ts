import { z } from "zod";
import {
  createTRPCRouter,
  accountantProcedure,
  adminProcedure,
  principalProcedure,
  protectedProcedure,
} from "../trpc";
import {
  createConcessionRequestSchema,
  createInstallmentPlanSchema,
  decideConcessionSchema,
  decideInstallmentPlanSchema,
  lateFeePolicySchema,
} from "@schoolmitra/validators";
import {
  allocateStudentConcessionForActor,
  approveStudentConcessionForActor,
  assignFeeStructureForActor,
  cloneCohortFeeStructuresForActor,
  createFeeDiscountForActor,
  createFeeGroupForActor,
  createFeeHeadForActor,
  createLegacyFeeConcessionForActor,
  deleteFeeGroupForActor,
  deleteFeeHeadForActor,
  getAssignFeesPageDataForActor,
  getFeeGroupsPageDataForActor,
  getFeesDiscountPageDataForActor,
  getFeeStructuresPageDataForActor,
  getFeeTypesPageDataForActor,
  getLateFeePolicyPageDataForActor,
  getStaffWardConcessionSuggestionsForActor,
  saveFeeHeadForActor,
  savePricingMatrixForActor,
  seedStarterPackFeeHeadsForActor,
  toggleFeeDiscountForActor,
  toggleFeeHeadStatusForActor,
  updateLateFeePolicyForActor,
} from "@/lib/fees/feesCatalogService";
import {
  clearChallanForActor,
  createDueSlipBatchForActor,
  generateChallanForActor,
  getCollectFeesPageDataForActor,
  getDueSlipHistoryPageDataForActor,
  getFeeChallansPageDataForActor,
  getGenerateDueSlipPageDataForActor,
  getStudentFeeCardForActor,
  getStudentInvoicesForActor,
  processCounterCollectionForActor,
  processManualPaymentForActor,
  searchStudentsForFeesForActor,
  sendDueReminderForActor,
  triggerFeeRemindersForActor,
} from "@/lib/fees/feeCollectionService";
import {
  answerAdminFeeQueryForActor,
  approveFeeRefundForActor,
  cancelTransactionForActor,
  createInstallmentPlanForActor,
  decideConcessionForActor,
  decideInstallmentPlanForActor,
  escalateAdminFeeQueryForActor,
  getAdminFeeQueriesForActor,
  getConcessionApprovalsPageDataForActor,
  getDefaulterListPageDataForActor,
  getDueFeesPageDataForActor,
  getFeeAuditPageDataForActor,
  getFeeRefundsPageDataForActor,
  getFeeReportsPageDataForActor,
  getFeesCarryForwardPageDataForActor,
  getFeesDashboardPageDataForActor,
  getInstallmentPlansPageDataForActor,
  getOnlinePaymentsPageDataForActor,
  getTransactionsPageDataForActor,
  processFeeRefundForActor,
  processFeesCarryForwardForActor,
  reconcileOnlinePaymentForActor,
  rejectFeeRefundForActor,
  requestConcessionForActor,
  requestFeeRefundForActor,
  reverseOnlinePaymentForActor,
  searchPaidPaymentsForRefundForActor,
  settleRteClaimFromApprovalsForActor,
  syncGatewayOrderStatusForActor,
  toggleAcademicYearFiscalLockForActor,
} from "@/lib/fees/feesOperationsService";

export const feesRouter = createTRPCRouter({
  // ─── Catalog, Fee Heads, Structures, Discounts, Late Policy ────────────────
  getFeeTypesPage: accountantProcedure.query(() => getFeeTypesPageDataForActor()),

  createFeeHead: adminProcedure
    .input(
      z.object({
        name: z.string(),
        code: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
        category: z.string().optional(),
        headType: z.string().optional(),
        priority: z.union([z.number(), z.string()]).optional(),
        discountEligible: z.boolean().optional(),
        lateFineEligible: z.boolean().optional(),
        isRefundable: z.boolean().optional(),
        isTaxable: z.boolean().optional(),
        gstPercentage: z.string().optional(),
      }),
    )
    .mutation(({ input }) => createFeeHeadForActor(input)),

  toggleFeeHeadStatus: adminProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ input }) => toggleFeeHeadStatusForActor(input.id)),

  getFeeStructuresPage: accountantProcedure.query(() =>
    getFeeStructuresPageDataForActor(),
  ),

  seedStarterPackFeeHeads: accountantProcedure.mutation(() =>
    seedStarterPackFeeHeadsForActor(),
  ),

  saveFeeHead: accountantProcedure
    .input(
      z.object({
        id: z.string().optional(),
        name: z.string(),
        code: z.string(),
        priority: z.number(),
        description: z.string().optional(),
        category: z.enum(["RECURRING", "ONE_TIME", "REFUNDABLE"]),
        headType: z.string().default("MISCELLANEOUS"),
        discountEligible: z.boolean(),
        lateFineEligible: z.boolean(),
        isRefundable: z.boolean(),
        isTaxable: z.boolean().optional(),
        gstPercentage: z.string().optional(),
        prorationMode: z.enum(["NONE", "MONTHLY", "TERMWISE", "FULL_YEAR"]).optional(),
      }),
    )
    .mutation(({ input }) => saveFeeHeadForActor(input)),

  deleteFeeHead: accountantProcedure
    .input(z.object({ headId: z.string() }))
    .mutation(({ input }) => deleteFeeHeadForActor(input.headId)),

  savePricingMatrix: accountantProcedure
    .input(
      z.object({
        academicYearId: z.string(),
        entries: z.array(
          z.object({
            classId: z.string(),
            feeHeadId: z.string(),
            term: z.enum(["ANNUAL", "MONTHLY", "QUARTERLY", "HALF_YEARLY", "ONE_TIME"]),
            amount: z.string(),
            dueDate: z.string(),
          }),
        ),
      }),
    )
    .mutation(({ input }) => savePricingMatrixForActor(input)),

  cloneCohortFeeStructures: accountantProcedure
    .input(
      z.object({
        sourceYearId: z.string(),
        targetYearId: z.string(),
        percentageUplift: z.number(),
      }),
    )
    .mutation(({ input }) => cloneCohortFeeStructuresForActor(input)),

  getAssignFeesPage: accountantProcedure.query(() =>
    getAssignFeesPageDataForActor(),
  ),

  assignFeeStructure: adminProcedure
    .input(
      z.object({
        academicYearId: z.string(),
        classId: z.string(),
        feeHeadId: z.string(),
        term: z.string().optional(),
        amount: z.union([z.string(), z.number()]),
        dueDate: z.string(),
        lateFeeAmount: z.union([z.string(), z.number()]).optional(),
        autoGenerateInvoices: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => assignFeeStructureForActor(input)),

  getFeeGroupsPage: accountantProcedure.query(() => getFeeGroupsPageDataForActor()),

  createFeeGroup: adminProcedure
    .input(
      z.object({
        name: z.string(),
        description: z.string().nullable().optional(),
        academicYearId: z.string(),
        feeHeadIds: z.array(z.string()).optional(),
      }),
    )
    .mutation(({ input }) => createFeeGroupForActor(input)),

  deleteFeeGroup: adminProcedure
    .input(z.object({ groupId: z.string() }))
    .mutation(({ input }) => deleteFeeGroupForActor(input.groupId)),

  getFeesDiscountPage: accountantProcedure.query(() =>
    getFeesDiscountPageDataForActor(),
  ),

  createFeeDiscount: accountantProcedure
    .input(
      z.object({
        name: z.string(),
        code: z.string().nullable().optional(),
        discountType: z.string().optional(),
        discountValue: z.union([z.string(), z.number()]),
        appliesToFeeHeadId: z.string().nullable().optional(),
        requiresApproval: z.boolean().optional(),
        description: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => createFeeDiscountForActor(input)),

  toggleFeeDiscount: accountantProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ input }) => toggleFeeDiscountForActor(input.id)),

  allocateStudentConcession: accountantProcedure
    .input(
      z.object({
        studentId: z.string(),
        academicYearId: z.string(),
        concessionType: z.enum([
          "STAFF_WARD",
          "SIBLING",
          "RTE_FREE",
          "MERIT_SCHOLARSHIP",
          "CUSTOM",
          "MANAGEMENT_QUOTA",
        ]),
        concessionName: z.string(),
        appliesTo: z.string().optional(),
        discountPercentage: z.number().nullable().optional(),
        discountAmount: z.number().nullable().optional(),
      }),
    )
    .mutation(({ input }) => allocateStudentConcessionForActor(input)),

  approveStudentConcession: adminProcedure
    .input(z.object({ concessionId: z.string() }))
    .mutation(({ input }) => approveStudentConcessionForActor(input.concessionId)),

  getStaffWardConcessionSuggestions: adminProcedure.query(() =>
    getStaffWardConcessionSuggestionsForActor(),
  ),

  createLegacyFeeConcession: accountantProcedure
    .input(
      z.object({
        academicYearId: z.string(),
        studentId: z.string(),
        concessionType: z.string(),
        concessionName: z.string(),
        appliesTo: z.string().optional(),
        discountPercentage: z.union([z.string(), z.number()]).nullable().optional(),
        discountAmount: z.union([z.string(), z.number()]).nullable().optional(),
      }),
    )
    .mutation(({ input }) => createLegacyFeeConcessionForActor(input)),

  getLateFeePolicyPage: accountantProcedure.query(() =>
    getLateFeePolicyPageDataForActor(),
  ),

  updateLateFeePolicy: accountantProcedure
    .input(lateFeePolicySchema)
    .mutation(({ input }) => updateLateFeePolicyForActor(input)),

  // ─── Collection, Counter POS, Challans, Due Slips ──────────────────────────
  getCollectFeesPage: accountantProcedure.query(() =>
    getCollectFeesPageDataForActor(),
  ),

  searchStudentsForFees: accountantProcedure
    .input(
      z
        .object({
          query: z.string().optional(),
          offset: z.number().optional(),
          limit: z.number().optional(),
        })
        .optional(),
    )
    .query(({ input }) =>
      searchStudentsForFeesForActor(input?.query, {
        offset: input?.offset,
        limit: input?.limit,
      }),
    ),

  getStudentFeeCard: accountantProcedure
    .input(z.object({ studentId: z.string() }))
    .query(({ input }) => getStudentFeeCardForActor(input.studentId)),

  getStudentInvoices: accountantProcedure
    .input(z.object({ studentId: z.string() }))
    .query(({ input }) => getStudentInvoicesForActor(input.studentId)),

  processCounterCollection: accountantProcedure
    .input(
      z.object({
        studentId: z.string(),
        items: z.array(
          z.object({
            invoiceId: z.string(),
            amountPaid: z.number(),
            discountAdjustment: z.number().optional(),
            lateFeeAdjustment: z.number().optional(),
          }),
        ),
        paymentMethod: z.enum([
          "CASH",
          "UPI",
          "CHEQUE",
          "DD",
          "NEFT",
          "RTGS",
          "ONLINE",
        ]),
        bankAccountId: z.string().nullable().optional(),
        transactionReference: z.string().nullable().optional(),
        remarks: z.string().nullable().optional(),
        idempotencyKey: z.string().optional(),
        chequeDate: z.string().nullable().optional(),
        drawnOnBank: z.string().nullable().optional(),
        isPostDated: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => processCounterCollectionForActor(input)),

  processManualPayment: accountantProcedure
    .input(
      z.object({
        invoiceId: z.string(),
        amountPaid: z.union([z.number(), z.string()]),
        paymentMethod: z.string(),
        transactionReference: z.string().nullable().optional(),
        remarks: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => processManualPaymentForActor(input)),

  getFeeChallansPage: accountantProcedure.query(() =>
    getFeeChallansPageDataForActor(),
  ),

  generateChallan: accountantProcedure
    .input(z.object({ invoiceId: z.string(), dueDate: z.string() }))
    .mutation(({ input }) => generateChallanForActor(input)),

  clearChallan: accountantProcedure
    .input(
      z.object({
        challanId: z.string(),
        referenceNumber: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => clearChallanForActor(input)),

  getGenerateDueSlipPage: accountantProcedure.query(() =>
    getGenerateDueSlipPageDataForActor(),
  ),

  createDueSlipBatch: accountantProcedure
    .input(
      z.object({
        classId: z.string().nullable().optional(),
        academicYearId: z.string(),
      }),
    )
    .mutation(({ input }) => createDueSlipBatchForActor(input)),

  getDueSlipHistoryPage: accountantProcedure.query(() =>
    getDueSlipHistoryPageDataForActor(),
  ),

  sendDueReminder: accountantProcedure
    .input(z.object({ invoiceId: z.string() }))
    .mutation(({ input }) => sendDueReminderForActor(input.invoiceId)),

  triggerFeeReminders: accountantProcedure.mutation(() =>
    triggerFeeRemindersForActor(),
  ),

  // ─── Dashboards, Dues, Transactions, Refunds, Online Reconciliation ───────
  getFeesDashboardPage: accountantProcedure
    .input(z.object({ ayId: z.string().optional() }).optional())
    .query(({ input }) => getFeesDashboardPageDataForActor(input?.ayId)),

  toggleAcademicYearFiscalLock: protectedProcedure
    .input(
      z.object({
        academicYearId: z.string(),
        isLocked: z.boolean(),
        reason: z.string(),
      }),
    )
    .mutation(({ input }) => toggleAcademicYearFiscalLockForActor(input)),

  getDueFeesPage: accountantProcedure
    .input(
      z
        .object({
          ayId: z.string().optional(),
          classId: z.string().optional(),
          sectionId: z.string().optional(),
          feeHeadId: z.string().optional(),
          term: z.string().optional(),
          status: z.string().optional(),
          dueDateFrom: z.string().optional(),
          dueDateTo: z.string().optional(),
          minDue: z.string().optional(),
          maxDue: z.string().optional(),
          bracket: z.string().optional(),
          q: z.string().optional(),
          cursor: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getDueFeesPageDataForActor(input || {})),

  getDefaulterListPage: accountantProcedure
    .input(z.object({ classId: z.string().optional() }).optional())
    .query(({ input }) => getDefaulterListPageDataForActor(input?.classId)),

  getTransactionsPage: accountantProcedure
    .input(
      z
        .object({
          method: z.string().optional(),
          q: z.string().optional(),
          cursor: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getTransactionsPageDataForActor(input || {})),

  cancelTransaction: adminProcedure
    .input(z.object({ paymentId: z.string(), reason: z.string() }))
    .mutation(({ input }) => cancelTransactionForActor(input)),

  getFeeAuditPage: adminProcedure
    .input(
      z
        .object({
          action: z.string().optional(),
          entityType: z.string().optional(),
          q: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getFeeAuditPageDataForActor(input)),

  getFeeReportsPage: accountantProcedure.query(() =>
    getFeeReportsPageDataForActor(),
  ),

  getConcessionApprovalsPage: accountantProcedure.query(() =>
    getConcessionApprovalsPageDataForActor(),
  ),

  requestConcession: accountantProcedure
    .input(createConcessionRequestSchema)
    .mutation(({ input }) => requestConcessionForActor(input)),

  decideConcession: principalProcedure
    .input(decideConcessionSchema)
    .mutation(({ input }) => decideConcessionForActor(input)),

  settleRteClaimFromApprovals: accountantProcedure
    .input(
      z.object({
        claimId: z.string(),
        receivedAmount: z.number(),
        bankAccountId: z.string().nullable().optional(),
        referenceNumber: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => settleRteClaimFromApprovalsForActor(input)),

  getInstallmentPlansPage: accountantProcedure.query(() =>
    getInstallmentPlansPageDataForActor(),
  ),

  createInstallmentPlan: accountantProcedure
    .input(createInstallmentPlanSchema)
    .mutation(({ input }) => createInstallmentPlanForActor(input)),

  decideInstallmentPlan: principalProcedure
    .input(decideInstallmentPlanSchema)
    .mutation(({ input }) => decideInstallmentPlanForActor(input)),

  getFeesCarryForwardPage: adminProcedure
    .input(z.object({ fromYearId: z.string().optional() }).optional())
    .query(({ input }) => getFeesCarryForwardPageDataForActor(input?.fromYearId)),

  processFeesCarryForward: adminProcedure
    .input(
      z.object({
        fromAcademicYearId: z.string(),
        toAcademicYearId: z.string(),
        studentIds: z.array(z.string()),
      }),
    )
    .mutation(({ input }) => processFeesCarryForwardForActor(input)),

  getAdminFeeQueries: accountantProcedure
    .input(
      z
        .object({
          filter: z
            .enum(["ALL", "OPEN", "ANSWERED", "RESOLVED", "ESCALATED", "SLA_BREACHED"])
            .optional(),
        })
        .optional(),
    )
    .query(({ input }) => getAdminFeeQueriesForActor(input?.filter || "ALL")),

  answerAdminFeeQuery: accountantProcedure
    .input(z.object({ queryId: z.string(), answer: z.string() }))
    .mutation(({ input }) => answerAdminFeeQueryForActor(input)),

  escalateAdminFeeQuery: accountantProcedure
    .input(z.object({ queryId: z.string(), note: z.string().optional() }))
    .mutation(({ input }) => escalateAdminFeeQueryForActor(input)),

  getFeeRefundsPage: accountantProcedure.query(() =>
    getFeeRefundsPageDataForActor(),
  ),

  searchPaidPaymentsForRefund: accountantProcedure
    .input(z.object({ query: z.string().optional() }).optional())
    .query(({ input }) => searchPaidPaymentsForRefundForActor(input?.query)),

  requestFeeRefund: accountantProcedure
    .input(
      z.object({
        feePaymentId: z.string(),
        refundAmount: z.number(),
        reason: z.string(),
      }),
    )
    .mutation(({ input }) => requestFeeRefundForActor(input)),

  approveFeeRefund: adminProcedure
    .input(z.object({ refundId: z.string() }))
    .mutation(({ input }) => approveFeeRefundForActor(input.refundId)),

  rejectFeeRefund: adminProcedure
    .input(z.object({ refundId: z.string(), reason: z.string().optional() }))
    .mutation(({ input }) => rejectFeeRefundForActor(input.refundId, input.reason)),

  processFeeRefund: adminProcedure
    .input(z.object({ refundId: z.string(), bankAccountId: z.string().optional() }))
    .mutation(({ input }) =>
      processFeeRefundForActor(input.refundId, input.bankAccountId),
    ),

  getOnlinePaymentsPage: accountantProcedure.query(() =>
    getOnlinePaymentsPageDataForActor(),
  ),

  syncGatewayOrderStatus: accountantProcedure
    .input(z.object({ logId: z.string() }))
    .mutation(({ input }) => syncGatewayOrderStatusForActor(input.logId)),

  reconcileOnlinePayment: accountantProcedure
    .input(z.object({ logId: z.string() }))
    .mutation(({ input }) => reconcileOnlinePaymentForActor(input.logId)),

  reverseOnlinePayment: adminProcedure
    .input(z.object({ logId: z.string(), reason: z.string() }))
    .mutation(({ input }) => reverseOnlinePaymentForActor(input.logId, input.reason)),
});
