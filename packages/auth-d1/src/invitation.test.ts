import { describe, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";

import { withTestDb } from "./testing/db.js";
import { DDL } from "./testing/sql.js";
import { workspaces, workspaceMembers, workspaceRoles } from "./schema.js";
import {
  cancelInvitation,
  createInvitation,
  listPendingInvitations,
  redeemInvitation,
  resendInvitation,
  workspaceInvitations,
} from "./invitation.js";

const testSchema = { workspaces, workspaceMembers, workspaceRoles, workspaceInvitations };

/**
 * The product vocabulary supplied to the seeder and every invitation operation.
 * Owner explicitly delegates admin, editor and sender; rank alone grants nothing.
 */
const PRODUCT_ROLE_SET = [
  { id: "owner", rank: 3, invites: ["admin", "editor", "sender"] },
  { id: "admin", rank: 2, invites: [] },
  { id: "editor", rank: 1, invites: [] },
  { id: "sender", rank: 0, invites: [] },
];

async function seedWorkspace(db: Parameters<typeof withTestDb>[1] extends (ctx: infer C) => unknown ? C extends { db: infer D } ? D : never : never) {
  await db.insert(workspaces).values({ id: "ws-1", name: "WS", slug: "ws-1" });
  await db.insert(workspaceRoles).values(
    PRODUCT_ROLE_SET.map((role) => ({
      id: role.id,
      name: role.id,
      workspaceId: null,
      rank: role.rank,
    })),
  );
  await db.insert(workspaceMembers).values({
    id: "m-owner",
    workspaceId: "ws-1",
    userId: "u-owner",
    roleId: "owner",
  });
}

describe("createInvitation", () => {
  it("normalizes email and returns a raw token", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);

      const { invitation, rawToken } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "  Alice@Example.com  ",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      expect(invitation.email).toBe("alice@example.com");
      expect(invitation.status).toBe("pending");
      expect(rawToken.length).toBeGreaterThan(0);
      expect(invitation.tokenHash).not.toBe(rawToken);
    });
  });

  it("rejects an invalid email", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      await expect(
        createInvitation(db, {
          id: "inv-1",
          workspaceId: "ws-1",
          email: "not-an-email",
          roleId: "editor",
          invitedByUserId: "u-owner",
        }, { roles: PRODUCT_ROLE_SET }),
      ).rejects.toThrow("Invalid invite email");
    });
  });

  it("supersedes a prior pending invite to the same email", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });
      await createInvitation(db, {
        id: "inv-2",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "admin",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      const [first] = await db
        .select()
        .from(workspaceInvitations)
        .where(eq(workspaceInvitations.id, "inv-1"));
      expect(first.status).toBe("superseded");

      const pending = await listPendingInvitations(db, "ws-1");
      expect(pending).toHaveLength(1);
      expect(pending[0].id).toBe("inv-2");
    });
  });
});

describe("resendInvitation", () => {
  it("rotates the token and expiry for a pending invite", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const created = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      const resent = await resendInvitation(db, "inv-1", "ws-1");
      expect(resent.rawToken).not.toBe(created.rawToken);
      expect(resent.invitation.id).toBe("inv-1");
    });
  });

  it("throws for a non-pending invite", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });
      await cancelInvitation(db, "inv-1", "ws-1");

      await expect(resendInvitation(db, "inv-1", "ws-1")).rejects.toThrow(
        "Only pending invitations can be resent",
      );
    });
  });

  it("does not resend an invite that belongs to another workspace", async () => {
    // The invitation id alone used to select the row, so a caller holding one workspace's id
    // could mint a fresh token for another workspace's invite and read the whole invitation
    // row. It is scoped to the workspace now, so a foreign id is an invitation that does not
    // exist — and the token already mailed to the invitee keeps working.
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      await db.insert(workspaces).values({ id: "ws-2", name: "Other", slug: "ws-2" });
      await db.insert(workspaceMembers).values({
        id: "m-owner-2",
        workspaceId: "ws-2",
        userId: "u-owner-2",
        roleId: "owner",
      });

      const created = await createInvitation(db, {
        id: "inv-2",
        workspaceId: "ws-2",
        email: "bob@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner-2",
      }, { roles: PRODUCT_ROLE_SET });

      await expect(resendInvitation(db, "inv-2", "ws-1")).rejects.toThrow("Invitation not found");

      const [row] = await db
        .select()
        .from(workspaceInvitations)
        .where(eq(workspaceInvitations.id, "inv-2"));
      expect(row.tokenHash).toBe(created.invitation.tokenHash);
      expect(row.status).toBe("pending");
    });
  });
});

