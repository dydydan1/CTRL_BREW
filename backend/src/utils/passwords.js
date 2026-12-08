import argon2 from 'argon2';

// Argon2id with the library's defaults (64 MiB memory, 3 passes), which meet OWASP's minimum.
export function hashPassword(password) {
  return argon2.hash(password, { type: argon2.argon2id });
}

export function verifyPassword(hash, password) {
  return argon2.verify(hash, password);
}
