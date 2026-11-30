import { spawn } from 'node:child_process';
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });
const env = { ...process.env, NEXT_PUBLIC_AUTH_ENABLED: 'true' };
const children = [spawn(process.execPath, ['server/index.mjs'], { stdio: 'inherit', env }), spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', '3000'], { stdio: 'inherit', env })];
let stopping = false;
function stop(code = 0) { if (stopping) return; stopping = true; for (const child of children) child.kill('SIGTERM'); process.exitCode = code; }
for (const child of children) { child.on('error', () => stop(1)); child.on('exit', code => stop(code || 0)); }
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
