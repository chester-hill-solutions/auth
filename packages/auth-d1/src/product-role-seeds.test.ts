import { describe, expect, it } from "bun:test";

import { invitationalRolesFor, PRODUCT_ROLE_RANKS } from "./product-role-seeds.js";

describe("invitationalRolesFor", () => {
  it("owner may invite admin/member/caller", () => {
    expect(invitationalRolesFor("owner")).toEqual(["admin", "member", "caller"]);
  });

  it("caller cannot invite", () => {
    expect(invitationalRolesFor("caller")).toEqual([]);
  });

  it("ranks order owner highest", () => {
    expect(PRODUCT_ROLE_RANKS.owner).toBeGreaterThan(PRODUCT_ROLE_RANKS.admin);
    expect(PRODUCT_ROLE_RANKS.admin).toBeGreaterThan(PRODUCT_ROLE_RANKS.member);
    expect(PRODUCT_ROLE_RANKS.member).toBeGreaterThan(PRODUCT_ROLE_RANKS.caller);
  });
});
