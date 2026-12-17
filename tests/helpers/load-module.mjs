import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** Bundles any src module with the Forge packages replaced by in-memory mocks and imports it. */
export async function loadModule(rel, name) {
  const out = path.join(root, `tests/.build/${name}.mjs`);
  await build({
    entryPoints: [path.join(root, rel)], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
    alias: { '@forge/api': path.join(root, 'tests/helpers/forge-api-mock.mjs'), '@forge/kvs': path.join(root, 'tests/helpers/kvs-mock.mjs'), '@forge/resolver': path.join(root, 'tests/helpers/forge-resolver-mock.mjs') },
    external: ['node:*'],
  });
  const mock = await import(pathToFileURL(path.join(root, 'tests/helpers/forge-api-mock.mjs')).href);
  return { mod: await import(pathToFileURL(out).href + '?t=' + Date.now()), mock };
}
