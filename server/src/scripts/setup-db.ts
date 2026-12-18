// Sets up the database from your computer:  npm run db:setup  (see ../setupDatabase.ts for the steps)
// With "npm run db:setup:online" it uses server/.env.hostinger instead: the database on Hostinger.

import { SetupError, setupDatabase } from '../setupDatabase.js';

if (!process.env.ADMIN_PASSWORD) {
  console.error('Set ADMIN_PASSWORD first: in server/.env, or in server/.env.hostinger for the online database.');
  process.exit(1);
}

try {
  await setupDatabase();
} catch (error) {
  if (!(error instanceof SetupError)) throw error;
  console.error(error.message);
  process.exit(1);
}
