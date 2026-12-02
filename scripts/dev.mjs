import { spawn } from 'node:child_process';

const apiPort = process.env.API_PORT || '3001';
const extraViteArgs = process.argv.slice(2);

const api = spawn(process.execPath, ['server/index.mjs'], {
  stdio: 'inherit',
  env: { ...process.env, API_PORT: apiPort },
});

const vite = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['vite', ...extraViteArgs],
  {
    stdio: 'inherit',
    env: { ...process.env, API_PORT: apiPort },
  }
);

function shutdown(code = 0) {
  api.kill('SIGTERM');
  vite.kill('SIGTERM');
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
vite.on('exit', (code) => shutdown(code ?? 0));
api.on('exit', (code) => {
  if (code && code !== 0) shutdown(code);
});
