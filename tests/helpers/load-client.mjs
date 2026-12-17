import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** Bundles the real atlassianClient.js with the Forge modules swapped for in-memory mocks, then imports it. */
export async function loadClient() {
  const out = path.join(root, 'tests/.build/client.mjs');
  await build({
    entryPoints: [path.join(root, 'src/services/atlassianClient.js')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
    alias: { '@forge/api': path.join(root, 'tests/helpers/forge-api-mock.mjs'), '@forge/kvs': path.join(root, 'tests/helpers/kvs-mock.mjs') },
    external: ['node:*'],
  });
  const mock = await import(pathToFileURL(path.join(root, 'tests/helpers/forge-api-mock.mjs')).href);
  return { client: await import(pathToFileURL(out).href + '?t=' + Date.now()), mock };
}
