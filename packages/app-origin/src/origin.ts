/**
 * The public origin of a deployed application.
 *
 * The public origin is the address that a browser uses to reach the
 * application. It is the base of every absolute link that the application
 * sends, and it is the value that the origin of a request must match.
 *
 * On Railway the platform publishes the public domain as a host name without a
 * scheme, so the helper adds the scheme. A trailing slash is removed, because
 * a browser sends the origin without one, and a request origin must compare
 * equal to the configured origin.
 *
 * Trusted origins fail closed. There is no implicit localhost trust: a
 * plaintext http:// loopback origin is accepted only behind the explicit
 * development opt-in `allowInsecureLocalhostDevFallback`, and an http://
 * origin for any other host is always refused. A configuration that names
 * no origin at all throws instead of falling back to a developer origin.
 */

/** The public origin, or an empty string when no host has configured one. */
export function appPublicOrigin(): string {
  const railway = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railway) {
    if (/^https?:\/\//i.test(railway)) return railway.replace(/\/$/, "");
    return `https://${railway.replace(/\/$/, "")}`;
  }
  const fromApp = process.env.APP_PUBLIC_ORIGIN?.trim();
  if (fromApp) return fromApp.replace(/\/$/, "");
  return "";
}

/**
 * The one origin that exists only behind the development opt-in. Nothing in
 * this package trusts it implicitly: it is synthesized only when the caller
 * passes `allowInsecureLocalhostDevFallback: true` and no origin is
 * otherwise configured.
 */
const INSECURE_LOCALHOST_DEV_FALLBACK = "http://localhost:5173";
const LOOPBACK_IPV4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

export type AuthTrustedOriginsOptions = {
  /**
   * Origins used when APP_TRUSTED_ORIGINS is not set. Every fallback origin
   * is validated like a configured one, so a plaintext http:// fallback is
   * refused unless the development opt-in below is also set.
   */
  fallback?: string;
  /**
   * LOUD development opt-in: permit plaintext http:// loopback origins
   * (localhost, *.localhost, 127.0.0.0/8, [::1]) and, when nothing else is
   * configured, synthesize http://localhost:5173. Never set this for a
   * production deployment; production-shaped configurations without it
   * reject loopback/http origins and fail closed.
   */
  allowInsecureLocalhostDevFallback?: boolean;
};

/** Raised when trusted origins are unconfigured, malformed, or insecure. */
export class TrustedOriginsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrustedOriginsConfigError";
  }
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    LOOPBACK_IPV4.test(host)
  );
}

function assertTrustedOrigin(
  value: string,
  allowInsecureLocalhostDevFallback: boolean
): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (trimmed === "*") {
    throw new TrustedOriginsConfigError(
      'authTrustedOrigins: "*" trusts every origin and is not accepted. Name the exact origins.'
    );
  }
  if (trimmed.includes("*")) {
    const wildcard =
      /^(https?):\/\/\*\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)(:\d+)?$/i.exec(trimmed);
    if (!wildcard) {
      throw new TrustedOriginsConfigError(
        `authTrustedOrigins: "${value}" is not a valid origin or https://*.domain wildcard.`
      );
    }
    if (wildcard[1]?.toLowerCase() === "http") {
      throw new TrustedOriginsConfigError(
        `authTrustedOrigins: "${value}" uses plaintext http. Use https for wildcard origins.`
      );
    }
    return trimmed.toLowerCase();
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new TrustedOriginsConfigError(
      `authTrustedOrigins: "${value}" is not an absolute origin. Use an origin such as "https://app.example.com".`
    );
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TrustedOriginsConfigError(
      `authTrustedOrigins: "${value}" must use https (or http://localhost in development behind allowInsecureLocalhostDevFallback).`
    );
  }
  if (url.username || url.password) {
    throw new TrustedOriginsConfigError(
      `authTrustedOrigins: "${value}" must not embed credentials.`
    );
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new TrustedOriginsConfigError(
      `authTrustedOrigins: "${value}" must be an origin without a path, query, or fragment.`
    );
  }
  if (url.protocol === "http:") {
    if (!isLoopbackHost(url.hostname)) {
      throw new TrustedOriginsConfigError(
        `authTrustedOrigins: "${value}" uses plaintext http for a non-localhost host. Production origins must be https.`
      );
    }
    if (!allowInsecureLocalhostDevFallback) {
      throw new TrustedOriginsConfigError(
        `authTrustedOrigins: "${value}" is a plaintext localhost origin. Refusing it by default: ` +
          "pass { allowInsecureLocalhostDevFallback: true } for local development only, or use an https origin."
      );
    }
  }
  return url.origin;
}

