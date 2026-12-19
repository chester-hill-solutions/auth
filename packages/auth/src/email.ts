/**
 * Normalize an email for invite matching and storage.
 * Lowercases, trims, and collapses internal whitespace.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase().replace(/\s+/g, "");
}

export function emailsMatch(a: string, b: string): boolean {
  return normalizeEmail(a) === normalizeEmail(b);
}
