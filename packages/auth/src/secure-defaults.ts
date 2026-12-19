/**
 * Secure-by-default preset for a Better Auth auth() call.
 *
 * The dialect packages (auth-d1, auth-postgres) expose auth() as a
 * passthrough to betterAuth(config). Passthrough stays possible, but a
 * config that would silently downgrade — a missing/short secret, a missing
 * or plaintext trustedOrigins, unhardened cookies, disabled CSRF/origin
 * checks — now fails fast at construction instead of reaching production.
 *
 * Usage (dialect wiring):
 *
 *   export function auth(config) {
 *     return betterAuth(withSecureAuthDefaults(config));
 *   }
 *
 * Insecure choices remain reachable, but only as explicit options: pass
 * mode "development" together with the loudly named
 * allowInsecureLocalhostDevFallback: true to permit http://localhost
 * origins and non-Secure cookies on a developer machine. There is no
 * implicit localhost/http fallback anywhere in this module.
 */

/** Minimum secret length accepted for Better Auth signing/encryption keys. */
export const MIN_AUTH_SECRET_LENGTH = 32;

/** Better Auth's built-in public fallback secret. Never acceptable. */
const BETTER_AUTH_DEFAULT_SECRET = "better-auth-secret-123456789";

const LOCALHOST_SUFFIX = ".localhost";

export type SecureCookieSameSite = "lax" | "strict" | "none";

/**
 * Cookie attributes this preset manages. Structurally a subset of Better
 * Auth's CookieOptions (from better-call), so a resolved value can be
 * dropped into advanced.defaultCookieAttributes unchanged.
 */
export type AuthCookieAttributes = {
  secure: boolean;
  httpOnly: boolean;
  sameSite: SecureCookieSameSite;
  domain?: string;
  expires?: Date;
  maxAge?: number;
  path?: string;
  partitioned?: boolean;
  prefix?: "host" | "secure";
};

/** The config fields the preset reads. Everything else passes through untouched. */
export type SecureAuthConfigShape = {
  secret?: string | undefined;
  secrets?: readonly { version: number; value: string }[] | undefined;
  baseURL?: string | object | undefined;
  trustedOrigins?:
    | readonly string[]
    | ((request?: Request | undefined) => unknown)
    | undefined;
  advanced?:
    | {
        useSecureCookies?: boolean | undefined;
        disableCSRFCheck?: boolean | undefined;
        disableOriginCheck?: boolean | undefined;
        defaultCookieAttributes?: Partial<AuthCookieAttributes> | undefined;
        cookies?:
          | Record<
              string,
              {
                name?: string | undefined;
                attributes?: Partial<AuthCookieAttributes> | undefined;
              }
            >
          | undefined;
        [key: string]: unknown;
      }
    | undefined;
};

export type SecureAuthDefaultsOptions = {
  /**
   * Declare the environment. Defaults to "production": every downgrade
   * below is an error. "development" alone still does not permit
   * plaintext origins or cookies — see the opt-in flag.
   */
  mode?: "production" | "development";
  /**
   * LOUD development opt-in. Only valid together with mode "development".
   * Permits http://localhost / 127.0.0.1 / [::1] trusted origins and
   * non-Secure cookies, and records a warning for each. Never set this in
   * a production deployment: the preset throws if it is combined with the
   * default production mode.
   */
  allowInsecureLocalhostDevFallback?: boolean;
  /** Additional trusted origins, merged with the config's own and the baseURL origin. */
  trustedOrigins?: readonly string[];
  /** Default SameSite for cookies that do not set their own. Defaults to "lax". */
  sameSite?: SecureCookieSameSite;
  /** Receives a warning for every accepted insecure dev choice. No warning is logged by default. */
  onWarning?: (warning: string) => void;
};

/** Raised when an auth configuration would silently downgrade security. */
export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigError";
  }
}

type ResolvedMode = {
  production: boolean;
  devInsecure: boolean;
};

function resolveMode(options: SecureAuthDefaultsOptions | undefined): ResolvedMode {
  const mode = options?.mode ?? "production";
  const loudFlag = options?.allowInsecureLocalhostDevFallback ?? false;
  if (loudFlag && mode !== "development") {
    throw new AuthConfigError(
      "allowInsecureLocalhostDevFallback is a development-only opt-in: pair it with " +
        'mode: "development" on a developer machine. It must never be set for a ' +
        "production deployment."
    );
  }
  return { production: mode === "production", devInsecure: loudFlag };
}

function isLocalhostHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(LOCALHOST_SUFFIX) ||
    host === "127.0.0.1" ||
    host === "::1"
  );
}

