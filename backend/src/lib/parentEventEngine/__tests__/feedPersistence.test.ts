import { describe, expect, it, vi } from "vitest";
import { syncParentFeedCards } from "../feedPersistence";

describe("feedPersistence deadlock & tenant-scoping guard", () => {
  it("acquires per-student pg_advisory_xact_lock before deleting or reconciling cards", async () => {
    const callOrder: string[] = [];
    const mockTx: any = {
      execute: vi.fn(async () => {
        callOrder.push("advisory_lock");
        return [];
      }),
      delete: vi.fn(() => ({
        where: vi.fn(async () => {
          callOrder.push("delete");
          return [];
        }),
      })),
      query: {
        parentFeedCards: {
          findMany: vi.fn(async () => {
            callOrder.push("findMany");
            return [];
          }),
        },
      },
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          returning: vi.fn(async () => {
            callOrder.push("insert");
            return [{ id: "card-row-1" }];
          }),
        })),
      })),
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(async () => {
            callOrder.push("update");
            return [];
          }),
        })),
      })),
    };

    const now = new Date();
    const later = new Date(now.getTime() + 3600_000);
    await syncParentFeedCards(
      "school-a",
      "stu-1",
      [
        {
          id: "attendance:stu-1:2026-12-01",
          cardType: "ATTENDANCE",
          tier: 1,
          priority: 90,
          title: "Absent today",
          summary: "Marked absent",
          payload: {},
          activatedAt: now,
          expiresAt: later,
        } as any,
      ],
      mockTx,
    );

    expect(callOrder[0]).toBe("advisory_lock");
    expect(mockTx.execute).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(["advisory_lock", "delete", "findMany", "insert"]);
  });
});
