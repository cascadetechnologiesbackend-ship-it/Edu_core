/**
 * Notice Acknowledgment & Bulk Reminder Evaluation Engine (Spec v1.2 Phase P13, OP7, AC-P20)
 *
 * Pure business logic isolated from database / backend / next-auth runtime.
 */

export interface NoticeParentRecipient {
  parentUserId: string;
  parentName?: string;
  parentEmail?: string;
  studentId: string;
  studentName?: string;
  className?: string;
  sectionName?: string;
  acknowledged: boolean;
  acknowledgedAt?: string | null;
  source?: "FEED" | "PORTAL" | null;
  hoursSinceNotice?: number;
}

export interface NoticeAcknowledgmentReport {
  noticeId: string;
  title: string;
  publishedAt: string;
  requiresAcknowledgment: boolean;
  totalTargeted: number;
  acknowledgedCount: number;
  percentage: number;
  acknowledgedList: NoticeParentRecipient[];
  unacknowledgedList: NoticeParentRecipient[];
}

export interface BulkReminderResult {
  success: boolean;
  totalTargeted: number;
  remindedCount: number;
  queuedForMorningCount: number;
  skippedDailyCapCount: number;
  error?: string;
}

type CardTier = "T1_action_required" | "T2_informational" | "T3_system_state";

interface NotificationDecisionInput {
  studentId: string;
  parentUserId: string;
  tier: CardTier;
  eventKind: string;
  now?: Date;
  todayPushCountForParent: number;
  previouslyDispatchedDedupeKeys: Set<string>;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  tierOptOuts?: string[];
}

type NotificationOutcome =
  | "DISPATCH_NOW"
  | "QUEUE_QUIET_HOURS"
  | "SKIP_DAILY_CAP"
  | "SKIP_DEDUPE_LIMIT"
  | "SKIP_TIER_FEED_ONLY"
  | "SKIP_TIER_SYSTEM_STATE"
  | "SKIP_USER_OPTOUT";

interface NotificationDecision {
  outcome: NotificationOutcome;
  shouldPushNow: boolean;
  isQueuedForMorning: boolean;
  queuedForDate?: Date;
  dedupeKey: string;
  reason: string;
}

function isInsideQuietHours(
  now: Date,
  quietStart: string = "21:30",
  quietEnd: string = "07:00"
): boolean {
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const [startH, startM] = quietStart.split(":").map(Number);
  const [endH, endM] = quietEnd.split(":").map(Number);

  const startMinutes = (startH ?? 21) * 60 + (startM ?? 30);
  const endMinutes = (endH ?? 7) * 60 + (endM ?? 0);

  if (startMinutes > endMinutes) {
    return currentMinutes >= startMinutes || currentMinutes < endMinutes;
  }
  return currentMinutes >= startMinutes && currentMinutes < endMinutes;
}

