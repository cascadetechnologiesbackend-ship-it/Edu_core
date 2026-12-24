import { describe, it, expect, vi, beforeEach } from "vitest";
import { withTenant } from "../tenant";
import { db } from "@schoolmitra/database";

const mockTx = {
  execute: vi.fn().mockResolvedValue({}),
};

describe("Tenant Isolation withTenant helper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.execute.mockResolvedValue({});
    vi.spyOn(db, "transaction").mockImplementation(async (cb: any) => cb(mockTx));
  });

  it("executes set_config to set app.current_school_id within transaction", async () => {
    const schoolId = "school-test-uuid-42";
    let executedInsideTx = false;

    const result = await withTenant(schoolId, async (tx) => {
      executedInsideTx = true;
      expect(tx).toBeDefined();
      expect(tx.execute).toHaveBeenCalled();
      return "success-result";
    });

    expect(result).toBe("success-result");
    expect(executedInsideTx).toBe(true);
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it("propagates error thrown inside transaction callback", async () => {
    const schoolId = "school-err-uuid";

    await expect(
      withTenant(schoolId, async () => {
        throw new Error("Tx callback failed");
      })
    ).rejects.toThrow("Tx callback failed");
  });
});
