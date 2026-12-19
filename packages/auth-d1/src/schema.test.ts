import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";

import { withTestDb } from "./testing/db.js";
import { DDL, SYSTEM_ROLES_SEED_DDL } from "./testing/sql.js";
import {
  workspaces,
  workspaceMembers,
  workspaceRoles,
  workspaceFeatures,
  workspaceFeaturePermissions,
} from "./schema.js";
import {
  getWorkspaceMemberRole,
  getWorkspacesForUser,
  createRequireWorkspaceRole,
} from "./workspace-access.js";
import {
  canAccessWorkspaceFeature,
  checkWorkspaceFeaturePermission,
  clearWorkspaceFeaturePermissionCache,
  createRequireWorkspaceFeature,
} from "./workspace-feature-access.js";

const testSchema = {
  workspaces,
  workspaceMembers,
  workspaceRoles,
  workspaceFeatures,
  workspaceFeaturePermissions,
};

function seedSystemRoles(db: { run: (query: unknown) => unknown }) {
  db.run(SYSTEM_ROLES_SEED_DDL);
}

describe("auth-d1 schema integration", () => {
  describe("workspace CRUD", () => {
    it("creates and reads a workspace", async () => {
      await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
        seedSystemRoles(db);
        await db.insert(workspaces).values({
          id: "ws-1",
          name: "Test Workspace",
          slug: "test-ws",
        });

        const rows = await db.select().from(workspaces).where(eq(workspaces.id, "ws-1"));
        expect(rows).toHaveLength(1);
        expect(rows[0].name).toBe("Test Workspace");
        expect(rows[0].slug).toBe("test-ws");
      });
    });

    it("allows two workspaces to share a slug", async () => {
      // This case used to read "rejects duplicate slug" and assert the opposite. The uniqueness
      // was a promise this package does not make: the consumer owns its tenancy, and the package
      // requires workspace(id) and nothing more. The Postgres sibling never declared the
      // constraint, so the two dialects disagreed and this suite defended the stricter one.
      //
      // Inverted rather than deleted, so the behaviour is now pinned. Deleting it would leave
      // nothing to stop the constraint coming back.
      await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
        seedSystemRoles(db);
        await db.insert(workspaces).values({ id: "ws-1", name: "A", slug: "shared" });
        await db.insert(workspaces).values({ id: "ws-2", name: "B", slug: "shared" });

        const rows = await db.select().from(workspaces);
        expect(rows.filter((row) => row.slug === "shared").length).toBe(2);
      });
    });

    it("allows a workspace with no name and no slug", async () => {
      // Also a consequence of the consumer owning its tenancy: id is the only required column.
      await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
        seedSystemRoles(db);
        await db.insert(workspaces).values({ id: "ws-bare" });
        const [row] = await db.select().from(workspaces).where(eq(workspaces.id, "ws-bare"));
        expect(`${row?.id}:${row?.name}:${row?.slug}`).toBe("ws-bare:null:null");
      });
    });
  });

  describe("workspace member CRUD", () => {
    it("creates a member with role_id and reads it back", async () => {
      await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
        seedSystemRoles(db);
        await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
        await db.insert(workspaceMembers).values({
          id: "m-1",
          workspaceId: "ws-1",
          userId: "u-1",
          roleId: "editor",
        });

        const rows = await db
          .select()
          .from(workspaceMembers)
          .where(eq(workspaceMembers.id, "m-1"));
        expect(rows).toHaveLength(1);
        expect(rows[0].roleId).toBe("editor");
        expect(rows[0].userId).toBe("u-1");
      });
    });

    it("cascades delete from workspace", async () => {
      await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
        seedSystemRoles(db);
        await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
        await db.insert(workspaceMembers).values({
          id: "m-1",
          workspaceId: "ws-1",
          userId: "u-1",
          roleId: "editor",
        });

        await db.delete(workspaces).where(eq(workspaces.id, "ws-1"));

        const members = await db.select().from(workspaceMembers);
        expect(members).toHaveLength(0);
      });
    });
  });
});

describe("getWorkspaceMemberRole", () => {
  it("returns role_id for existing member", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      seedSystemRoles(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "admin",
      });

      const role = await getWorkspaceMemberRole(db, {
        workspaceId: "ws-1", userId: "u-1",
      });
      expect(role).toBe("admin");
    });
  });

  it("returns null for non-member", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      seedSystemRoles(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "admin",
      });

      const role = await getWorkspaceMemberRole(db, {
        workspaceId: "ws-1", userId: "other-user",
      });
      expect(role).toBeNull();
    });
  });
});

