import { randomBytes } from 'node:crypto';

/**
 * Random password for throwaway e2e users, generated on every run so no
 * credential literal lives in the repo (secret scanners flag those).
 * Always meets the RegisterDto rules: 8+ chars, lower, upper, digit and symbol.
 */
export function generateTestPassword(): string {
  return `${randomBytes(12).toString('base64url')}-aA1!`;
}
