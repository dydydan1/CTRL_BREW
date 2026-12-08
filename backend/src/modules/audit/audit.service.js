const SENSITIVE_KEY = /pass(word)?|secret|token|otp|code_hash|api_?key|authorization|cookie/i;

// Removes values whose key looks sensitive, at any depth, so audit metadata never holds secrets.
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, SENSITIVE_KEY.test(key) ? '[REDACTED]' : redact(inner)]),
    );
  }
  return value;
}

/**
 * Appends one audit log entry. Pass the transaction (trx) when the audited change runs in one,
 * so the entry is saved or rolled back together with the change.
 * Audit logs are append-only: this module offers no update or delete.
 */
export async function recordAudit(dbOrTrx, { actor, action, entityType, entityId, metadata, ipAddress, requestId }) {
  if (!actor?.role || !action || !entityType) {
    throw new Error('recordAudit needs actor.role, action and entityType');
  }

  const [id] = await dbOrTrx('audit_logs').insert({
    actor_user_id: actor.id ?? null,
    actor_role: actor.role,
    action,
    entity_type: entityType,
    entity_id: entityId == null ? null : String(entityId),
    metadata: metadata == null ? null : JSON.stringify(redact(metadata)),
    ip_address: ipAddress ?? null,
    request_id: requestId ?? null,
  });

  return id;
}
