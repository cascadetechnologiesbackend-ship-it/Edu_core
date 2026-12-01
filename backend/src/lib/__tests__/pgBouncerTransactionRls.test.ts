import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../../../../database/src/index";
import {
  withTenant,
  withAuthContext,
  withPlatformContext,
} from "../../../../database/src/tenant";
import { ISOLATION_IDS, seedIsolationSchools } from "../isolationFixtures";

const DEMO_CBSE_SCHOOL_ID = "24c12901-7efb-4fe8-bbf7-40ef5fbc0d89";
const DEMO_ICSE_SCHOOL_ID = "99c06c71-528f-4faa-a288-311c40c5621d";

let tenantOneId = DEMO_CBSE_SCHOOL_ID;
let tenantTwoId = DEMO_ICSE_SCHOOL_ID;

describe("PgBouncer Transaction-Mode Role & Tenant RLS Verification", () => {
  beforeAll(async () => {
    // Warm pool and confirm DB is reachable
    await db.execute(sql`SELECT 1`);

    const countForTenant = async (schoolId: string) =>
      withTenant(schoolId, async (tx) => {
        const res = await tx.execute(
          sql`SELECT count(*)::int AS cnt FROM students WHERE school_id = ${schoolId}::uuid`,
        );
        return Number((res.rows[0] as any)?.cnt ?? 0);
      }).catch(() => 0);

    const [cbseCount, icseCount] = await Promise.all([
      countForTenant(DEMO_CBSE_SCHOOL_ID),
      countForTenant(DEMO_ICSE_SCHOOL_ID),
    ]);

    if (cbseCount === 0 || icseCount === 0) {
      // Fresh CI databases run backend tests before db:seed-demo; reuse deterministic isolation tenants.
      await seedIsolationSchools();
      tenantOneId = ISOLATION_IDS.schoolA.id;
      tenantTwoId = ISOLATION_IDS.schoolB.id;
    }
  });

  afterAll(async () => {
    // Leave pool intact for shared vitest worker unless standalone
  });

  it("enforces transaction-local non-owner role schoolmitra_app even if PgBouncer executes RESET ROLE between transactions", async () => {
    // Simulate a PgBouncer transaction pool backend reset between transactions
    await db.execute(sql`RESET ROLE`).catch(() => {});

    const innerState = await withTenant(tenantOneId, async (tx) => {
      const roleRes = await tx.execute(sql`
        SELECT
          current_user AS active_user,
          current_setting('role', true) AS local_role,
          current_setting('app.current_school_id', true) AS school_ctx,
          r.rolsuper AS is_super,
          r.rolbypassrls AS bypass_rls
        FROM pg_roles r
        WHERE r.rolname = current_user
      `);
      const visibleOwn = await tx.execute(
        sql`SELECT count(*)::int AS cnt FROM students WHERE school_id = ${tenantOneId}::uuid`,
      );
      const visibleForeign = await tx.execute(
        sql`SELECT count(*)::int AS cnt FROM students WHERE school_id = ${tenantTwoId}::uuid`,
      );
      return {
        meta: roleRes.rows[0] as Record<string, unknown>,
        ownCount: Number((visibleOwn.rows[0] as any)?.cnt ?? 0),
        foreignCount: Number((visibleForeign.rows[0] as any)?.cnt ?? 0),
      };
    });

    expect(innerState.meta.active_user).toBe("schoolmitra_app");
    expect(innerState.meta.local_role).toBe("schoolmitra_app");
    expect(innerState.meta.school_ctx).toBe(tenantOneId);
    expect(innerState.meta.is_super).toBe(false);
    expect(innerState.meta.bypass_rls).toBe(false);
    expect(innerState.ownCount).toBeGreaterThan(0);
    expect(innerState.foreignCount).toBe(0);
  });

  it("does not leak tenant school_id or role across sequential pooled transactions", async () => {
    await withTenant(tenantOneId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT current_setting('app.current_school_id', true) AS ctx`,
      );
      expect((res.rows[0] as any)?.ctx).toBe(tenantOneId);
    });

    const postTx = await db.execute(
      sql`SELECT current_setting('app.current_school_id', true) AS ctx`,
    );
    expect((postTx.rows[0] as any)?.ctx || "").toBe("");

    const secondTenant = await withTenant(tenantTwoId, async (tx) => {
      const firstSeen = await tx.execute(
        sql`SELECT count(*)::int AS cnt FROM students WHERE school_id = ${tenantOneId}::uuid`,
      );
      const secondSeen = await tx.execute(
        sql`SELECT count(*)::int AS cnt FROM students WHERE school_id = ${tenantTwoId}::uuid`,
      );
      return {
        first: Number((firstSeen.rows[0] as any)?.cnt ?? 0),
        second: Number((secondSeen.rows[0] as any)?.cnt ?? 0),
      };
    });

    expect(secondTenant.first).toBe(0);
    expect(secondTenant.second).toBeGreaterThan(0);
  });

  it("assumes schoolmitra_app inside withAuthContext and withPlatformContext while preserving fail-closed RLS", async () => {
    const authCtx = await withAuthContext(async (tx) => {
      const res = await tx.execute(sql`
        SELECT
          current_user AS active_user,
          current_setting('app.current_role', true) AS role_ctx
      `);
      return res.rows[0] as Record<string, unknown>;
    });
    expect(authCtx.active_user).toBe("schoolmitra_app");
    expect(authCtx.role_ctx).toBe("SYSTEM_AUTH");

    const platformCtx = await withPlatformContext(async (tx) => {
      const res = await tx.execute(sql`
        SELECT
          current_user AS active_user,
          current_setting('app.current_role', true) AS role_ctx
      `);
      return res.rows[0] as Record<string, unknown>;
    });
    expect(platformCtx.active_user).toBe("schoolmitra_app");
    expect(platformCtx.role_ctx).toBe("PLATFORM_ADMIN");
  });
});
