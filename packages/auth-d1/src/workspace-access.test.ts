import { describe, expect, it } from "bun:test";

import { hasMinRole, ROLE_HIERARCHY } from "./workspace-access.js";

describe("hasMinRole", () => {
  it("admin >= admin", () => expect(hasMinRole("admin", "admin")).toBe(true));
  it("admin >= editor", () => expect(hasMinRole("admin", "editor")).toBe(true));
  it("admin >= sender", () => expect(hasMinRole("admin", "sender")).toBe(true));
  it("editor >= editor", () => expect(hasMinRole("editor", "editor")).toBe(true));
  it("editor < admin", () => expect(hasMinRole("editor", "admin")).toBe(false));
  it("sender < editor", () => expect(hasMinRole("sender", "editor")).toBe(false));
  it("sender >= sender", () => expect(hasMinRole("sender", "sender")).toBe(true));
});

describe("ROLE_HIERARCHY", () => {
  it("has correct ordering", () => {
    expect(ROLE_HIERARCHY.sender).toBe(0);
    expect(ROLE_HIERARCHY.editor).toBe(1);
    expect(ROLE_HIERARCHY.admin).toBe(2);
  });
});
