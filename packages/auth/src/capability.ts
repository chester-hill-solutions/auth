/** Branded capability ID string. Products define their own allowlisted IDs. */
export type CapabilityId = string & { readonly __brand: "CapabilityId" };

export function asCapabilityId(id: string): CapabilityId {
  return id as CapabilityId;
}

/** Session member acting with capabilities resolved from workspace role permissions. */
export type SessionAuthorizationActor = {
  type: "session";
  userId: string;
  workspaceId: string;
  /** Effective capability allowlist for this request (resolved or cached). */
  capabilities: ReadonlySet<CapabilityId>;
};

/**
 * API-key actor. Products own key storage; adapters present an allowlist of the
 * same capability IDs used by session actors.
 */
export type ApiKeyAuthorizationActor = {
  type: "api_key";
  keyId: string;
  workspaceId: string;
  capabilities: ReadonlySet<CapabilityId>;
};

export type AuthorizationActor = SessionAuthorizationActor | ApiKeyAuthorizationActor;

export function actorHasCapability(
  actor: AuthorizationActor,
  capabilityId: CapabilityId | string,
): boolean {
  return actor.capabilities.has(asCapabilityId(capabilityId));
}

export function requireActorCapability(
  actor: AuthorizationActor,
  capabilityId: CapabilityId | string,
): void {
  if (!actorHasCapability(actor, capabilityId)) {
    throw new CapabilityDeniedError(String(capabilityId), actor);
  }
}

export class CapabilityDeniedError extends Error {
  readonly capabilityId: string;
  readonly actorType: AuthorizationActor["type"];
  readonly workspaceId: string;

  constructor(capabilityId: string, actor: AuthorizationActor) {
    super(`Missing capability: ${capabilityId}`);
    this.name = "CapabilityDeniedError";
    this.capabilityId = capabilityId;
    this.actorType = actor.type;
    this.workspaceId = actor.workspaceId;
  }
}
