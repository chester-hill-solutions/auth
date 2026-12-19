import { describe, expect, it } from "bun:test";

import { DDL } from "./testing/sql.js";
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  rotateApiKey,
  verifyApiKey,
} from "./api-key.js";
import { workspaceApiKeys } from "./api-key-schema.js";
import { workspaces, type DB } from "./schema.js";
import { withTestDb } from "./testing/db.js";

const testSchema = { workspaces, workspaceApiKeys };

const input = {
  workspaceId: "ws-1",
  name: "Production server",
  capabilities: ["contacts.read", "campaigns.send"],
};

async function seedWorkspace(db: DB) {
  await db.insert(workspaces).values({ id: "ws-1", name: "Test", slug: "test" });
}

describe("api key lifecycle", () => {
  it("issues, verifies, and touches last_used_at", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async (ctx) => {
      const db = ctx.db as unknown as DB;
      await seedWorkspace(db);

      const created = await createApiKey(db, input);
      expect(created.rawKey.startsWith("chs_live_")).toBe(true);
      expect(created.apiKey.keyHash).not.toContain(created.rawKey);
      expect(created.apiKey.displayPrefix).toBe(created.rawKey.slice(0, 16));

      const actor = await verifyApiKey(db, created.rawKey);
      expect(actor).not.toBeNull();
      if (!actor) return;
      expect(actor.type).toBe("api_key");
      expect(actor.workspaceId).toBe("ws-1");
      expect(actor.capabilities.has("contacts.read")).toBe(true);
      expect(actor.capabilities.has("campaigns.send")).toBe(true);

      const [row] = await listApiKeys(db, "ws-1");
      expect(row?.lastUsedAt).not.toBeNull();
    });
  });

  it("rejects unknown and revoked keys", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async (ctx) => {
      const db = ctx.db as unknown as DB;
      await seedWorkspace(db);

      const created = await createApiKey(db, input);
      expect(await verifyApiKey(db, "chs_live_not-a-real-key")).toBeNull();

      const revoked = await revokeApiKey(db, created.apiKey.id, "ws-1");
      expect(revoked).toBe(true);
      expect(await verifyApiKey(db, created.rawKey)).toBeNull();
    });
  });

  it("supports custom key prefixes for product conventions", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async (ctx) => {
      const db = ctx.db as unknown as DB;
      await seedWorkspace(db);

      const created = await createApiKey(db, {
        ...input,
        keyPrefix: "mm_test",
      });
      expect(created.rawKey.startsWith("mm_test_")).toBe(true);
      expect(await verifyApiKey(db, created.rawKey)).not.toBeNull();
    });
  });

  it("rotates: old key stops working, replacement carries metadata", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async (ctx) => {
      const db = ctx.db as unknown as DB;
      await seedWorkspace(db);

      const first = await createApiKey(db, input);

      const rotated = await rotateApiKey(db, first.apiKey.id, {});
      expect(rotated.revokedKeyId).toBe(first.apiKey.id);
      expect(rotated.apiKey.id).not.toBe(first.apiKey.id);
      expect(rotated.apiKey.name).toBe("Production server");
      expect([...rotated.apiKey.capabilities]).toEqual([
        "contacts.read",
        "campaigns.send",
      ]);
      expect(rotated.rawKey).not.toBe(first.rawKey);

      expect(await verifyApiKey(db, first.rawKey)).toBeNull();
      expect(await verifyApiKey(db, rotated.rawKey)).not.toBeNull();
    });
  });

  it("rotate fails for unknown keys; revoke is scoped to the workspace", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async (ctx) => {
      const db = ctx.db as unknown as DB;
      await seedWorkspace(db);

      const created = await createApiKey(db, input);

      await expect(rotateApiKey(db, "wak_missing", {})).rejects.toThrow(/not found/i);
      expect(await revokeApiKey(db, created.apiKey.id, "ws-other")).toBe(false);
      expect(await verifyApiKey(db, created.rawKey)).not.toBeNull();
    });
  });

  it("lists only the owning workspace's keys", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async (ctx) => {
      const db = ctx.db as unknown as DB;
      await db.insert(workspaces).values({ id: "ws-1", name: "A", slug: "a" });
      await db.insert(workspaces).values({ id: "ws-2", name: "B", slug: "b" });

      await createApiKey(db, input);
      await createApiKey(db, { ...input, workspaceId: "ws-2" });

      expect(await listApiKeys(db, "ws-1")).toHaveLength(1);
      expect(await listApiKeys(db, "ws-2")).toHaveLength(1);
    });
  });
});
