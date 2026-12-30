import { build } from 'esbuild';

await build({
  entryPoints: ['api-handler-source.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: 'api/index.mjs',
  packages: 'external',
  banner: { js: "import { createRequire as __createRequire } from 'module'; const require = __createRequire(import.meta.url);" },
});