/**
 * The origins that a redirect may use. The list holds the public origin and
 * the origins that the host configured, each validated and normalized to a
 * bare origin. When APP_TRUSTED_ORIGINS is unset the caller's fallback is
 * used instead; when neither is set there is no implicit localhost trust.
 *
 * The string form is kept for callers that already pass a fallback origin:
 * `authTrustedOrigins("https://fallback.example")`. New callers should pass
 * the options object so the development opt-in is visible at the call site.
 *
 * @throws TrustedOriginsConfigError when no origin is configured (without
 *   the development opt-in), when an origin is malformed, or when an origin
 *   is plaintext http without the opt-in (loopback) or at all (non-loopback).
 */
export function authTrustedOrigins(
  options: AuthTrustedOriginsOptions | string = {}
): string[] {
  const resolved: AuthTrustedOriginsOptions =
    typeof options === "string" ? { fallback: options } : options;
  const allowInsecureLocalhostDevFallback =
    resolved.allowInsecureLocalhostDevFallback ?? false;
  const configured = (
    process.env.APP_TRUSTED_ORIGINS ??
    resolved.fallback ??
    (allowInsecureLocalhostDevFallback ? INSECURE_LOCALHOST_DEV_FALLBACK : "")
  )
    .split(/[,;\s]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const publicOrigin = appPublicOrigin();
  const candidates = publicOrigin ? [publicOrigin, ...configured] : configured;
  if (candidates.length === 0) {
    throw new TrustedOriginsConfigError(
      "authTrustedOrigins: no trusted origins are configured. Set APP_PUBLIC_ORIGIN " +
        "(or RAILWAY_PUBLIC_DOMAIN), or APP_TRUSTED_ORIGINS. Refusing the implicit " +
        "http://localhost:5173 fallback: an unconfigured deploy must fail closed. " +
        "For local development only, pass { allowInsecureLocalhostDevFallback: true }."
    );
  }
  return [
    ...new Set(
      candidates.map((origin) =>
        assertTrustedOrigin(origin, allowInsecureLocalhostDevFallback)
      )
    ),
  ];
}

/** Raised when an absolute app URL is needed and no public origin is configured. */
export class MissingPublicOriginError extends Error {
  constructor() {
    super(
      "No public origin is configured: set APP_PUBLIC_ORIGIN (or RAILWAY_PUBLIC_DOMAIN) so an absolute app URL is built from the configured origin instead of the request"
    );
    this.name = "MissingPublicOriginError";
  }
}

/**
 * An absolute address of the application.
 *
 * The origin comes from the configuration alone. A request carries the origin
 * the caller reached the application on, so a Host header would decide where an
 * authentication link points; that is a trust decision, and it is not the
 * request's to make. When no origin is configured the call fails closed rather
 * than falling back to the request's origin.
 *
 * The resolved URL must also stay on that configured origin. Protocol-relative,
 * backslash and whitespace forms are checked after URL parsing, not by a prefix rule.
 * The request parameter is kept for callers that already pass one, and it is
 * never read: callers that have no Request (email, cron, CLI jobs) must pass a
 * dummy `new Request(...)`; its origin has no effect on the result. Removing
 * the parameter would break every existing caller, including the auth
 * package's re-export, so the trap is documented rather than silently sprung.
 */
export function absoluteAppUrl(_request: Request, pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const origin = appPublicOrigin();
  if (!origin) {
    throw new MissingPublicOriginError();
  }
  const base = new URL(origin);
  const resolved = new URL(path, base);
  if (resolved.origin !== base.origin) {
    throw new TypeError("absoluteAppUrl: the path must stay on the application's origin");
  }
  return resolved.href;
}