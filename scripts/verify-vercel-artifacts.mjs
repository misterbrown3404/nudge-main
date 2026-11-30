import { access, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = process.cwd();
const requiredPages = ['public/index.html', 'public/login/index.html'];

for (const page of requiredPages) {
  await access(resolve(root, page));
}

const chunksDirectory = resolve(root, 'public/_next/static/chunks');
const chunks = await readdir(chunksDirectory);
if (!chunks.some(file => file.endsWith('.js')) || !chunks.some(file => file.endsWith('.css'))) {
  throw new Error('The committed Next static export is missing its JavaScript or CSS chunks. Run npm run build locally and commit public/.');
}

console.log(`Verified ${requiredPages.length} static app pages and ${chunks.length} framework chunks; leaving public/ unchanged for Vercel packaging.`);