describe("cancelInvitation", () => {
  it("marks a pending invite canceled", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      const canceled = await cancelInvitation(db, "inv-1", "ws-1");
      expect(canceled.status).toBe("canceled");
    });
  });

  it("throws if invite is already resolved", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });
      await cancelInvitation(db, "inv-1", "ws-1");

      await expect(cancelInvitation(db, "inv-1", "ws-1")).rejects.toThrow(
        "Pending invitation not found",
      );
    });
  });

  it("does not cancel an invite that belongs to another workspace", async () => {
    // Cancelling an invite invalidates the token already mailed to the invitee, so it is a
    // cross-tenant state change on onboarding when the id alone selects the row.
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      await db.insert(workspaces).values({ id: "ws-2", name: "Other", slug: "ws-2" });
      await db.insert(workspaceMembers).values({
        id: "m-owner-2",
        workspaceId: "ws-2",
        userId: "u-owner-2",
        roleId: "owner",
      });

      await createInvitation(db, {
        id: "inv-2",
        workspaceId: "ws-2",
        email: "bob@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner-2",
      }, { roles: PRODUCT_ROLE_SET });

      await expect(cancelInvitation(db, "inv-2", "ws-1")).rejects.toThrow(
        "Pending invitation not found",
      );

      const [row] = await db
        .select()
        .from(workspaceInvitations)
        .where(eq(workspaceInvitations.id, "inv-2"));
      expect(row.status).toBe("pending");
    });
  });
});

