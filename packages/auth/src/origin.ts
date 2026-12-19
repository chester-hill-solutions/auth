/**
 * The public origin of the application.
 *
 * The app-origin package owns appPublicOrigin, absoluteAppUrl, and
 * MissingPublicOriginError, and it holds the behaviour cases for them.
 * This module keeps the subpath of the auth package, so every consumer of
 * it keeps working.
 *
 * authTrustedOrigins is deliberately NOT re-exported from app-origin here:
 * that helper defaults to http://localhost:5173 when nothing is configured,
 * which silently trusts a plaintext localhost origin in production. The
 * strict version below fails closed instead — origins come from the
 * explicit option, APP_PUBLIC_ORIGIN/RAILWAY_PUBLIC_DOMAIN, or
 * APP_TRUSTED_ORIGINS, and http://localhost is accepted only behind the
 * loudly named development opt-in.
 */
import {
  absoluteAppUrl,
  appPublicOrigin,
  MissingPublicOriginError,
} from "@chester-hill-solutions/app-origin";

import { AuthConfigError, assertTrustedOrigin } from "./secure-defaults.js";

export { absoluteAppUrl, appPublicOrigin, MissingPublicOriginError };

export type StrictTrustedOriginsOptions = {
  /**
   * Explicit origins. When non-empty these win over the environment;
   * either way every origin is validated (https, or http://localhost only
   * behind allowInsecureLocalhostDevFallback).
   */
  explicit?: readonly string[];
  /**
   * LOUD development opt-in: permit http://localhost / 127.0.0.1 / [::1]
   * origins. Never set this for a production deployment.
   */
  allowInsecureLocalhostDevFallback?: boolean;
};

/**
 * The origins Better Auth may trust, resolved strictly:
 * explicit origins if given, otherwise the public origin plus
 * APP_TRUSTED_ORIGINS from the environment. Throws AuthConfigError when
 * nothing is configured — there is no localhost fallback. A configured
 * plaintext http:// origin for a non-localhost host also throws.
 */
export function authTrustedOrigins(
  options: StrictTrustedOriginsOptions = {}
): string[] {
  const allowHttpLocalhost = options.allowInsecureLocalhostDevFallback ?? false;
  const fromEnv = (process.env.APP_TRUSTED_ORIGINS ?? "")
    .split(/[,;\s]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const publicOrigin = appPublicOrigin();
  const candidates =
    options.explicit && options.explicit.length > 0
      ? [...options.explicit]
      : [...(publicOrigin ? [publicOrigin] : []), ...fromEnv];

  if (candidates.length === 0) {
    throw new AuthConfigError(
      "authTrustedOrigins: no trusted origins are configured. Set APP_TRUSTED_ORIGINS " +
        "(or APP_PUBLIC_ORIGIN / RAILWAY_PUBLIC_DOMAIN), or pass explicit origins. " +
        "Refusing the old http://localhost:5173 fallback: an unconfigured production " +
        "deploy must fail closed, not trust localhost."
    );
  }
  const validated = candidates.map((origin) =>
    assertTrustedOrigin(origin, { allowHttpLocalhost })
  );
  return [...new Set(validated)];
}