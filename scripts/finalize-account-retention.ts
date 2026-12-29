import mongoose from 'mongoose';
import { finalizeClosedAccountBookings } from '../src/infrastructure/security/eraseCustomerAccount.js';

async function main() {
  const args = process.argv.slice(2);
  const target = process.env.ACCOUNT_RETENTION_MONGO_URI;
  if (!target || args.length > 1 || (args[0] && !['--dry-run', '--apply'].includes(args[0]))) {
    throw new Error('Set ACCOUNT_RETENTION_MONGO_URI explicitly and use --dry-run or --apply.');
  }
  await mongoose.connect(target, { autoCreate: false, autoIndex: false });
  try {
    console.log(JSON.stringify(await finalizeClosedAccountBookings(args[0] === '--apply')));
  } finally {
    await mongoose.disconnect();
  }
}
main().catch(error => { console.error('Retention review stopped:', error.code || error.name); process.exitCode = 1; });
