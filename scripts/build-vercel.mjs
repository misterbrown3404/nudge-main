import { cp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
execFileSync(process.execPath, ['node_modules/next/dist/bin/next', 'build'], {
  cwd: root,
  env: { ...process.env, NEXT_PUBLIC_AUTH_ENABLED: 'true' },
  stdio: 'inherit',
});

// Vercel's Express adapter serves public/ files through its CDN. Next's static
// export includes the source public assets, so replace public/ only after a
// successful build and publish the complete PWA shell alongside the API.
const publicDirectory = resolve(root, 'public');
const exportDirectory = resolve(root, 'out');
await rm(publicDirectory, { recursive: true, force: true });
await cp(exportDirectory, publicDirectory, { recursive: true });
