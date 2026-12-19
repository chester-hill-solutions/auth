import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { withTestDb } from "./testing/db.js";
import { DDL } from "./testing/sql.js";
import { workspaces, workspaceMembers, workspaceRoles, workspaceInvitations, type DB } from "./schema.js";
import { createInvitation, redeemInvitation } from "./invitation.js";

const allowed = [
  { id: "finance", rank: 3, invites: ["viewer"] },
  { id: "viewer", rank: 1, invites: [] },
];
const denied = allowed.map((role) => ({ ...role, invites: [] }));
const input = { id: "invite", workspaceId: "ws", email: "new@example.com", roleId: "viewer", invitedByUserId: "finance-user" };
const testSchema = { workspaces, workspaceMembers, workspaceRoles, workspaceInvitations };

async function withRoles(run: (db: DB) => Promise<void>) {
  await withTestDb({ ddl: DDL, schema: testSchema }, async (ctx) => {
    const db = ctx.db as unknown as DB;
    await db.insert(workspaces).values({ id: "ws", name: "Workspace", slug: "ws" });
    await db.insert(workspaceRoles).values(allowed.map((role) => ({ id: role.id, name: role.id, rank: role.rank, workspaceId: null })));
    await db.insert(workspaceMembers).values({ id: "member", workspaceId: "ws", userId: "finance-user", roleId: "finance" });
    await run(db);
  });
}

describe("invitation delegation uses the declared vocabulary", () => {
  it("fails closed when no vocabulary is supplied, even for a lower-ranked target", async () => {
    await withRoles(async (db) => {
      // @ts-expect-error JavaScript and stale callers can omit the required policy.
      await expect(createInvitation(db, input)).rejects.toThrow(/role|vocabulary/i);
    });
  });

  it("never treats a lower rank as permission to invite", async () => {
    await withRoles(async (db) => {
      await expect(createInvitation(db, input, { roles: denied })).rejects.toThrow("not delegable");
      const rows = await db.select().from(workspaceInvitations);
      expect(rows).toHaveLength(0);
    });
  });

  it("requires the same exact policy when redeeming and observes revoked delegation", async () => {
    await withRoles(async (db) => {
      const created = await createInvitation(db, input, { roles: allowed });
      const redeem = { invitationId: input.id, rawToken: created.rawToken, userId: "new-user", verifiedEmail: input.email };
      // @ts-expect-error JavaScript and stale callers can omit the required policy.
      await expect(redeemInvitation(db, redeem)).rejects.toThrow(/role|vocabulary/i);
      await expect(redeemInvitation(db, redeem, { roles: denied })).rejects.toThrow("not delegable");
      expect((await db.select().from(workspaceInvitations))[0]?.status).toBe("pending");
      await redeemInvitation(db, redeem, { roles: allowed });
      expect((await db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, "new-user")))[0]?.roleId).toBe("viewer");
    });
  });

  it("does not recover accepted membership using a withdrawn policy", async () => {
    await withRoles(async (db) => {
      const created = await createInvitation(db, input, { roles: allowed });
      await db.update(workspaceInvitations).set({ status: "accepted", acceptedAt: new Date(), acceptedByUserId: "new-user" }).where(eq(workspaceInvitations.id, input.id));
      await expect(redeemInvitation(db, { invitationId: input.id, rawToken: created.rawToken, userId: "new-user", verifiedEmail: input.email }, { roles: denied })).rejects.toThrow("not delegable");
      expect(await db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, "new-user"))).toHaveLength(0);
    });
  });
});

