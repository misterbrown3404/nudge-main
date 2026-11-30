import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const publicDirectory = resolve(root, 'public');
const exportDirectory = resolve(root, 'out');
const publicSourceDirectory = await mkdtemp(join(tmpdir(), 'nudge-public-source-'));
const sourcePublicEntries = ['brands', 'favicon.svg', 'icons', 'manifest.webmanifest', 'offline.html', 'sw.js'];
const authEnabled = process.argv.includes('--auth')
  || process.env.NEXT_PUBLIC_AUTH_ENABLED === 'true'
  || process.env.VERCEL === '1';

try {
  // Keep only checked-in public assets visible to Next during its build. This
  // makes repeated local and hosted builds safe after a previous export.
  for (const entry of sourcePublicEntries) {
    await cp(resolve(publicDirectory, entry), resolve(publicSourceDirectory, entry), { recursive: true });
  }
  await rm(publicDirectory, { recursive: true, force: true });
  await cp(publicSourceDirectory, publicDirectory, { recursive: true });

  execFileSync(process.execPath, ['node_modules/next/dist/bin/next', 'build'], {
    cwd: root,
    env: { ...process.env, NEXT_PUBLIC_AUTH_ENABLED: String(authEnabled) },
    stdio: 'inherit',
  });

  // Vercel serves public/ files through its CDN. Next's static export includes
  // the source assets plus the generated PWA pages and chunks.
  await rm(publicDirectory, { recursive: true, force: true });
  await cp(exportDirectory, publicDirectory, { recursive: true });
} catch (error) {
  await rm(publicDirectory, { recursive: true, force: true });
  await cp(publicSourceDirectory, publicDirectory, { recursive: true });
  throw error;
} finally {
  await rm(publicSourceDirectory, { recursive: true, force: true });
}