function getNextQuietHoursEnd(now: Date, quietEnd: string = "07:00"): Date {
  const [endH, endM] = quietEnd.split(":").map(Number);
  const target = new Date(now);
  target.setHours(endH ?? 7, endM ?? 0, 0, 0);
  if (now.getTime() >= target.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target;
}

function generateDedupeKey(
  studentId: string,
  eventKind: string,
  date: Date = new Date()
): string {
  const calendarDay = date.toISOString().slice(0, 10);
  return `${studentId}:${eventKind}:${calendarDay}`;
}

function evaluateNotificationEligibility(
  input: NotificationDecisionInput
): NotificationDecision {
  const now = input.now || new Date();
  const dedupeKey = generateDedupeKey(input.studentId, input.eventKind, now);

  if (input.tier === "T3_system_state") {
    return {
      outcome: "SKIP_TIER_SYSTEM_STATE",
      shouldPushNow: false,
      isQueuedForMorning: false,
      dedupeKey,
      reason: "Tier 3 system state events are in-app toasts only, no web push.",
    };
  }

  if (input.tierOptOuts && input.tierOptOuts.includes(input.tier)) {
    return {
      outcome: "SKIP_USER_OPTOUT",
      shouldPushNow: false,
      isQueuedForMorning: false,
      dedupeKey,
      reason: `Parent opted out of ${input.tier} push notifications.`,
    };
  }

  if (input.tier === "T2_informational") {
    const isReportCardEvent = input.eventKind === "REPORT_CARD_PUBLISHED";
    if (!isReportCardEvent) {
      return {
        outcome: "SKIP_TIER_FEED_ONLY",
        shouldPushNow: false,
        isQueuedForMorning: false,
        dedupeKey,
        reason: "Tier 2 informational updates live on the home feed; no push sent.",
      };
    }
  }

  if (input.previouslyDispatchedDedupeKeys.has(dedupeKey)) {
    return {
      outcome: "SKIP_DEDUPE_LIMIT",
      shouldPushNow: false,
      isQueuedForMorning: false,
      dedupeKey,
      reason: `Duplicate push suppressed for ${dedupeKey}.`,
    };
  }

  const DAILY_PUSH_CAP = 3;
  if (input.todayPushCountForParent >= DAILY_PUSH_CAP) {
    return {
      outcome: "SKIP_DAILY_CAP",
      shouldPushNow: false,
      isQueuedForMorning: false,
      dedupeKey,
      reason: `Daily cap of ${DAILY_PUSH_CAP} push notifications reached for parent today.`,
    };
  }

  const isQuiet = isInsideQuietHours(
    now,
    input.quietHoursStart || "21:30",
    input.quietHoursEnd || "07:00"
  );

  if (isQuiet) {
    return {
      outcome: "QUEUE_QUIET_HOURS",
      shouldPushNow: false,
      isQueuedForMorning: true,
      queuedForDate: getNextQuietHoursEnd(now, input.quietHoursEnd || "07:00"),
      dedupeKey,
      reason: "Queued during parent quiet hours.",
    };
  }

  return {
    outcome: "DISPATCH_NOW",
    shouldPushNow: true,
    isQueuedForMorning: false,
    dedupeKey,
    reason: "Eligible for immediate dispatch.",
  };
}

export function calculateAcknowledgmentPercentage(
  acknowledgedCount: number,
  totalTargeted: number
): number {
  if (totalTargeted <= 0) return 0;
  return Math.min(100, Math.round((acknowledgedCount / totalTargeted) * 100));
}

export function filterUnacknowledgedRecipients(
  recipients: NoticeParentRecipient[]
): NoticeParentRecipient[] {
  return recipients.filter((r) => !r.acknowledged);
}

export function evaluateBulkReminderBatch(
  unacknowledgedParents: Array<{ parentUserId: string; studentId: string }>,
  options: {
    now?: Date;
    noticePublishedAt: Date;
    parentPushCounts?: Map<string, number>;
    dispatchedDedupeKeys?: Set<string>;
    quietHoursStart?: string;
    quietHoursEnd?: string;
  }
): {
  reminded: Array<{ parentUserId: string; studentId: string; eventKind: string; dedupeKey: string }>;
  queued: Array<{ parentUserId: string; studentId: string; eventKind: string; dedupeKey: string }>;
  skippedCap: Array<{ parentUserId: string; studentId: string; reason: string }>;
} {
  const now = options.now || new Date();
  const hoursSincePub = (now.getTime() - options.noticePublishedAt.getTime()) / (1000 * 60 * 60);
  const eventKind = hoursSincePub >= 48 ? "NOTICE_ACK_REMINDER_48H" : "NOTICE_ACK_REMINDER_24H";

  const parentPushCounts = options.parentPushCounts || new Map<string, number>();
  const dispatchedDedupeKeys = options.dispatchedDedupeKeys || new Set<string>();

  const reminded: Array<{ parentUserId: string; studentId: string; eventKind: string; dedupeKey: string }> = [];
  const queued: Array<{ parentUserId: string; studentId: string; eventKind: string; dedupeKey: string }> = [];
  const skippedCap: Array<{ parentUserId: string; studentId: string; reason: string }> = [];

  for (const parent of unacknowledgedParents) {
    const todayCount = parentPushCounts.get(parent.parentUserId) || 0;

    const decision = evaluateNotificationEligibility({
      studentId: parent.studentId,
      parentUserId: parent.parentUserId,
      tier: "T1_action_required",
      eventKind,
      now,
      todayPushCountForParent: todayCount,
      previouslyDispatchedDedupeKeys: dispatchedDedupeKeys,
      quietHoursStart: options.quietHoursStart || "21:30",
      quietHoursEnd: options.quietHoursEnd || "07:00",
    });

    if (decision.outcome === "DISPATCH_NOW") {
      reminded.push({
        parentUserId: parent.parentUserId,
        studentId: parent.studentId,
        eventKind,
        dedupeKey: decision.dedupeKey,
      });
      parentPushCounts.set(parent.parentUserId, todayCount + 1);
      dispatchedDedupeKeys.add(decision.dedupeKey);
    } else if (decision.outcome === "QUEUE_QUIET_HOURS") {
      queued.push({
        parentUserId: parent.parentUserId,
        studentId: parent.studentId,
        eventKind,
        dedupeKey: decision.dedupeKey,
      });
      dispatchedDedupeKeys.add(decision.dedupeKey);
    } else if (decision.outcome === "SKIP_DAILY_CAP") {
      skippedCap.push({
        parentUserId: parent.parentUserId,
        studentId: parent.studentId,
        reason: decision.reason,
      });
    }
  }

  return { reminded, queued, skippedCap };
}
