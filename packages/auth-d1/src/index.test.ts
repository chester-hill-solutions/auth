import { describe, expect, it } from "bun:test";
import { splitSetCookieHeader } from "better-auth/cookies";

import { mergeAuthSetCookieHeaders } from "./index.js";

function setCookieValues(headers: Headers): string[] {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (getSetCookie) return getSetCookie.call(headers);
  return splitSetCookieHeader(headers.get("set-cookie") ?? "");
}

describe("mergeAuthSetCookieHeaders", () => {
  it("appends every Set-Cookie value from getSetCookie when available", () => {
    const source = new Headers();
    Object.defineProperty(source, "getSetCookie", {
      value: () => ["session=fresh; Path=/", "csrf=rotated; Path=/"],
    });
    const target = new Headers();

    mergeAuthSetCookieHeaders(target, source);

    expect(setCookieValues(target)).toEqual(["session=fresh; Path=/", "csrf=rotated; Path=/"]);
  });

  it("splits combined Set-Cookie fallback values safely", () => {
    const source = new Headers({
      "set-cookie":
        "session=fresh; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT, csrf=rotated; Path=/",
    });
    Object.defineProperty(source, "getSetCookie", { value: undefined });
    const target = new Headers();

    mergeAuthSetCookieHeaders(target, source);

    expect(setCookieValues(target)).toEqual([
      "session=fresh; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT",
      "csrf=rotated; Path=/",
    ]);
  });
});

describe("userFromSignInResponse", () => {
  it("parses user from sign-in response", async () => {
    const { userFromSignInResponse } = await import("./index.js");
    expect(
      userFromSignInResponse({
        response: { user: { id: "u1", email: "a@b.c", emailVerified: true } },
      }),
    ).toEqual({ id: "u1", email: "a@b.c", name: null, emailVerified: true });
    expect(userFromSignInResponse(null)).toBeNull();
    expect(userFromSignInResponse({ response: { user: { id: "u1" } } })).toBeNull();
  });
});
