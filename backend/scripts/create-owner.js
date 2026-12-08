// Usage (in backend/): npm run create-owner
import readline from 'node:readline';
import { db } from '../src/config/database.js';
import { createOwnerAccount } from '../src/modules/users/createOwner.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const ask = (question) => new Promise((resolve) => rl.question(question, resolve));

async function askHidden(question) {
  rl._writeToOutput = (text) => rl.output.write(text.startsWith(question) ? text : text.replace(/[^\r\n]/g, '*'));
  const answer = await ask(question);
  rl._writeToOutput = (text) => rl.output.write(text);
  return answer;
}

try {
  const fullName = await ask('Owner full name: ');
  const email = await ask('Owner email: ');
  const password = await askHidden('Password (at least 12 characters): ');
  const confirm = await askHidden('Confirm password: ');
  if (password !== confirm) throw new Error('Passwords do not match.');

  const owner = await createOwnerAccount(db, { fullName, email, password });
  console.log(`\nOwner account created: ${owner.email} (id ${owner.id}). You can log in now.`);
  process.exitCode = 0;
} catch (error) {
  console.error(`\nCould not create the owner: ${error.message}`);
  process.exitCode = 1;
} finally {
  rl.close();
  await db.destroy();
}
