import { and, eq, isNull, or } from "drizzle-orm";

import type { DB } from "./schema.js";
import { workspaceFeaturePermissions } from "./workspace-authz-schema.js";
import { getWorkspaceMemberRoleId } from "./workspace-access.js";

const DEFAULT_CACHE_TTL_MS = 60_000;

type CacheEntry = { allowed: boolean; expiresAt: number };

const permissionCache = new Map<string, CacheEntry>();

export class WorkspaceFeatureAccessError extends Error {
  constructor(message = "Insufficient workspace permissions") {
    super(message);
    this.name = "WorkspaceFeatureAccessError";
  }
}

export function clearWorkspaceFeaturePermissionCache(): void {
  permissionCache.clear();
}

function cacheKey(workspaceId: string, roleId: string, featureId: string): string {
  return `${workspaceId}:${roleId}:${featureId}`;
}

/**
 * D1/SQLite has no server-side function catalog, so this mirrors the Postgres
 * `check_workspace_feature_permission` RPC as a portable Drizzle query: fetch the
 * candidate rows (workspace-specific + global) in one query, then prefer the
 * workspace-specific row over the global (`workspace_id IS NULL`) default in JS.
 */
export async function checkWorkspaceFeaturePermission(
  db: DB,
  params: { workspaceId: string; roleId: string; featureId: string },
): Promise<boolean> {
  const rows = await db
    .select({
      workspaceId: workspaceFeaturePermissions.workspaceId,
      allowed: workspaceFeaturePermissions.allowed,
    })
    .from(workspaceFeaturePermissions)
    .where(
      and(
        eq(workspaceFeaturePermissions.roleId, params.roleId),
        eq(workspaceFeaturePermissions.featureId, params.featureId),
        or(
          isNull(workspaceFeaturePermissions.workspaceId),
          eq(workspaceFeaturePermissions.workspaceId, params.workspaceId),
        ),
      ),
    );

  if (rows.length === 0) return false;

  const specific = rows.find((row: { workspaceId: string | null }) => row.workspaceId === params.workspaceId);
  if (specific) return specific.allowed === true;

  // Two global rows for the same (role, feature) can coexist, because SQL treats a null
  // workspace_id as distinct and the unique index cannot arbitrate between them. The tie
  // resolves to the stricter answer, so a global revoke takes effect instead of depending
  // on which row the database happens to return first.
  const global = rows.filter((row: { workspaceId: string | null }) => row.workspaceId === null);
  if (global.length === 0) return false;

  return global.every((row: { allowed: boolean }) => row.allowed === true);
}

export async function canAccessWorkspaceFeature(
  db: DB,
  params: { workspaceId: string; userId: string; featureId: string },
  options?: { cacheTtlMs?: number; bypassCache?: boolean },
): Promise<boolean> {
  const roleId = await getWorkspaceMemberRoleId(db, params);
  if (!roleId) return false;

  const ttl = options?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const key = cacheKey(params.workspaceId, roleId, params.featureId);

  if (!options?.bypassCache) {
    const cached = permissionCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.allowed;
    }
  }

  let allowed = false;
  try {
    allowed = await checkWorkspaceFeaturePermission(db, {
      workspaceId: params.workspaceId,
      roleId,
      featureId: params.featureId,
    });
  } catch {
    return false;
  }

  permissionCache.set(key, { allowed, expiresAt: Date.now() + ttl });
  return allowed;
}

export function createRequireWorkspaceFeature(featureId: string) {
  return async (
    db: DB,
    params: { workspaceId: string; userId: string },
  ): Promise<void> => {
    const allowed = await canAccessWorkspaceFeature(db, { ...params, featureId });
    if (!allowed) {
      throw new WorkspaceFeatureAccessError();
    }
  };
}

export { getWorkspaceMemberRoleId };
