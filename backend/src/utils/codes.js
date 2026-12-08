import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

export function generateNumericCode(length = 6) {
  return String(randomInt(0, 10 ** length)).padStart(length, '0');
}

// Codes are stored only as SHA-256 hashes. They are short-lived and attempt-limited.
export function hashCode(code) {
  return createHash('sha256').update(code).digest('hex');
}

export function codeMatchesHash(code, storedHash) {
  return timingSafeEqual(Buffer.from(hashCode(code), 'hex'), Buffer.from(storedHash, 'hex'));
}
