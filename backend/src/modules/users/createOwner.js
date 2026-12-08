import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/passwords.js';
import { recordAudit } from '../audit/audit.service.js';

const ownerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(12, 'Owner password must be at least 12 characters.').max(128),
});

// Creates the shop owner's account, already verified. Only one owner may exist.
export async function createOwnerAccount(db, input) {
  const parsed = ownerSchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  const { fullName, email, password } = parsed.data;
  const passwordHash = await hashPassword(password);

  return db.transaction(async (trx) => {
    const ownerRole = await trx('roles').where({ code: 'owner' }).first('id').forUpdate();
    const existingOwner = await trx('users').where({ role_id: ownerRole.id }).first('id');
    if (existingOwner) throw new AppError(409, 'OWNER_EXISTS', 'An owner account already exists.');
    if (await trx('users').where({ email }).first('id')) {
      throw new AppError(409, 'EMAIL_TAKEN', 'That email is already used by another account.');
    }

    const [id] = await trx('users').insert({
      role_id: ownerRole.id,
      full_name: fullName,
      email,
      password_hash: passwordHash,
      email_verified_at: new Date(),
    });
    await recordAudit(trx, { actor: { role: 'system' }, action: 'owner.create', entityType: 'user', entityId: id, metadata: { email } });
    return { id, fullName, email };
  });
}
