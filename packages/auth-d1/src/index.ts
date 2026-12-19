import { betterAuth } from "better-auth";
import type { BetterAuthOptions } from "better-auth";
import { splitSetCookieHeader } from "better-auth/cookies";

import type { AuthUser, SessionReader } from "@chester-hill-solutions/auth";
import { mergeSetCookieHeaders } from "@chester-hill-solutions/auth/cookies";

export type AuthConfig = BetterAuthOptions;

type ParsedSessionUser = {
  id: string;
  email?: string;
  name?: string | null;
  emailVerified?: boolean | null;
};

type GetSessionWithHeadersResult = {
  headers: Headers;
  response: {
    user?: ParsedSessionUser;
  } | null;
};

/** Minimal surface required for session reads (accepts any configured auth instance). */
export type AuthSessionSource = {
  api: {
    getSession: (input: {
      headers: Headers;
      returnHeaders: true;
    }) => Promise<GetSessionWithHeadersResult | unknown>;
  };
};

function parseGetSessionResult(result: unknown): GetSessionWithHeadersResult {
  if (!result || typeof result !== "object") {
    return { headers: new Headers(), response: null };
  }
  const record = result as Record<string, unknown>;
  const headers = record.headers instanceof Headers ? record.headers : new Headers();
  const response = record.response;
  if (response === null || response === undefined) {
    return { headers, response: null };
  }
  if (typeof response !== "object") {
    return { headers, response: null };
  }
  const user = (response as { user?: unknown }).user;
  if (!user || typeof user !== "object") {
    return { headers, response: null };
  }
  const u = user as ParsedSessionUser;
  if (!u.id) {
    return { headers, response: null };
  }
  return {
    headers,
    response: {
      user: {
        id: u.id,
        email: u.email,
        name: u.name ?? null,
        emailVerified: u.emailVerified ?? null,
      },
    },
  };
}

/** Full configured auth instance (for app-level `auth.api.*` typing). */
export type AuthInstance = ReturnType<typeof betterAuth>;

export function auth<const O extends BetterAuthOptions>(config: O) {
  return betterAuth(config);
}

type HeadersWithSetCookieList = Headers & {
  getSetCookie?: () => string[];
};

function readAuthSetCookiesFromHeaders(sourceHeaders: Headers): string[] {
  const getSetCookie = (sourceHeaders as HeadersWithSetCookieList).getSetCookie?.bind(
    sourceHeaders,
  );
  if (getSetCookie) return getSetCookie();
  return splitSetCookieHeader(sourceHeaders.get("set-cookie") ?? "");
}

/** Provider-specific Set-Cookie merge using Better Auth cookie parsing. */
export function mergeAuthSetCookieHeaders(targetHeaders: Headers, sourceHeaders: Headers): void {
  for (const setCookie of readAuthSetCookiesFromHeaders(sourceHeaders)) {
    targetHeaders.append("Set-Cookie", setCookie);
  }
}

/** @deprecated Use mergeAuthSetCookieHeaders */
export const mergeBetterAuthSetCookieHeaders = mergeAuthSetCookieHeaders;

function toAuthUser(
  user:
    | { id: string; email: string; name?: string | null; emailVerified?: boolean | null }
    | undefined,
): AuthUser | null {
  if (!user?.id || !user.email) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name ?? null,
    emailVerified: user.emailVerified ?? null,
  };
}

export function userFromSignInResponse(res: unknown): AuthUser | null {
  if (!res || typeof res !== "object" || !("response" in res)) return null;
  const response = (res as { response?: { user?: AuthUser } }).response;
  return toAuthUser(response?.user);
}

export function createSessionReader(instance: AuthSessionSource): SessionReader {
  return {
    async getSessionUserId(request: Request) {
      const headers = new Headers();
      const sessionResult = parseGetSessionResult(
        await instance.api.getSession({
          headers: request.headers,
          returnHeaders: true,
        }),
      );
      mergeAuthSetCookieHeaders(headers, sessionResult.headers);
      return {
        userId: sessionResult.response?.user?.id ?? null,
        headers,
      };
    },

    async getSessionUser(request: Request) {
      const headers = new Headers();
      const sessionResult = parseGetSessionResult(
        await instance.api.getSession({
          headers: request.headers,
          returnHeaders: true,
        }),
      );
      mergeAuthSetCookieHeaders(headers, sessionResult.headers);
      return {
        user: toAuthUser(
          sessionResult.response?.user?.email
            ? (sessionResult.response.user as {
                id: string;
                email: string;
                name?: string | null;
                emailVerified?: boolean | null;
              })
            : undefined,
        ),
        headers,
      };
    },
  };
}

export { mergeSetCookieHeaders };
export * from "./workspace-access.js";
export * from "./workspace-feature-access.js";
export * from "./invitation.js";
export * from "./product-role-seeds.js";
// The DDL a deployment provisions for better-auth's own four tables, so it does not have to
// hand-write the schema from memory. The sibling exports the same thing.
export { AUTH_DDL } from "./auth-sql.js";
// The membership join between the consumer's tenancy and this package's users and roles.
// It references `workspace(id)`, which the consumer owns and must have created first.
export { WORKSPACE_MEMBER_DDL } from "./workspace-member-sql.js";
export { WORKSPACE_FEATURE_AUTHZ_DDL } from "./workspace-feature-sql.js";
export { WORKSPACE_INVITATION_DDL } from "./invitation-sql.js";
export { OAUTH_DDL } from "./oauth-sql.js";
// The drizzle tables behind better-auth's own four models, so a consumer can hand them to
// `drizzleAdapter` without reaching into a subpath for half the schema and the root for the
// other half. The sibling exports the same set from the same place.
export {
  user,
  session,
  account,
  verification,
  userRelations,
  sessionRelations,
  accountRelations,
  type AuthUserRow,
  type AuthUserInsert,
  type AuthSessionRow,
} from "./auth-schema.js";
export {
  workspaceInvitations,
  type WorkspaceInvitationInsert,
  type WorkspaceInvitationRow,
} from "./invitation-schema.js";
export * from "./api-key.js";
export { WORKSPACE_API_KEY_DDL } from "./api-key-sql.js";
export {
  workspaceApiKeys,
  type WorkspaceApiKeyInsert,
  type WorkspaceApiKeyRow,
} from "./api-key-schema.js";

/**
 * The generic database type.
 *
 * `auth-postgres` exports this from its root, and its dialect differs — this one accepts
 * `drizzle-orm/d1` and any other SQLite driver, that one accepts Postgres. The name is the
 * same in both on purpose: it is the type a helper function is written against, so code
 * that switches providers does not have to change the type it passes.
 */
export type { DB } from "./schema.js";