function envSecret(): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process;
  return proc?.env?.BETTER_AUTH_SECRET ?? proc?.env?.AUTH_SECRET;
}

function assertSecretValue(value: unknown, source: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new AuthConfigError(
      `${source} is required: set a secret of at least ${MIN_AUTH_SECRET_LENGTH} characters ` +
        "(generate one with `openssl rand -base64 32`). There is no default secret."
    );
  }
  if (value === BETTER_AUTH_DEFAULT_SECRET) {
    throw new AuthConfigError(
      `${source} is the public Better Auth fallback secret (${BETTER_AUTH_DEFAULT_SECRET}); ` +
        `set your own secret of at least ${MIN_AUTH_SECRET_LENGTH} characters.`
    );
  }
  if (value.length < MIN_AUTH_SECRET_LENGTH) {
    throw new AuthConfigError(
      `${source} must be at least ${MIN_AUTH_SECRET_LENGTH} characters (got ${value.length}). ` +
        "Generate one with `openssl rand -base64 32`."
    );
  }
}

/**
 * Validate one trusted origin and return it normalized (no trailing slash,
 * no path). https:// is always accepted. http:// is accepted only for
 * localhost hosts when allowHttpLocalhost is set — callers pass that only
 * behind the loud development opt-in. Wildcard hosts such as
 * https://*.example.com are accepted and validated like any other origin.
 */
export function assertTrustedOrigin(
  origin: string,
  options?: { allowHttpLocalhost?: boolean }
): string {
  if (typeof origin !== "string" || origin.trim().length === 0) {
    throw new AuthConfigError("trustedOrigins entries must be non-empty origin strings.");
  }
  const trimmed = origin.trim().replace(/\/+$/, "");

  if (trimmed === "*") {
    throw new AuthConfigError(
      'trustedOrigins entry "*" trusts every origin and is not accepted. Name the exact origins.'
    );
  }

  if (trimmed.includes("*")) {
    const wildcard = /^(https?):\/\/\*\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)(:\d+)?$/i.exec(trimmed);
    if (!wildcard) {
      throw new AuthConfigError(
        `trustedOrigins entry "${origin}" is not a valid origin or https://*.domain wildcard.`
      );
    }
    const scheme = wildcard[1];
    if (scheme.toLowerCase() === "http" && !options?.allowHttpLocalhost) {
      throw new AuthConfigError(
        `trustedOrigins entry "${origin}" uses plaintext http. Use https, or (development only) ` +
          'pair http://localhost origins with mode: "development" and ' +
          "allowInsecureLocalhostDevFallback: true."
      );
    }
    return trimmed.toLowerCase();
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new AuthConfigError(
      `trustedOrigins entry "${origin}" is not an absolute URL. Use an origin such as "https://app.example.com".`
    );
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new AuthConfigError(
      `trustedOrigins entry "${origin}" must use https (or http://localhost in development).`
    );
  }
  if (url.username || url.password) {
    throw new AuthConfigError(`trustedOrigins entry "${origin}" must not embed credentials.`);
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new AuthConfigError(
      `trustedOrigins entry "${origin}" must be an origin without a path, query, or fragment.`
    );
  }
  if (url.protocol === "http:") {
    if (!isLocalhostHost(url.hostname)) {
      throw new AuthConfigError(
        `trustedOrigins entry "${origin}" uses plaintext http for a non-localhost host. ` +
          "Production origins must be https."
      );
    }
    if (!options?.allowHttpLocalhost) {
      throw new AuthConfigError(
        `trustedOrigins entry "${origin}" is a plaintext localhost origin. Refusing it by default: ` +
          'set mode: "development" and allowInsecureLocalhostDevFallback: true to opt in ' +
          "explicitly on a developer machine, or use an https origin."
      );
    }
  }
  return url.origin;
}

function assertNoDowngrade(
  what: string,
  mode: ResolvedMode,
  warnings: string[]
): void {
  if (mode.production) {
    throw new AuthConfigError(
      `${what} downgrades security and is not accepted in production mode. ` +
        'Remove it, or — on a developer machine only — set mode: "development" and ' +
        "allowInsecureLocalhostDevFallback: true."
    );
  }
  if (!mode.devInsecure) {
    throw new AuthConfigError(
      `${what} downgrades security. It requires the explicit development opt-in: ` +
        'mode: "development" and allowInsecureLocalhostDevFallback: true.'
    );
  }
  warnings.push(`${what} is insecure and allowed only by the development opt-in.`);
}

const SAME_SITE_VALUES: readonly SecureCookieSameSite[] = ["lax", "strict", "none"];

