/**
 * Regression tests for the membership-invariant and capability-matrix fixes.
 *
 * The sibling file `invitation.test.ts` covers the invitation lifecycle; this one covers the two
 * defects that live in the schema and the seed rather than in one function: a membership row
 * that was not unique per (workspace, user), and a permission table the seed could only add to.
 */
import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";

import { withTestDb } from "./testing/db.js";
import { DDL } from "./testing/sql.js";
import {
  workspaces,
  workspaceMembers,
  workspaceFeaturePermissions,
  type DB,
} from "./schema.js";
import { getWorkspaceMemberRoleId } from "./workspace-access.js";
import { checkWorkspaceFeaturePermission } from "./workspace-feature-access.js";
import {
  seedProductRoleCapabilityMatrix,
  type RoleDefinition,
} from "./product-role-seeds.js";

const testSchema = {
  workspaces,
  workspaceMembers,
  workspaceFeaturePermissions,
};

describe("one membership row per (workspace, user)", () => {
  it("rejects a second membership row for the same principal", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });

      await db.insert(workspaceMembers).values({
        id: "m-1",
        workspaceId: "ws-1",
        userId: "u-1",
        roleId: "admin",
      });

      await expect(
        Promise.resolve(
          db.insert(workspaceMembers).values({
            id: "m-2",
            workspaceId: "ws-1",
            userId: "u-1",
            roleId: "editor",
          }),
        ),
      ).rejects.toThrow();
    });
  });

  it("denies rather than guessing when a database still holds two memberships", async () => {
    // A consumer that has not run the migration can still hold two rows for one principal, and
    // picking one of them makes the effective role a function of row order. Until it migrates,
    // the reader has to refuse.
    const unmigratedDdl = DDL.replace(
      /CREATE UNIQUE INDEX IF NOT EXISTS "workspace_member_workspace_user_idx"[^\n]*\n?/,
      "",
    );

    await withTestDb({ ddl: unmigratedDdl, schema: testSchema }, async ({ db }) => {
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });

      await db.insert(workspaceMembers).values({
        id: "m-1",
        workspaceId: "ws-1",
        userId: "u-1",
        roleId: "admin",
      });
      await db.insert(workspaceMembers).values({
        id: "m-2",
        workspaceId: "ws-1",
        userId: "u-1",
        roleId: "editor",
      });

      expect(await getWorkspaceMemberRoleId(db, { workspaceId: "ws-1", userId: "u-1" })).toBeNull();
    });
  });
});

describe("the capability matrix can revoke", () => {
  const roles: RoleDefinition[] = [
    { id: "admin", rank: 2, invites: ["editor"] },
    { id: "editor", rank: 1, invites: [] },
  ];

  it("stops granting a capability that has left the matrix", async () => {
    // The seed only ever inserted, so the permission table was append-only with respect to the
    // matrix and a withdrawn capability kept being granted — in every workspace, because a
    // seeded row is global.
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });

      await seedProductRoleCapabilityMatrix(
        db,
        [{ roleId: "admin", capabilityIds: ["f.seed"] }],
        roles,
      );
      expect(
        await checkWorkspaceFeaturePermission(db, {
          workspaceId: "ws-1",
          roleId: "admin",
          featureId: "f.seed",
        }),
      ).toBe(true);

      await seedProductRoleCapabilityMatrix(
        db,
        [{ roleId: "admin", capabilityIds: [] }],
        roles,
      );
      expect(
        await checkWorkspaceFeaturePermission(db, {
          workspaceId: "ws-1",
          roleId: "admin",
          featureId: "f.seed",
        }),
      ).toBe(false);
    });
  });

  it("withdraws a capability from the role that lost it, not from every role", async () => {
    // A union-level filter would withdraw the capability from the role that kept it too.
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });

      await seedProductRoleCapabilityMatrix(
        db,
        [
          { roleId: "admin", capabilityIds: ["f.one"] },
          { roleId: "editor", capabilityIds: ["f.one", "f.two"] },
        ],
        roles,
      );
      await seedProductRoleCapabilityMatrix(
        db,
        [
          { roleId: "admin", capabilityIds: ["f.one"] },
          { roleId: "editor", capabilityIds: ["f.two"] },
        ],
        roles,
      );

      const allowed = (roleId: string, featureId: string) =>
        checkWorkspaceFeaturePermission(db, { workspaceId: "ws-1", roleId, featureId });

      expect(await allowed("admin", "f.one")).toBe(true);
      expect(await allowed("editor", "f.one")).toBe(false);
      expect(await allowed("editor", "f.two")).toBe(true);
    });
  });

  it("lets a global revoke take effect rather than depending on row order", async () => {
    // Two global rows for the same (role, feature) can coexist, because SQL treats a null
    // workspace_id as distinct. The tie used to be broken by whichever row the database
    // returned first, so a revoke silently did nothing.
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });

      await seedProductRoleCapabilityMatrix(
        db,
        [{ roleId: "admin", capabilityIds: ["f.seed"] }],
        roles,
      );
      await db.insert(workspaceFeaturePermissions).values({
        id: "manual-revoke",
        workspaceId: null,
        roleId: "admin",
        featureId: "f.seed",
        allowed: false,
      });

      expect(
        await checkWorkspaceFeaturePermission(db, {
          workspaceId: "ws-1",
          roleId: "admin",
          featureId: "f.seed",
        }),
      ).toBe(false);
    });
  });
});
