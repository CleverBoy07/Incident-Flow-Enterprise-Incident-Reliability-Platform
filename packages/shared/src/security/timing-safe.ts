import { createHash, timingSafeEqual } from 'crypto';

/**
 * Constant-time comparison for shared service tokens. Hashing first makes the
 * buffers equal length so the comparison does not leak the expected length.
 * Returns false when the expected secret is not configured (fail closed).
 */
export function safeTokenEquals(provided: string | undefined | null, expected: string | undefined | null): boolean {
  if (!expected || !provided) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