function normalizeSameSite(value: unknown, where: string): SecureCookieSameSite {
  if (typeof value === "string") {
    const lowered = value.toLowerCase() as SecureCookieSameSite;
    if (SAME_SITE_VALUES.includes(lowered)) return lowered;
  }
  throw new AuthConfigError(
    `${where}: sameSite must be "lax", "strict", or "none" (got ${JSON.stringify(value)}).`
  );
}

function resolveCookieAttributes(
  explicit: Partial<AuthCookieAttributes> | undefined,
  where: string,
  mode: ResolvedMode,
  options: SecureAuthDefaultsOptions | undefined,
  warnings: string[]
): AuthCookieAttributes {
  const secureDefault = !mode.devInsecure;
  if (explicit?.secure === false) {
    assertNoDowngrade(`${where} sets secure: false`, mode, warnings);
  }
  if (explicit?.httpOnly === false) {
    assertNoDowngrade(`${where} sets httpOnly: false`, mode, warnings);
  }

  const secure = explicit?.secure ?? secureDefault;
  const httpOnly = explicit?.httpOnly ?? true;
  const sameSite = normalizeSameSite(
    explicit?.sameSite ?? options?.sameSite ?? "lax",
    where
  );

  if (sameSite === "none" && !secure) {
    throw new AuthConfigError(
      `${where}: SameSite=None requires the Secure attribute; browsers reject it otherwise.`
    );
  }
  if (explicit?.partitioned === true && !secure) {
    throw new AuthConfigError(
      `${where}: partitioned cookies require the Secure attribute.`
    );
  }

  return { ...explicit, secure, httpOnly, sameSite };
}

/**
 * The hardened cookie attributes this preset applies: Secure and HttpOnly
 * always in production, SameSite=Lax unless overridden (Strict/None are
 * explicit caller choices; None requires Secure). In development behind
 * the loud opt-in, Secure defaults off so plain http://localhost works;
 * HttpOnly stays on.
 */
export function secureCookieAttributes(
  options?: SecureAuthDefaultsOptions & {
    secure?: boolean;
    httpOnly?: boolean;
    partitioned?: boolean;
  }
): AuthCookieAttributes {
  const mode = resolveMode(options);
  const warnings: string[] = [];
  const attributes = resolveCookieAttributes(
    {
      secure: options?.secure,
      httpOnly: options?.httpOnly,
      sameSite: options?.sameSite,
      partitioned: options?.partitioned,
    },
    "cookie attributes",
    mode,
    options,
    warnings
  );
  for (const warning of warnings) options?.onWarning?.(warning);
  return attributes;
}

function baseUrlOrigin(baseURL: unknown): string | undefined {
  if (typeof baseURL !== "string" || baseURL.length === 0) return undefined;
  let url: URL;
  try {
    url = new URL(baseURL);
  } catch {
    throw new AuthConfigError(
      `baseURL "${baseURL}" is not an absolute URL. Set an https origin such as "https://app.example.com".`
    );
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new AuthConfigError(`baseURL "${baseURL}" must use https (or http://localhost in development).`);
  }
  return url.origin;
}

