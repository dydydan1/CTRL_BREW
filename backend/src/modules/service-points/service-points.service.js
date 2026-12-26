import { randomBytes } from 'node:crypto';
import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';

const toPublic = (row) => ({ kind: row.kind, label: row.label });
const toAdmin = (row) => ({
  id: row.id,
  kind: row.kind,
  label: row.label,
  isActive: Boolean(row.is_active),
  token: row.token,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

export function createServicePointsService({ db }) {
  return {
    // Public: what the guest sees after scanning. The token is the only key; inactive points are not found.
    async findByToken(token) {
      const row = await db('service_points').where({ token, is_active: true }).first();
      if (!row) throw new AppError(404, 'SERVICE_POINT_NOT_FOUND', 'This QR code is not active. Ask staff for help.');
      return toPublic(row);
    },

    async listAll() {
      return (await db('service_points').orderBy('id')).map(toAdmin);
    },

    async create(actor, input, client) {
      const token = randomBytes(16).toString('base64url');
      return db.transaction(async (trx) => {
        const [id] = await trx('service_points').insert({ kind: input.kind, label: input.label, token, created_by: actor.id });
        await recordAudit(trx, { actor, action: 'service_point.create', entityType: 'service_point', entityId: id, metadata: { kind: input.kind }, ...client });
        return toAdmin(await trx('service_points').where({ id }).first());
      });
    },

    async update(actor, id, fields, client) {
      return db.transaction(async (trx) => {
        const row = await trx('service_points').where({ id }).forUpdate().first();
        if (!row) throw new AppError(404, 'SERVICE_POINT_NOT_FOUND', 'QR point not found.');
        const changes = {};
        if (fields.label !== undefined) changes.label = fields.label;
        if (fields.isActive !== undefined) changes.is_active = fields.isActive;
        await trx('service_points').where({ id }).update(changes);
        await recordAudit(trx, { actor, action: 'service_point.update', entityType: 'service_point', entityId: id, metadata: { fields: Object.keys(fields) }, ...client });
        return toAdmin(await trx('service_points').where({ id }).first());
      });
    },
  };
}
