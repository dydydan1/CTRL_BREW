import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';

const toMenuReward = (row) => ({
  id: row.id, name: row.name, description: row.description, imageUrl: row.image_url, requiredPoints: row.required_points,
});
const toReward = (row) => ({
  ...toMenuReward(row), isAvailable: Boolean(row.is_available), createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
});

const mapDuplicate = (error) => {
  if (error.code === 'ER_DUP_ENTRY') throw new AppError(409, 'REWARD_NAME_TAKEN', 'A reward with this name already exists.');
  throw error;
};

export function createRewardsService({ db }) {
  const audit = (trx, actor, action, id, metadata, client) => recordAudit(trx, {
    actor, action, entityType: 'reward', entityId: id, metadata, ...client,
  });

  return {
    // What customers see: available rewards, cheapest first.
    async listMenu() {
      return (await db('rewards').where({ is_available: true }).orderBy([{ column: 'required_points' }, { column: 'name' }])).map(toMenuReward);
    },

    async listAll() {
      return (await db('rewards').orderBy([{ column: 'required_points' }, { column: 'name' }])).map(toReward);
    },

    async get(id) {
      const row = await db('rewards').where({ id }).first();
      if (!row) throw new AppError(404, 'REWARD_NOT_FOUND', 'Reward not found.');
      return toReward(row);
    },

    async create(actor, body, client) {
      return db.transaction(async (trx) => {
        const [id] = await trx('rewards').insert({
          name: body.name, description: body.description ?? null, image_url: body.imageUrl ?? null,
          required_points: body.requiredPoints, is_available: body.isAvailable ?? true,
        });
        await audit(trx, actor, 'reward.create', id, { name: body.name, requiredPoints: body.requiredPoints }, client);
        return toReward(await trx('rewards').where({ id }).first());
      }).catch(mapDuplicate);
    },

    async update(actor, id, body, client) {
      return db.transaction(async (trx) => {
        const current = await trx('rewards').where({ id }).forUpdate().first();
        if (!current) throw new AppError(404, 'REWARD_NOT_FOUND', 'Reward not found.');
        const fields = {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.imageUrl !== undefined ? { image_url: body.imageUrl } : {}),
          ...(body.requiredPoints !== undefined ? { required_points: body.requiredPoints } : {}),
          ...(body.isAvailable !== undefined ? { is_available: body.isAvailable } : {}),
        };
        await trx('rewards').where({ id }).update(fields);
        // Point price and availability changes matter for the audit trail, so the old values are kept.
        await audit(trx, actor, 'reward.update', id, {
          fields: Object.keys(fields),
          ...(body.requiredPoints !== undefined ? { requiredPoints: { from: current.required_points, to: body.requiredPoints } } : {}),
          ...(body.isAvailable !== undefined ? { isAvailable: body.isAvailable } : {}),
        }, client);
        return toReward(await trx('rewards').where({ id }).first());
      }).catch(mapDuplicate);
    },
  };
}
