import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { authTrustedOrigins } from "./origin.js";
import {
  AuthConfigError,
  MIN_AUTH_SECRET_LENGTH,
  assertSecureAuthConfig,
  assertTrustedOrigin,
  secureCookieAttributes,
  withSecureAuthDefaults,
} from "./secure-defaults.js";
import { MIN_OPAQUE_TOKEN_BYTES, generateOpaqueToken } from "./token.js";

const SECRET = "test-secret-that-is-at-least-32-chars";
const ENV_KEYS = [
  "BETTER_AUTH_SECRET",
  "AUTH_SECRET",
  "APP_TRUSTED_ORIGINS",
  "APP_PUBLIC_ORIGIN",
  "RAILWAY_PUBLIC_DOMAIN",
] as const;

let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

const DEV = {
  mode: "development",
  allowInsecureLocalhostDevFallback: true,
} as const;

describe("secret validation", () => {
  it("requires a secret when none is configured or in the environment", () => {
    expect(() =>
      withSecureAuthDefaults({ baseURL: "https://app.example.com" })
    ).toThrow(AuthConfigError);
    expect(() =>
      withSecureAuthDefaults({ baseURL: "https://app.example.com" })
    ).toThrow(/secret \(BETTER_AUTH_SECRET \/ AUTH_SECRET\) is required/);
  });

  it("rejects a secret shorter than the minimum, accepts exactly the minimum", () => {
    expect(MIN_AUTH_SECRET_LENGTH).toBe(32);
    expect(() =>
      withSecureAuthDefaults({
        secret: "x".repeat(31),
        baseURL: "https://app.example.com",
      })
    ).toThrow(/at least 32 characters \(got 31\)/);
    expect(
      withSecureAuthDefaults({
        secret: "x".repeat(32),
        baseURL: "https://app.example.com",
      }).secret
    ).toBe("x".repeat(32));
  });

  it("rejects the public Better Auth fallback secret by name", () => {
    expect(() =>
      withSecureAuthDefaults({
        secret: "better-auth-secret-123456789",
        baseURL: "https://app.example.com",
      })
    ).toThrow(/public Better Auth fallback secret/);
  });

  it("resolves the secret from BETTER_AUTH_SECRET when the config omits it", () => {
    process.env.BETTER_AUTH_SECRET = SECRET;
    const resolved = withSecureAuthDefaults({
      baseURL: "https://app.example.com",
    });
    expect(resolved.secret).toBe(SECRET);
  });

  it("validates every versioned secrets entry", () => {
    expect(() =>
      withSecureAuthDefaults({
        secrets: [{ version: 1, value: "short" }],
        baseURL: "https://app.example.com",
      })
    ).toThrow(/secrets\[0\]\.value must be at least 32/);
    expect(
      withSecureAuthDefaults({
        secrets: [{ version: 1, value: SECRET }],
        baseURL: "https://app.example.com",
      }).secrets?.[0]?.value
    ).toBe(SECRET);
  });
});

