import { build } from 'esbuild';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const testRoot = new URL('../tests/', import.meta.url);
const files = readdirSync(testRoot).filter((file) => file.endsWith('.test.ts')).sort();
const outputRoot = new URL('../.test-tmp/', import.meta.url).pathname;
mkdirSync(outputRoot, { recursive: true });
for (const file of files) {
  const source = new URL(file, testRoot).pathname;
  const outfile = join(outputRoot, `niftydesk-${file.replace(/[^a-z0-9]/gi, '-')}.mjs`);
  await build({ entryPoints: [source], bundle: true, packages: 'external', platform: 'node', format: 'esm', outfile, logLevel: 'silent' });
  process.stdout.write(`\n=== ${file} ===\n`);
  if (file === 'api.test.ts' && process.env.NIFTYDESK_SKIP_API_TESTS === '1') {
    process.stdout.write('SKIP: API integration tests require local TCP listeners; this sandbox denies listen() with EPERM.\n');
    continue;
  }
  await import(pathToFileURL(outfile).href);
}
rmSync(outputRoot, { recursive: true, force: true });
