import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Minimum entropy for an opaque token: 32 bytes (256 bits). Shorter tokens are brute-forceable and refused. */
export const MIN_OPAQUE_TOKEN_BYTES = 32;

const DEFAULT_TOKEN_BYTES = MIN_OPAQUE_TOKEN_BYTES;

/**
 * Generate a URL-safe opaque token (base64url). Never store the raw value.
 * byteLength must be an integer of at least MIN_OPAQUE_TOKEN_BYTES; a
 * caller-shrinkable length silently mints weak credentials, so it fails fast.
 */
export function generateOpaqueToken(byteLength = DEFAULT_TOKEN_BYTES): string {
  if (!Number.isInteger(byteLength) || byteLength < MIN_OPAQUE_TOKEN_BYTES) {
    throw new RangeError(
      "generateOpaqueToken: byteLength must be an integer >= " +
        MIN_OPAQUE_TOKEN_BYTES +
        " (256 bits); got " + byteLength
    );
  }
  return randomBytes(byteLength).toString("base64url");
}

/** SHA-256 hex digest of a token (including any app-side pepper prepended by the caller). */
export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Constant-time compare of a candidate token against a stored SHA-256 hex hash. */
export function verifyOpaqueToken(token: string, tokenHash: string): boolean {
  const candidate = Buffer.from(hashOpaqueToken(token), "utf8");
  const stored = Buffer.from(tokenHash, "utf8");
  if (candidate.length !== stored.length) {
    return false;
  }
  return timingSafeEqual(candidate, stored);
}
