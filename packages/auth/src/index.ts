export type {
  AuthUser,
  BlockedPathOptions,
  PostgresActorOptions,
  RedirectOptions,
  SessionReader,
  SessionResult,
  SessionUserResult,
} from "./types.js";

export type {
  ApiKeyAuthorizationActor,
  AuthorizationActor,
  CapabilityId,
  SessionAuthorizationActor,
} from "./capability.js";
export {
  actorHasCapability,
  asCapabilityId,
  CapabilityDeniedError,
  requireActorCapability,
} from "./capability.js";

export { emailsMatch, normalizeEmail } from "./email.js";
export {
  AuthzError,
  ForbiddenError,
  InviteError,
  UnauthorizedError,
} from "./errors.js";
export {
  generateOpaqueToken,
  hashOpaqueToken,
  MIN_OPAQUE_TOKEN_BYTES,
  verifyOpaqueToken,
} from "./token.js";
export {
  AuthConfigError,
  MIN_AUTH_SECRET_LENGTH,
  assertSecureAuthConfig,
  assertTrustedOrigin,
  secureCookieAttributes,
  withSecureAuthDefaults,
  type AuthCookieAttributes,
  type SecureAuthConfigShape,
  type SecureAuthDefaultsOptions,
  type SecureCookieSameSite,
} from "./secure-defaults.js";
export {
  assertProductRoles,
  invitationalRolesFor,
  PRODUCT_ROLES,
  PRODUCT_ROLE_IDS,
  PRODUCT_ROLE_RANKS,
  productRoleRanks,
  type ProductRoleId,
  type RoleCapabilitySeed,
  type RoleDefinition,
} from "./product-roles.js";
