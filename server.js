// Hostinger starts this file when it runs the project straight from GitHub.
// `npm run build` has already made server/dist (the API) and server/public (the web app).
// Hostinger's web server (LiteSpeed) loads this file with require(), so it stays plain CommonJS:
// no `import` lines and no top-level `await`. It loads the real program with import() instead.

// 1. Make or upgrade the database tables. Safe on every start: nothing is deleted.
// 2. Then start the API, which also shows the web app.
import('./server/dist/setupDatabase.js')
  .then(({ setupDatabase }) => setupDatabase((line) => console.log(`[database] ${line}`)))
  .catch((error) => console.error('[database] Setup did not finish:', error instanceof Error ? error.message : error))
  .then(() => import('./server/dist/index.js'))
  .catch((error) => {
    console.error('[server] Could not start:', error);
    process.exit(1);
  });
