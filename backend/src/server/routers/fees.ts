import { z } from "zod";
import {
  createTRPCRouter,
  adminProcedure,
  financeReadProcedure,
  financeWriteProcedure,
  principalProcedure,
  superAdminProcedure,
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
  getFeeTypesPage: financeReadProcedure.query(() => getFeeTypesPageDataForActor()),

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

  getFeeStructuresPage: financeReadProcedure.query(() =>
    getFeeStructuresPageDataForActor(),
  ),

  seedStarterPackFeeHeads: financeWriteProcedure.mutation(() =>
    seedStarterPackFeeHeadsForActor(),
  ),

  saveFeeHead: financeWriteProcedure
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

  deleteFeeHead: financeWriteProcedure
    .input(z.object({ headId: z.string() }))
    .mutation(({ input }) => deleteFeeHeadForActor(input.headId)),

  savePricingMatrix: financeWriteProcedure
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

  cloneCohortFeeStructures: financeWriteProcedure
    .input(
      z.object({
        sourceYearId: z.string(),
        targetYearId: z.string(),
        percentageUplift: z.number(),
      }),
    )
    .mutation(({ input }) => cloneCohortFeeStructuresForActor(input)),

  getAssignFeesPage: financeReadProcedure.query(() =>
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

  getFeeGroupsPage: financeReadProcedure.query(() => getFeeGroupsPageDataForActor()),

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

  getFeesDiscountPage: financeReadProcedure.query(() =>
    getFeesDiscountPageDataForActor(),
  ),

  createFeeDiscount: financeWriteProcedure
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

  toggleFeeDiscount: financeWriteProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ input }) => toggleFeeDiscountForActor(input.id)),

  allocateStudentConcession: financeWriteProcedure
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

  createLegacyFeeConcession: financeWriteProcedure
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

  getLateFeePolicyPage: financeReadProcedure.query(() =>
    getLateFeePolicyPageDataForActor(),
  ),

  updateLateFeePolicy: financeWriteProcedure
    .input(lateFeePolicySchema)
    .mutation(({ input }) => updateLateFeePolicyForActor(input)),

  // ─── Collection, Counter POS, Challans, Due Slips ──────────────────────────
  getCollectFeesPage: financeReadProcedure.query(() =>
    getCollectFeesPageDataForActor(),
  ),

  searchStudentsForFees: financeReadProcedure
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

  getStudentFeeCard: financeReadProcedure
    .input(z.object({ studentId: z.string() }))
    .query(({ input }) => getStudentFeeCardForActor(input.studentId)),

  getStudentInvoices: financeReadProcedure
    .input(z.object({ studentId: z.string() }))
    .query(({ input }) => getStudentInvoicesForActor(input.studentId)),

  processCounterCollection: financeWriteProcedure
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

  processManualPayment: financeWriteProcedure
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

  getFeeChallansPage: financeReadProcedure.query(() =>
    getFeeChallansPageDataForActor(),
  ),

  generateChallan: financeWriteProcedure
    .input(z.object({ invoiceId: z.string(), dueDate: z.string() }))
    .mutation(({ input }) => generateChallanForActor(input)),

  clearChallan: financeWriteProcedure
    .input(
      z.object({
        challanId: z.string(),
        referenceNumber: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => clearChallanForActor(input)),

  getGenerateDueSlipPage: financeReadProcedure.query(() =>
    getGenerateDueSlipPageDataForActor(),
  ),

  createDueSlipBatch: financeWriteProcedure
    .input(
      z.object({
        classId: z.string().nullable().optional(),
        academicYearId: z.string(),
      }),
    )
    .mutation(({ input }) => createDueSlipBatchForActor(input)),

  getDueSlipHistoryPage: financeReadProcedure.query(() =>
    getDueSlipHistoryPageDataForActor(),
  ),

  sendDueReminder: financeWriteProcedure
    .input(z.object({ invoiceId: z.string() }))
    .mutation(({ input }) => sendDueReminderForActor(input.invoiceId)),

  triggerFeeReminders: financeWriteProcedure.mutation(() =>
    triggerFeeRemindersForActor(),
  ),

  // ─── Dashboards, Dues, Transactions, Refunds, Online Reconciliation ───────
  getFeesDashboardPage: financeReadProcedure
    .input(z.object({ ayId: z.string().optional() }).optional())
    .query(({ input }) => getFeesDashboardPageDataForActor(input?.ayId)),

  toggleAcademicYearFiscalLock: superAdminProcedure
    .input(
      z.object({
        academicYearId: z.string(),
        isLocked: z.boolean(),
        reason: z.string(),
      }),
    )
    .mutation(({ input }) => toggleAcademicYearFiscalLockForActor(input)),

  getDueFeesPage: financeReadProcedure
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

  getDefaulterListPage: financeReadProcedure
    .input(z.object({ classId: z.string().optional() }).optional())
    .query(({ input }) => getDefaulterListPageDataForActor(input?.classId)),

  getTransactionsPage: financeReadProcedure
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

  getFeeReportsPage: financeReadProcedure.query(() =>
    getFeeReportsPageDataForActor(),
  ),

  getConcessionApprovalsPage: financeReadProcedure.query(() =>
    getConcessionApprovalsPageDataForActor(),
  ),

  requestConcession: financeWriteProcedure
    .input(createConcessionRequestSchema)
    .mutation(({ input }) => requestConcessionForActor(input)),

  decideConcession: principalProcedure
    .input(decideConcessionSchema)
    .mutation(({ input }) => decideConcessionForActor(input)),

  settleRteClaimFromApprovals: financeWriteProcedure
    .input(
      z.object({
        claimId: z.string(),
        receivedAmount: z.number(),
        bankAccountId: z.string().nullable().optional(),
        referenceNumber: z.string().nullable().optional(),
      }),
    )
    .mutation(({ input }) => settleRteClaimFromApprovalsForActor(input)),

  getInstallmentPlansPage: financeReadProcedure.query(() =>
    getInstallmentPlansPageDataForActor(),
  ),

  createInstallmentPlan: financeWriteProcedure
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

  getAdminFeeQueries: financeReadProcedure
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

  answerAdminFeeQuery: financeWriteProcedure
    .input(z.object({ queryId: z.string(), answer: z.string() }))
    .mutation(({ input }) => answerAdminFeeQueryForActor(input)),

  escalateAdminFeeQuery: financeWriteProcedure
    .input(z.object({ queryId: z.string(), note: z.string().optional() }))
    .mutation(({ input }) => escalateAdminFeeQueryForActor(input)),

  getFeeRefundsPage: financeReadProcedure.query(() =>
    getFeeRefundsPageDataForActor(),
  ),

  searchPaidPaymentsForRefund: financeReadProcedure
    .input(z.object({ query: z.string().optional() }).optional())
    .query(({ input }) => searchPaidPaymentsForRefundForActor(input?.query)),

  requestFeeRefund: financeWriteProcedure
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

  getOnlinePaymentsPage: financeReadProcedure.query(() =>
    getOnlinePaymentsPageDataForActor(),
  ),

  syncGatewayOrderStatus: financeWriteProcedure
    .input(z.object({ logId: z.string() }))
    .mutation(({ input }) => syncGatewayOrderStatusForActor(input.logId)),

  reconcileOnlinePayment: financeWriteProcedure
    .input(z.object({ logId: z.string() }))
    .mutation(({ input }) => reconcileOnlinePaymentForActor(input.logId)),

  reverseOnlinePayment: adminProcedure
    .input(z.object({ logId: z.string(), reason: z.string() }))
    .mutation(({ input }) => reverseOnlinePaymentForActor(input.logId, input.reason)),
});
