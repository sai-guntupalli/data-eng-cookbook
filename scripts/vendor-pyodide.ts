import fs from 'node:fs';
import path from 'node:path';

/**
 * Optional helper to vendor Pyodide static assets into public/pyodide/
 * for fully air-gapped self-hosted cloud/Docker deployments.
 */
const PYODIDE_VERSION = '0.27.5';
const CDN_BASE = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full`;
const OUT_DIR = path.resolve(process.cwd(), 'public/pyodide');

const CORE_FILES = [
  'pyodide.mjs',
  'pyodide.asm.js',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
];

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const file of CORE_FILES) {
    const url = `${CDN_BASE}/${file}`;
    const dest = path.join(OUT_DIR, file);
    console.log(`Downloading ${url} -> ${dest}`);
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to fetch ${url}: ${resp.status} ${resp.statusText}`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    fs.writeFileSync(dest, buf);
  }
  console.log(
    `Vendored Pyodide ${PYODIDE_VERSION} to public/pyodide/. Build with VITE_PYODIDE_INDEX_URL=./pyodide/ for air-gapped hosting.`,
  );
}

void main();