describe("trustedOrigins", () => {
  it("derives origins from an https baseURL when none are given", () => {
    const resolved = withSecureAuthDefaults({
      secret: SECRET,
      baseURL: "https://app.example.com/",
    });
    expect(resolved.trustedOrigins).toEqual(["https://app.example.com"]);
  });

  it("requires origins: no baseURL and no trustedOrigins fails fast", () => {
    expect(() => withSecureAuthDefaults({ secret: SECRET })).toThrow(
      /trustedOrigins is required/
    );
  });

  it("merges and dedupes explicit origins with the baseURL origin", () => {
    const resolved = withSecureAuthDefaults({
      secret: SECRET,
      baseURL: "https://app.example.com",
      trustedOrigins: ["https://app.example.com", "https://admin.example.com/"],
    });
    expect(resolved.trustedOrigins).toEqual([
      "https://app.example.com",
      "https://admin.example.com",
    ]);
  });

  it("accepts an https wildcard origin", () => {
    expect(assertTrustedOrigin("https://*.example.com")).toBe(
      "https://*.example.com"
    );
  });

  it("refuses a bare wildcard, credentialed, and pathed origins", () => {
    expect(() => assertTrustedOrigin("*")).toThrow(/trusts every origin/);
    expect(() => assertTrustedOrigin("https://user@app.example.com")).toThrow(
      /must not embed credentials/
    );
    expect(() => assertTrustedOrigin("https://app.example.com/login")).toThrow(
      /without a path/
    );
  });

  it("refuses plaintext http for non-localhost hosts even in development", () => {
    expect(() =>
      withSecureAuthDefaults(
        { secret: SECRET, baseURL: "http://app.example.com" },
        DEV
      )
    ).toThrow(/non-localhost/);
  });

  it("refuses http://localhost by default with no synthesized fallback", () => {
    expect(() =>
      withSecureAuthDefaults({
        secret: SECRET,
        trustedOrigins: ["http://localhost:5173"],
      })
    ).toThrow(/allowInsecureLocalhostDevFallback/);
  });

  it("permits http://localhost only behind the loud development opt-in", () => {
    const resolved = withSecureAuthDefaults(
      { secret: SECRET, trustedOrigins: ["http://localhost:5173"] },
      DEV
    );
    expect(resolved.trustedOrigins).toEqual(["http://localhost:5173"]);
  });

  it("throws when the loud opt-in flag is set without development mode", () => {
    expect(() =>
      withSecureAuthDefaults(
        { secret: SECRET, trustedOrigins: ["http://localhost:5173"] },
        { allowInsecureLocalhostDevFallback: true }
      )
    ).toThrow(/development-only opt-in/);
  });

  it("preserves a function trustedOrigins and warns it cannot be validated", () => {
    const fn = () => ["https://app.example.com"];
    const warnings = assertSecureAuthConfig(
      { secret: SECRET, trustedOrigins: fn },
      DEV
    );
    expect(warnings.some((w) => w.includes("cannot validate"))).toBe(true);
    expect(
      withSecureAuthDefaults({ secret: SECRET, trustedOrigins: fn }, DEV)
        .trustedOrigins
    ).toBe(fn);
  });
});

describe("cookie hardening", () => {
  it("applies Secure/HttpOnly/SameSite=Lax and useSecureCookies in production", () => {
    const resolved = withSecureAuthDefaults({
      secret: SECRET,
      baseURL: "https://app.example.com",
    });
    expect(resolved.advanced?.defaultCookieAttributes).toEqual({
      secure: true,
      httpOnly: true,
      sameSite: "lax",
    });
    expect(resolved.advanced?.useSecureCookies).toBe(true);
  });

  it("preserves an explicit stricter SameSite choice", () => {
    const resolved = withSecureAuthDefaults({
      secret: SECRET,
      baseURL: "https://app.example.com",
      advanced: { defaultCookieAttributes: { sameSite: "strict" } },
    });
    expect(resolved.advanced?.defaultCookieAttributes?.sameSite).toBe("strict");
  });

  it("rejects explicit production downgrades", () => {
    const base = { secret: SECRET, baseURL: "https://app.example.com" };
    expect(() =>
      withSecureAuthDefaults({
        ...base,
        advanced: { defaultCookieAttributes: { secure: false } },
      })
    ).toThrow(/secure: false.*not accepted in production/);
    expect(() =>
      withSecureAuthDefaults({
        ...base,
        advanced: { defaultCookieAttributes: { httpOnly: false } },
      })
    ).toThrow(/httpOnly: false.*not accepted in production/);
    expect(() =>
      withSecureAuthDefaults({ ...base, advanced: { useSecureCookies: false } })
    ).toThrow(/useSecureCookies: false.*not accepted in production/);
  });

  it("requires Secure for SameSite=None and partitioned cookies", () => {
    expect(() =>
      secureCookieAttributes({ sameSite: "none", secure: false, ...DEV })
    ).toThrow(/SameSite=None requires the Secure/);
    expect(
      secureCookieAttributes({ sameSite: "none" }).secure
    ).toBe(true);
    expect(() =>
      secureCookieAttributes({ partitioned: true, secure: false, ...DEV })
    ).toThrow(/partitioned cookies require the Secure/);
  });

  it("fills and validates per-cookie attributes", () => {
    const resolved = withSecureAuthDefaults({
      secret: SECRET,
      baseURL: "https://app.example.com",
      advanced: {
        cookies: { session_token: { attributes: { maxAge: 60 } } },
      },
    });
    expect(resolved.advanced?.cookies?.session_token?.attributes).toEqual({
      maxAge: 60,
      secure: true,
      httpOnly: true,
      sameSite: "lax",
    });
    expect(() =>
      withSecureAuthDefaults({
        secret: SECRET,
        baseURL: "https://app.example.com",
        advanced: {
          cookies: { session_token: { attributes: { secure: false } } },
        },
      })
    ).toThrow(/advanced\.cookies\.session_token\.attributes sets secure: false/);
  });

  it("defaults Secure off only behind the development opt-in, HttpOnly stays on", () => {
    expect(secureCookieAttributes(DEV)).toEqual({
      secure: false,
      httpOnly: true,
      sameSite: "lax",
    });
  });

  it("rejects disableCSRFCheck/disableOriginCheck in production, warns in dev opt-in", () => {
    const base = { secret: SECRET, baseURL: "https://app.example.com" };
    expect(() =>
      withSecureAuthDefaults({ ...base, advanced: { disableOriginCheck: true } })
    ).toThrow(/disableOriginCheck: true.*not accepted in production/);
    const warnings = assertSecureAuthConfig(
      { ...base, advanced: { disableCSRFCheck: true } },
      DEV
    );
    expect(warnings.some((w) => w.includes("disableCSRFCheck"))).toBe(true);
  });
});