function applySecureDefaults(
  config: SecureAuthConfigShape,
  options: SecureAuthDefaultsOptions | undefined
): { config: Record<string, unknown>; warnings: string[] } {
  const mode = resolveMode(options);
  const warnings: string[] = [];
  const copy: Record<string, unknown> = {
    ...(config as Record<string, unknown>),
  };

  // Secret: presence + minimum length, fail fast. Env is Better Auth's own
  // fallback chain (BETTER_AUTH_SECRET, then AUTH_SECRET), resolved
  // explicitly so a missing secret stops construction instead of falling
  // back to Better Auth's public placeholder.
  const secrets = config.secrets;
  if (secrets !== undefined) {
    if (!Array.isArray(secrets)) {
      throw new AuthConfigError("secrets must be an array of { version, value } entries.");
    }
    secrets.forEach((entry, index) => {
      assertSecretValue(entry?.value, `secrets[${index}].value`);
    });
  }
  if (config.secret !== undefined) {
    assertSecretValue(config.secret, "secret");
  } else if (!secrets || secrets.length === 0) {
    const fromEnv = envSecret();
    assertSecretValue(fromEnv, "secret (BETTER_AUTH_SECRET / AUTH_SECRET)");
    copy.secret = fromEnv;
  }

  // Trusted origins: explicit, derived from baseURL, or an error.
  // No localhost fallback is ever synthesized.
  const existing = config.trustedOrigins;
  const baseOrigin = baseUrlOrigin(config.baseURL);
  if (typeof existing === "function") {
    if (options?.trustedOrigins && options.trustedOrigins.length > 0) {
      throw new AuthConfigError(
        "trustedOrigins is a function in the config and options.trustedOrigins was also given; pass only one."
      );
    }
    warnings.push(
      "trustedOrigins is a function; the preset cannot validate the origins it returns. " +
        "Ensure it returns only https origins (http://localhost only behind the development opt-in)."
    );
    if (baseOrigin) {
      assertTrustedOrigin(baseOrigin, { allowHttpLocalhost: mode.devInsecure });
    }
  } else {
    const candidates: string[] = [
      ...(Array.isArray(existing) ? existing : []),
      ...(options?.trustedOrigins ?? []),
      ...(baseOrigin ? [baseOrigin] : []),
    ];
    const validated = candidates.map((origin) =>
      assertTrustedOrigin(origin, { allowHttpLocalhost: mode.devInsecure })
    );
    const unique = [...new Set(validated)];
    if (unique.length === 0) {
      throw new AuthConfigError(
        "trustedOrigins is required: set trustedOrigins, an https baseURL, or options.trustedOrigins. " +
          'There is no localhost/http fallback; http://localhost requires mode: "development" and ' +
          "allowInsecureLocalhostDevFallback: true."
      );
    }
    copy.trustedOrigins = unique;
  }

  // Advanced flags + cookies.
  const advancedIn = (config.advanced ?? {}) as Record<string, unknown>;
  const advancedOut: Record<string, unknown> = { ...advancedIn };

  if (advancedIn.disableCSRFCheck === true) {
    assertNoDowngrade("advanced.disableCSRFCheck: true", mode, warnings);
  }
  if (advancedIn.disableOriginCheck === true) {
    assertNoDowngrade("advanced.disableOriginCheck: true", mode, warnings);
  }

  if (advancedIn.useSecureCookies === false) {
    assertNoDowngrade("advanced.useSecureCookies: false", mode, warnings);
  }
  advancedOut.useSecureCookies =
    typeof advancedIn.useSecureCookies === "boolean"
      ? advancedIn.useSecureCookies
      : !mode.devInsecure;

  const defaultAttrsIn = advancedIn.defaultCookieAttributes as
    | Partial<AuthCookieAttributes>
    | undefined;
  advancedOut.defaultCookieAttributes = resolveCookieAttributes(
    defaultAttrsIn,
    "advanced.defaultCookieAttributes",
    mode,
    options,
    warnings
  );

  const cookiesIn = advancedIn.cookies as
    | Record<string, { name?: string; attributes?: Partial<AuthCookieAttributes> }>
    | undefined;
  if (cookiesIn !== undefined) {
    if (typeof cookiesIn !== "object" || cookiesIn === null || Array.isArray(cookiesIn)) {
      throw new AuthConfigError("advanced.cookies must be an object keyed by cookie name/key.");
    }
    const cookiesOut: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(cookiesIn)) {
      cookiesOut[key] = {
        ...entry,
        attributes: resolveCookieAttributes(
          entry?.attributes,
          `advanced.cookies.${key}.attributes`,
          mode,
          options,
          warnings
        ),
      };
    }
    advancedOut.cookies = cookiesOut;
  }

  copy.advanced = advancedOut;
  return { config: copy, warnings };
}

/**
 * Validate config against the secure defaults and return the warnings for
 * insecure choices accepted only behind the development opt-in. Throws
 * AuthConfigError on any production downgrade. The input is not modified;
 * use withSecureAuthDefaults to get the filled config.
 */
export function assertSecureAuthConfig(
  config: SecureAuthConfigShape,
  options?: SecureAuthDefaultsOptions
): string[] {
  const { warnings } = applySecureDefaults(config, options);
  for (const warning of warnings) options?.onWarning?.(warning);
  return warnings;
}

/**
 * Return a copy of config with secure defaults applied: secret validated
 * (minimum MIN_AUTH_SECRET_LENGTH characters, resolved from
 * BETTER_AUTH_SECRET/AUTH_SECRET when absent), trustedOrigins
 * required-or-derived (never a localhost fallback), and hardened cookie
 * attributes (Secure/HttpOnly/SameSite=Lax by default in production). The
 * input object is not mutated. Insecure choices are errors in production;
 * in development they require allowInsecureLocalhostDevFallback: true and
 * are reported via options.onWarning.
 */
export function withSecureAuthDefaults<const C extends SecureAuthConfigShape>(
  config: C,
  options?: SecureAuthDefaultsOptions
): C {
  const { config: copy, warnings } = applySecureDefaults(config, options);
  for (const warning of warnings) options?.onWarning?.(warning);
  return copy as C;
}