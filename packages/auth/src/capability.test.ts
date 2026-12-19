import { describe, expect, it } from "bun:test";

import {
  actorHasCapability,
  asCapabilityId,
  CapabilityDeniedError,
  requireActorCapability,
  type AuthorizationActor,
} from "./capability.js";
import { emailsMatch, normalizeEmail } from "./email.js";
import { ForbiddenError, InviteError, UnauthorizedError } from "./errors.js";
import { generateOpaqueToken, hashOpaqueToken, verifyOpaqueToken } from "./token.js";

describe("normalizeEmail", () => {
  it("lowercases and trims", () => {
    expect(normalizeEmail("  Ada@Example.COM ")).toBe("ada@example.com");
  });

  it("matches normalized emails", () => {
    expect(emailsMatch("Ada@Example.com", "ada@example.com")).toBe(true);
  });
});

describe("opaque tokens", () => {
  it("round-trips hash verification", () => {
    const token = generateOpaqueToken();
    const hash = hashOpaqueToken(token);
    expect(verifyOpaqueToken(token, hash)).toBe(true);
    expect(verifyOpaqueToken("wrong", hash)).toBe(false);
  });
});

describe("capability actor", () => {
  const actor: AuthorizationActor = {
    type: "session",
    userId: "u1",
    workspaceId: "w1",
    capabilities: new Set([asCapabilityId("members.invite")]),
  };

  it("checks membership", () => {
    expect(actorHasCapability(actor, "members.invite")).toBe(true);
    expect(actorHasCapability(actor, "calls.control")).toBe(false);
  });

  it("throws CapabilityDeniedError when missing", () => {
    expect(() => requireActorCapability(actor, "calls.control")).toThrow(CapabilityDeniedError);
  });
});

describe("errors", () => {
  it("exposes status codes", () => {
    expect(new UnauthorizedError().status).toBe(401);
    expect(new ForbiddenError().status).toBe(403);
    expect(new InviteError("expired", "INVITE_EXPIRED", 410).code).toBe("INVITE_EXPIRED");
  });
});
