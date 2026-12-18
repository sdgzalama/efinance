// Builds eFinance from a fresh copy of the project:  npm run build
// Hostinger runs this after it takes the project from GitHub, then starts server.js.
//   1. installs the packages of the API (server/) and of the web app (client/), build tools included,
//   2. builds the API into server/dist and the web app into client/dist,
//   3. copies the web app into server/public, the folder the API shows it from.
import { execSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(command, part) {
  console.log(`\n> ${command}   (in ${part}/)`);
  // GOMAXPROCS and GOGC keep the TypeScript compiler's memory use low.
  execSync(command, { cwd: join(root, part), stdio: 'inherit', env: { GOMAXPROCS: '2', GOGC: '40', ...process.env } });
}

// --include=dev: the build tools (TypeScript, Vite) are "devDependencies", which npm would skip
// on a server where NODE_ENV is "production".
run('npm install --include=dev --no-audit --no-fund', 'server');
run('npm install --include=dev --no-audit --no-fund', 'client');

rmSync(join(root, 'server/dist'), { recursive: true, force: true }); // no files left from older builds
run('npm run build', 'server');
run('npm run build', 'client');

rmSync(join(root, 'server/public'), { recursive: true, force: true });
cpSync(join(root, 'client/dist'), join(root, 'server/public'), { recursive: true });
console.log('\nBuilt. Start it with:  npm start');
