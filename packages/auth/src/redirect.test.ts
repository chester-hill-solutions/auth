import { describe, expect, it } from "bun:test";

import {
  loginUrlWithContinue,
  requestPathAndSearch,
  safePostLoginRedirectPath,
} from "./redirect.js";

const origin = "https://app.example";

function req(url: string): Request {
  return new Request(url);
}

describe("safePostLoginRedirectPath", () => {
  it("allows same-origin path and search", () => {
    expect(safePostLoginRedirectPath(req(`${origin}/`), "/workspaces/c1?tab=a")).toBe(
      "/workspaces/c1?tab=a",
    );
  });

  it("allows /start for list-ID deep links", () => {
    expect(safePostLoginRedirectPath(req(`${origin}/`), "/start?code=000042")).toBe(
      "/start?code=000042",
    );
  });

  it("returns null for empty or non-path values", () => {
    expect(safePostLoginRedirectPath(req(`${origin}/`), null)).toBeNull();
    expect(safePostLoginRedirectPath(req(`${origin}/`), "https://evil.test/")).toBeNull();
    expect(safePostLoginRedirectPath(req(`${origin}/`), "//evil.test/")).toBeNull();
  });

  it("rejects sign-in targets to avoid loops", () => {
    expect(safePostLoginRedirectPath(req(`${origin}/`), "/")).toBeNull();
    expect(safePostLoginRedirectPath(req(`${origin}/`), "/login")).toBeNull();
    expect(safePostLoginRedirectPath(req(`${origin}/`), "/login?redirectTo=%2F")).toBeNull();
  });

  it("rejects backslashes", () => {
    expect(safePostLoginRedirectPath(req(`${origin}/`), "/foo\\bar")).toBeNull();
  });

  it("respects custom blocked paths", () => {
    expect(
      safePostLoginRedirectPath(req(`${origin}/`), "/signin", {
        blockedPaths: ["/signin"],
      }),
    ).toBeNull();
    expect(
      safePostLoginRedirectPath(req(`${origin}/`), "/dashboard", {
        blockedPaths: ["/signin"],
      }),
    ).toBe("/dashboard");
  });
});

describe("loginUrlWithContinue", () => {
  it("encodes path and search", () => {
    expect(loginUrlWithContinue(req(`${origin}/workspaces/x/walks?y=1`))).toBe(
      "/?redirectTo=%2Fworkspaces%2Fx%2Fwalks%3Fy%3D1",
    );
  });

  it("supports custom login path", () => {
    expect(
      loginUrlWithContinue(req(`${origin}/protected`), { loginPath: "/login" }),
    ).toBe("/login?redirectTo=%2Fprotected");
  });

  it("encodes normalized url when provided via options", () => {
    const request = req(`${origin}/workspaces/x.data`);
    const normalized = new URL(`${origin}/workspaces/x?y=1`);
    expect(loginUrlWithContinue(request, { url: normalized })).toBe(
      "/?redirectTo=%2Fworkspaces%2Fx%3Fy%3D1",
    );
  });

  it("accepts url via RedirectOptions", () => {
    const request = req(`${origin}/workspaces/x.data`);
    const normalized = new URL(`${origin}/workspaces/x`);
    expect(loginUrlWithContinue(request, { url: normalized, loginPath: "/login" })).toBe(
      "/login?redirectTo=%2Fworkspaces%2Fx",
    );
  });
});

describe("requestPathAndSearch", () => {
  it("returns pathname and search", () => {
    expect(requestPathAndSearch(req(`${origin}/a/b?c=d`))).toBe("/a/b?c=d");
  });

  it("prefers normalized url over raw request.url (React Router v8 data requests)", () => {
    const request = req(`${origin}/workspaces/x.data?tab=1`);
    const normalized = new URL(`${origin}/workspaces/x?tab=1`);
    expect(requestPathAndSearch(request, normalized)).toBe("/workspaces/x?tab=1");
  });
});
