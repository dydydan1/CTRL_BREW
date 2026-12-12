import { rewardRedeemed } from '../notifications/events.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { balanceOf } from './points.service.js';

export const QR_VALID_HOURS = 24;

// The QR code carries "<redemption id>.<signature>". The signature is derived from the id and a server secret,
// so a code cannot be guessed or made up, and the customer can be shown the same code again without storing it.
const signature = (id) => createHmac('sha256', env.JWT_ACCESS_SECRET).update(`reward-redemption:${id}`).digest('base64url');
export const tokenFor = (id) => `${id}.${signature(id)}`;

function idFromToken(token) {
  const match = /^(\d{1,18})\.([\w-]{43})$/.exec(token);
  if (!match) return null;
  const expected = Buffer.from(signature(match[1]));
  const given = Buffer.from(match[2]);
  return given.length === expected.length && timingSafeEqual(given, expected) ? Number(match[1]) : null;
}

const invalidCode = () => new AppError(404, 'REDEMPTION_CODE_INVALID', 'This QR code is not valid.');

export function createRedemptionsService({ db }) {
  // An unused code past its time shows as expired; nothing needs to be written for that.
  const view = (stored) => {
    const row = stored.status === 'active' && stored.expires_at <= new Date() ? { ...stored, status: 'expired' } : stored;
    return {
      id: row.id, rewardId: row.reward_id, rewardName: row.reward_name, points: row.points, status: row.status,
      expiresAt: row.expires_at.toISOString(), redeemedAt: row.redeemed_at ? row.redeemed_at.toISOString() : null,
      createdAt: row.created_at.toISOString(),
      // Shown only while it can still be used.
      ...(row.status === 'active' ? { qrToken: tokenFor(row.id) } : {}),
    };
  };
  const load = (conn, where) => conn('reward_redemptions as r').join('rewards as w', 'w.id', 'r.reward_id')
    .where(where).select('r.*', 'w.name as reward_name');

  return {
    // Customer confirms a reward. Points are not spent yet, but they are held so they cannot be promised twice.
    async create(user, rewardId, now = new Date()) {
      const id = await db.transaction(async (trx) => {
        // Locking the customer's row makes two quick confirmations queue up instead of overspending.
        await trx('users').where({ id: user.id }).forUpdate().first('id');
        const reward = await trx('rewards').where({ id: rewardId }).first();
        if (!reward || !reward.is_available) throw new AppError(409, 'REWARD_UNAVAILABLE', 'This reward is not available right now.');

        const [{ held }] = await trx('reward_redemptions').where({ user_id: user.id, status: 'active' }).where('expires_at', '>', now).sum({ held: 'points' });
        const free = (await balanceOf(trx, user.id)) - Number(held ?? 0);
        if (free < reward.required_points) {
          throw new AppError(409, 'NOT_ENOUGH_POINTS', `You need ${reward.required_points} points; you have ${Math.max(free, 0)} available.`);
        }
        const [created] = await trx('reward_redemptions').insert({
          user_id: user.id, reward_id: rewardId, points: reward.required_points, expires_at: new Date(now.getTime() + QR_VALID_HOURS * 3_600_000),
        });
        return created;
      });
      return this.getMine(user, id);
    },

    async getMine(user, id) {
      const row = await load(db, { 'r.id': id, 'r.user_id': user.id }).first();
      if (!row) throw new AppError(404, 'REDEMPTION_NOT_FOUND', 'Redemption not found.');
      return view(row);
    },

    async listMine(user) {
      const rows = await load(db, { 'r.user_id': user.id }).orderBy('r.id', 'desc').limit(50);
      return rows.map(view);
    },

    async cancel(user, id, now = new Date()) {
      const changed = await db('reward_redemptions').where({ id, user_id: user.id, status: 'active' }).update({ status: 'cancelled' });
      if (changed === 0) {
        await this.getMine(user, id); // 404 when it is not theirs
        throw new AppError(409, 'REDEMPTION_NOT_ACTIVE', 'This redemption can no longer be cancelled.');
      }
      return this.getMine(user, id, now);
    },

    // Staff scan: validate, mark used, deduct the points, all in one transaction.
    async scan(actor, token, client, now = new Date()) {
      const id = idFromToken(String(token));
      if (!id) throw invalidCode();
      return db.transaction(async (trx) => {
        const row = await trx('reward_redemptions').where({ id }).forUpdate().first();
        if (!row) throw invalidCode();
        if (row.status === 'redeemed') throw new AppError(409, 'REDEMPTION_ALREADY_USED', 'This QR code has already been used.');
        if (row.status === 'cancelled') throw new AppError(409, 'REDEMPTION_CANCELLED', 'The customer cancelled this reward.');
        if (row.status === 'expired' || row.expires_at <= now) throw new AppError(409, 'REDEMPTION_EXPIRED', 'This QR code has expired.');
        if ((await balanceOf(trx, row.user_id)) < row.points) throw new AppError(409, 'NOT_ENOUGH_POINTS', 'The customer no longer has enough points.');

        const reward = await trx('rewards').where({ id: row.reward_id }).first('name');
        const customer = await trx('users').where({ id: row.user_id }).first('full_name');
        const [transactionId] = await trx('points_transactions').insert({
          user_id: row.user_id, type: 'redeem', points: -row.points, note: `Reward: ${reward.name}`,
        });
        await trx('reward_redemptions').where({ id }).update({
          status: 'redeemed', redeemed_at: now, redeemed_by: actor.id, points_transaction_id: transactionId,
        });
        await recordAudit(trx, {
          actor, action: 'reward.redeemed', entityType: 'reward_redemption', entityId: id,
          metadata: { rewardId: row.reward_id, points: row.points, userId: row.user_id }, ...client,
        });
        await rewardRedeemed(trx, row.user_id, id, reward.name, row.points);
        return { redemptionId: id, rewardName: reward.name, customerName: customer.full_name, points: row.points, redeemedAt: now.toISOString() };
      });
    },
  };
}