describe("redeemInvitation", () => {
  it("accepts a pending invite and creates a membership", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const { invitation, rawToken } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      const result = await redeemInvitation(db, {
        invitationId: invitation.id,
        rawToken,
        userId: "u-alice",
        verifiedEmail: "alice@example.com",
      }, { roles: PRODUCT_ROLE_SET });

      expect(result.alreadyAccepted).toBe(false);
      expect(result.invitation.status).toBe("accepted");
      expect(result.invitation.acceptedByUserId).toBe("u-alice");

      const [membership] = await db
        .select()
        .from(workspaceMembers)
        .where(eq(workspaceMembers.id, result.membershipId));
      expect(membership.workspaceId).toBe("ws-1");
      expect(membership.userId).toBe("u-alice");
      expect(membership.roleId).toBe("editor");
    });
  });

  it("rejects an invalid token", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const { invitation } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      await expect(
        redeemInvitation(db, {
          invitationId: invitation.id,
          rawToken: "wrong-token",
          userId: "u-alice",
          verifiedEmail: "alice@example.com",
        }, { roles: PRODUCT_ROLE_SET }),
      ).rejects.toThrow("Invalid invitation token");
    });
  });

  it("rejects a mismatched verified email", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const { invitation, rawToken } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      await expect(
        redeemInvitation(db, {
          invitationId: invitation.id,
          rawToken,
          userId: "u-bob",
          verifiedEmail: "bob@example.com",
        }, { roles: PRODUCT_ROLE_SET }),
      ).rejects.toThrow("Invite email does not match authenticated user");
    });
  });

  it("rejects an expired invite and marks it expired", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const { invitation, rawToken } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
        expiresAt: new Date(Date.now() - 1000),
      }, { roles: PRODUCT_ROLE_SET });

      await expect(
        redeemInvitation(db, {
          invitationId: invitation.id,
          rawToken,
          userId: "u-alice",
          verifiedEmail: "alice@example.com",
        }, { roles: PRODUCT_ROLE_SET }),
      ).rejects.toThrow("Invitation expired");

      const [again] = await db
        .select()
        .from(workspaceInvitations)
        .where(eq(workspaceInvitations.id, invitation.id));
      expect(again.status).toBe("expired");
    });
  });

  it("rejects redeeming an already-canceled invite", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const { invitation, rawToken } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });
      await cancelInvitation(db, invitation.id, "ws-1");

      await expect(
        redeemInvitation(db, {
          invitationId: invitation.id,
          rawToken,
          userId: "u-alice",
          verifiedEmail: "alice@example.com",
        }, { roles: PRODUCT_ROLE_SET }),
      ).rejects.toThrow("Invitation is canceled");
    });
  });

  it("is idempotent for the same user redeeming twice (double click / retry)", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const { invitation, rawToken } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      const first = await redeemInvitation(db, {
        invitationId: invitation.id,
        rawToken,
        userId: "u-alice",
        verifiedEmail: "alice@example.com",
      }, { roles: PRODUCT_ROLE_SET });
      const second = await redeemInvitation(db, {
        invitationId: invitation.id,
        rawToken,
        userId: "u-alice",
        verifiedEmail: "alice@example.com",
      }, { roles: PRODUCT_ROLE_SET });

      expect(second.alreadyAccepted).toBe(true);
      expect(second.membershipId).toBe(first.membershipId);

      const members = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, "ws-1"),
            eq(workspaceMembers.userId, "u-alice"),
          ),
        );
      expect(members).toHaveLength(1);
    });
  });

  it("supersedes the role on a re-invite instead of adding a second row", async () => {
    // The duplicate state was produced by the package's own write path: a second invitation
    // for a person who already accepted one inserted a second membership row, and the earlier,
    // higher role kept winning.
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);

      const first = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "admin",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });
      await redeemInvitation(db, {
        invitationId: "inv-1",
        rawToken: first.rawToken,
        userId: "u-alice",
        verifiedEmail: "alice@example.com",
      }, { roles: PRODUCT_ROLE_SET });

      const second = await createInvitation(db, {
        id: "inv-2",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });
      await redeemInvitation(db, {
        invitationId: "inv-2",
        rawToken: second.rawToken,
        userId: "u-alice",
        verifiedEmail: "alice@example.com",
      }, { roles: PRODUCT_ROLE_SET });

      const members = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, "ws-1"),
            eq(workspaceMembers.userId, "u-alice"),
          ),
        );
      expect(members).toHaveLength(1);
      expect(members[0].roleId).toBe("editor");
    });
  });

  it("recovers a missing membership row (simulated D1 sequential-op failure)", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const { invitation, rawToken } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      // Simulate the CAS-succeeded-but-insert-failed window that D1's lack of
      // interactive transactions can produce: mark accepted without a membership row.
      await db
        .update(workspaceInvitations)
        .set({ status: "accepted", acceptedAt: new Date(), acceptedByUserId: "u-alice" })
        .where(eq(workspaceInvitations.id, invitation.id));

      const members = await db
        .select()
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, "u-alice"));
      expect(members).toHaveLength(0);

      const recovered = await redeemInvitation(db, {
        invitationId: invitation.id,
        rawToken,
        userId: "u-alice",
        verifiedEmail: "alice@example.com",
      }, { roles: PRODUCT_ROLE_SET });

      expect(recovered.alreadyAccepted).toBe(true);
      expect(recovered.membershipId.length).toBeGreaterThan(0);

      const membersAfter = await db
        .select()
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, "u-alice"));
      expect(membersAfter).toHaveLength(1);
      expect(membersAfter[0].userId).toBe("u-alice");
      expect(membersAfter[0].roleId).toBe("editor");
    });
  });

  it("rejects redemption by a different user after acceptance (lost race)", async () => {
    await withTestDb({ ddl: DDL, schema: testSchema }, async ({ db }) => {
      await seedWorkspace(db);
      const { invitation, rawToken } = await createInvitation(db, {
        id: "inv-1",
        workspaceId: "ws-1",
        email: "alice@example.com",
        roleId: "editor",
        invitedByUserId: "u-owner",
      }, { roles: PRODUCT_ROLE_SET });

      await redeemInvitation(db, {
        invitationId: invitation.id,
        rawToken,
        userId: "u-alice",
        verifiedEmail: "alice@example.com",
      }, { roles: PRODUCT_ROLE_SET });

      await expect(
        redeemInvitation(db, {
          invitationId: invitation.id,
          rawToken,
          userId: "u-someone-else",
          verifiedEmail: "alice@example.com",
        }, { roles: PRODUCT_ROLE_SET }),
      ).rejects.toThrow("Invitation is accepted");
    });
  });
});