describe("getWorkspacesForUser", () => {
  it("returns all workspaces with roles for a user", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      seedSystemRoles(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "Alpha", slug: "alpha" });
      await db.insert(workspaces).values({ id: "ws-2", name: "Beta", slug: "beta" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "admin",
      });
      await db.insert(workspaceMembers).values({
        id: "m-2", workspaceId: "ws-2", userId: "u-1", roleId: "editor",
      });

      const results = await getWorkspacesForUser(db, "u-1");
      expect(results).toHaveLength(2);
      expect(results.find((r) => r.id === "ws-1")!.roleId).toBe("admin");
      expect(results.find((r) => r.id === "ws-2")!.roleId).toBe("editor");
    });
  });
});

describe("createRequireWorkspaceRole", () => {
  it("passes when user has sufficient role", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      seedSystemRoles(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "admin",
      });

      const requireEditor = createRequireWorkspaceRole("editor");
      await expect(
        requireEditor(db, { workspaceId: "ws-1", userId: "u-1" }),
      ).resolves.toBeUndefined();
    });
  });

  it("throws when user has insufficient role", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      seedSystemRoles(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "sender",
      });

      const requireAdmin = createRequireWorkspaceRole("admin");
      await expect(
        requireAdmin(db, { workspaceId: "ws-1", userId: "u-1" }),
      ).rejects.toThrow("Requires admin role or higher");
    });
  });
});

describe("workspace feature permissions", () => {
  async function seedFeatureMatrix(db: Parameters<typeof withTestDb>[1] extends (ctx: infer C) => unknown ? C extends { db: infer D } ? D : never : never) {
    seedSystemRoles(db);
    await db.insert(workspaceFeatures).values({
      id: "test.billing",
      name: "Billing",
    });
    await db.insert(workspaceFeaturePermissions).values([
      {
        id: "perm-admin-billing",
        workspaceId: null,
        roleId: "admin",
        featureId: "test.billing",
        allowed: true,
      },
      {
        id: "perm-editor-billing",
        workspaceId: null,
        roleId: "editor",
        featureId: "test.billing",
        allowed: false,
      },
    ]);
  }

  it("denies when permission row is missing", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      seedSystemRoles(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "admin",
      });

      const allowed = await checkWorkspaceFeaturePermission(db, {
        workspaceId: "ws-1",
        roleId: "admin",
        featureId: "missing.feature",
      });
      expect(allowed).toBe(false);
    });
  });

  it("allows when permission row is true", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedFeatureMatrix(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "admin",
      });

      expect(
        await canAccessWorkspaceFeature(db, {
          workspaceId: "ws-1",
          userId: "u-1",
          featureId: "test.billing",
        }),
      ).toBe(true);
    });
  });

  it("denies editor for billing when matrix says false", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedFeatureMatrix(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "editor",
      });

      expect(
        await canAccessWorkspaceFeature(db, {
          workspaceId: "ws-1",
          userId: "u-1",
          featureId: "test.billing",
        }),
      ).toBe(false);
    });
  });

  it("prefers workspace-specific permission row over the global default", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedFeatureMatrix(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "editor",
      });
      // Global default denies editor billing access; workspace-specific row overrides to allow.
      await db.insert(workspaceFeaturePermissions).values({
        id: "perm-editor-billing-ws1",
        workspaceId: "ws-1",
        roleId: "editor",
        featureId: "test.billing",
        allowed: true,
      });

      expect(
        await canAccessWorkspaceFeature(
          db,
          { workspaceId: "ws-1", userId: "u-1", featureId: "test.billing" },
          { bypassCache: true },
        ),
      ).toBe(true);
    });
  });

  it("caches permission results", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      clearWorkspaceFeaturePermissionCache();
      await seedFeatureMatrix(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "admin",
      });

      expect(
        await canAccessWorkspaceFeature(db, {
          workspaceId: "ws-1",
          userId: "u-1",
          featureId: "test.billing",
        }),
      ).toBe(true);

      await db
        .update(workspaceFeaturePermissions)
        .set({ allowed: false })
        .where(eq(workspaceFeaturePermissions.id, "perm-admin-billing"));

      expect(
        await canAccessWorkspaceFeature(db, {
          workspaceId: "ws-1",
          userId: "u-1",
          featureId: "test.billing",
        }),
      ).toBe(true);

      expect(
        await canAccessWorkspaceFeature(
          db,
          { workspaceId: "ws-1", userId: "u-1", featureId: "test.billing" },
          { bypassCache: true },
        ),
      ).toBe(false);
    });
  });

  it("createRequireWorkspaceFeature throws when denied", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedFeatureMatrix(db);
      await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
      await db.insert(workspaceMembers).values({
        id: "m-1", workspaceId: "ws-1", userId: "u-1", roleId: "editor",
      });

      const requireBilling = createRequireWorkspaceFeature("test.billing");
      await expect(
        requireBilling(db, { workspaceId: "ws-1", userId: "u-1" }),
      ).rejects.toThrow("Insufficient workspace permissions");
    });
  });
});