describe("withSecureAuthDefaults purity", () => {
  it("does not mutate the input config", () => {
    const input = {
      secret: SECRET,
      baseURL: "https://app.example.com",
      advanced: { defaultCookieAttributes: { sameSite: "strict" as const } },
    };
    const snapshot = JSON.stringify(input);
    withSecureAuthDefaults(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it("passes unknown config fields through untouched", () => {
    const resolved = withSecureAuthDefaults({
      secret: SECRET,
      baseURL: "https://app.example.com",
      emailAndPassword: { enabled: true },
    } as never);
    expect(
      (resolved as { emailAndPassword?: { enabled?: boolean } })
        .emailAndPassword?.enabled
    ).toBe(true);
  });
});

describe("strict authTrustedOrigins (auth/origin)", () => {
  it("fails closed when nothing is configured — no localhost fallback", () => {
    expect(() => authTrustedOrigins()).toThrow(AuthConfigError);
    expect(() => authTrustedOrigins()).toThrow(/no trusted origins are configured/);
    expect(() => authTrustedOrigins()).toThrow(/localhost:5173 fallback/);
  });

  it("returns validated APP_TRUSTED_ORIGINS plus the public origin", () => {
    process.env.APP_PUBLIC_ORIGIN = "https://campaign.example";
    process.env.APP_TRUSTED_ORIGINS = "https://campaign.example, https://other.example";
    expect(authTrustedOrigins()).toEqual([
      "https://campaign.example",
      "https://other.example",
    ]);
  });

  it("honors explicit origins over the environment", () => {
    process.env.APP_TRUSTED_ORIGINS = "https://env.example";
    expect(
      authTrustedOrigins({ explicit: ["https://explicit.example"] })
    ).toEqual(["https://explicit.example"]);
  });

  it("refuses http://localhost from the environment without the loud opt-in", () => {
    process.env.APP_TRUSTED_ORIGINS = "http://localhost:5173";
    expect(() => authTrustedOrigins()).toThrow(
      /allowInsecureLocalhostDevFallback/
    );
    expect(
      authTrustedOrigins({ allowInsecureLocalhostDevFallback: true })
    ).toEqual(["http://localhost:5173"]);
  });

  it("refuses a plaintext non-localhost public origin", () => {
    process.env.APP_PUBLIC_ORIGIN = "http://campaign-internal.example";
    expect(() => authTrustedOrigins()).toThrow(/non-localhost/);
  });
});

describe("generateOpaqueToken minimum entropy", () => {
  it("refuses byte lengths below 32 bytes and non-integers", () => {
    expect(MIN_OPAQUE_TOKEN_BYTES).toBe(32);
    expect(() => generateOpaqueToken(1)).toThrow(RangeError);
    expect(() => generateOpaqueToken(31)).toThrow(/>= 32/);
    expect(() => generateOpaqueToken(31.5)).toThrow(RangeError);
  });

  it("still mints tokens at the default and at 32 bytes", () => {
    expect(generateOpaqueToken().length).toBeGreaterThan(0);
    expect(generateOpaqueToken(32).length).toBeGreaterThan(0);
    expect(generateOpaqueToken(64).length).toBeGreaterThan(
      generateOpaqueToken(32).length
    );
  });
});