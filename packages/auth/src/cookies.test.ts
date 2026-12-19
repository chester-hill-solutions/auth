import { describe, expect, it } from "bun:test";

import {
  mergeSetCookieHeaders,
  readSetCookiesFromHeaders,
} from "./cookies.js";

function setCookieValues(headers: Headers): string[] {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (getSetCookie) return getSetCookie.call(headers);
  return readSetCookiesFromHeaders(headers);
}

describe("mergeSetCookieHeaders", () => {
  it("appends every Set-Cookie value from getSetCookie when available", () => {
    const source = new Headers();
    Object.defineProperty(source, "getSetCookie", {
      value: () => ["session=fresh; Path=/", "csrf=rotated; Path=/"],
    });
    const target = new Headers();

    mergeSetCookieHeaders(target, source);

    expect(setCookieValues(target)).toEqual(["session=fresh; Path=/", "csrf=rotated; Path=/"]);
  });

  it("splits combined Set-Cookie fallback values safely", () => {
    const source = new Headers({
      "set-cookie":
        "session=fresh; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT, csrf=rotated; Path=/",
    });
    Object.defineProperty(source, "getSetCookie", { value: undefined });
    const target = new Headers();

    mergeSetCookieHeaders(target, source);

    expect(setCookieValues(target)).toEqual([
      "session=fresh; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT",
      "csrf=rotated; Path=/",
    ]);
  });
});

describe("cookieHeaderWithSetCookies", () => {
  it("merges refreshed cookies into the Cookie header", async () => {
    const { cookieHeaderWithSetCookies } = await import("./cookies.js");
    const source = new Headers();
    Object.defineProperty(source, "getSetCookie", {
      value: () => ["session=new; Path=/"],
    });
    expect(cookieHeaderWithSetCookies("session=old", source)).toContain("session=new");
  });
});
