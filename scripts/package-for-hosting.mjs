// Makes the one file you upload to Hostinger:  npm run package
//   1. builds the API (server/) and the web app (client/) into plain JavaScript, HTML and CSS
//   2. puts them together in release/app, with only the packages the API needs while running, and
//      database/schema.sql: on Hostinger the app makes and upgrades its own tables when it starts
//   3. zips that folder as release/efinance-hostinger.zip
// Everything is already built in there, so the hosting only has to install a few packages and start it.
// No passwords go in: those are typed in Hostinger's own screen ("Environment variables").

import { execFileSync, execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const release = join(root, 'release');
const app = join(release, 'app');
const zip = join(release, 'efinance-hostinger.zip');

// Runs a command and shows what it prints. The two GO settings make TypeScript use less memory.
function run(command, folder) {
  console.log(`\n> ${command}`);
  execSync(command, { cwd: folder, stdio: 'inherit', env: { GOMAXPROCS: '2', GOGC: '40', ...process.env } });
}

// 1. Build. The old results go first, so a file that no longer exists can't travel along.
rmSync(join(root, 'server/dist'), { recursive: true, force: true });
run('npm run build', join(root, 'server'));
run('npm run build', join(root, 'client'));

// 2. Put together.
rmSync(release, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
cpSync(join(root, 'server/dist'), join(app, 'dist'), { recursive: true });
rmSync(join(app, 'dist/scripts'), { recursive: true, force: true }); // db:setup runs on your computer
cpSync(join(root, 'client/dist'), join(app, 'public'), { recursive: true });
cpSync(join(root, 'server/database/schema.sql'), join(app, 'database/schema.sql'));

// server.js is the name Hostinger starts by itself. It first makes or upgrades the tables (safe to
// repeat: nothing that exists is changed), then starts the program in dist/.
const start = `// Hostinger starts this file. The real program is in dist/.
import { setupDatabase } from './dist/setupDatabase.js';

try {
  await setupDatabase((line) => console.log(\`[database] \${line}\`));
} catch (error) {
  // The app still starts, so /api/health answers and the problem shows in the logs.
  console.error('[database] Setup did not finish:', error instanceof Error ? error.message : error);
}
await import('./dist/index.js');
`;
writeFileSync(join(app, 'server.js'), start);

const { version, dependencies } = JSON.parse(readFileSync(join(root, 'server/package.json'), 'utf8'));
const description = {
  name: 'efinance',
  version,
  private: true,
  type: 'module',
  main: 'server.js',
  scripts: { start: 'node server.js', build: 'echo Already built' },
  engines: { node: '>=22' },
  dependencies,
};
writeFileSync(join(app, 'package.json'), `${JSON.stringify(description, null, 2)}\n`);
// The lock file fixes the exact version of every package to the ones you tested with.
cpSync(join(root, 'server/package-lock.json'), join(app, 'package-lock.json'));
run('npm install --package-lock-only --ignore-scripts --no-audit --no-fund', app);

// 3. Zip. Windows has its own "tar" that can write zip files.
const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
execFileSync(tar, ['-a', '-cf', zip, '-C', app, ...readdirSync(app)], { stdio: 'inherit' });

console.log(`\n✓ ${zip} (${(statSync(zip).size / 1024 / 1024).toFixed(1)} MB)`);
