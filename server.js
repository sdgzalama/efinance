// Hostinger starts this file when it runs the project straight from GitHub.
// `npm run build` has already made server/dist (the API) and server/public (the web app).
import { setupDatabase } from './server/dist/setupDatabase.js';

// 1. Make or upgrade the database tables. Safe on every start: nothing is deleted.
try {
  await setupDatabase((line) => console.log(`[database] ${line}`));
} catch (error) {
  console.error('[database] Setup did not finish:', error instanceof Error ? error.message : error);
}

// 2. Start the API, which also shows the web app.
await import('./server/dist/index.js');
