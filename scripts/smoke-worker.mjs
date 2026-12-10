// Serves the built Worker locally and fails if a core page doesn't load.
//   bunx opennextjs-cloudflare build && node scripts/smoke-worker.mjs
//
// Why: Next 16.5.0 (#239) passed typecheck, tests and the OpenNext build, then
// every production request 500'd: OpenNext 1.20.19 couldn't bundle Next's
// dynamic require of functions-config-manifest, which only fails when the
// Worker handles a request (2026-12-10, reverted in 6cc5bb0). This runs the
// same bundle in workerd, the runtime production uses.
//
// No Cloudflare credentials: wrangler.build.jsonc leaves out the bindings with
// no local emulation, and D1 is a local, empty copy of the schema. Pages
// render with no listings; this checks that they render at all.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 8787);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const CONFIG = 'wrangler.build.jsonc';
const READY_TIMEOUT_MS = 180_000;
const REQUEST_TIMEOUT_MS = 60_000;

// Each goes through a different part of the Worker: the OpenNext handler
// (pages, cached and dynamic), route handlers, and the API.
const PATHS = [
  '/',
  '/trust',
  '/blog',
  '/llms.txt',
  '/robots.txt',
  '/api/v1/health',
];

function runBin(args) {
  const r = spawnSync(process.execPath, ['scripts/run-bin.mjs', ...args], {
    stdio: 'inherit',
    env: { ...process.env, CI: 'true' },
  });
  if (r.status !== 0) {
    console.error(`smoke: \`${args.join(' ')}\` exited ${r.status}`);
    process.exit(1);
  }
}

// Empty tables, so a page's D1 reads return no rows instead of "no such
// table". From db/schema.ts, not the drizzle/ migrations: those don't replay
// from scratch (one alters a column prod got outside a migration).
const schema = spawnSync('bunx', ['drizzle-kit', 'export', '--sql'], {
  encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024,
});
if (schema.status !== 0 || !schema.stdout.includes('CREATE TABLE')) {
  console.error(`smoke: drizzle-kit export failed\n${schema.stderr}`);
  process.exit(1);
}
const schemaDir = mkdtempSync(join(tmpdir(), 'smoke-schema-'));
const schemaFile = join(schemaDir, 'schema.sql');
writeFileSync(schemaFile, schema.stdout);
runBin([
  'wrangler',
  'd1',
  'execute',
  'DB',
  '--local',
  '-c',
  CONFIG,
  '--file',
  schemaFile,
]);

// Fill the local ISR cache from the build, as deploy fills R2 (what
// `opennextjs-cloudflare preview` does before it runs wrangler dev).
runBin(['@opennextjs/cloudflare', 'populateCache', 'local', '-c', CONFIG]);

const server = spawn(
  process.execPath,
  [
    'scripts/run-bin.mjs',
    'wrangler',
    'dev',
    '-c',
    CONFIG,
    '--port',
    String(PORT),
    '--ip',
    '127.0.0.1',
  ],
  { env: { ...process.env, CI: 'true' }, detached: true },
);
let log = '';
for (const stream of [server.stdout, server.stderr]) {
  stream.on('data', (chunk) => {
    log += chunk;
    process.stdout.write(chunk);
  });
}
let exited = false;
server.on('exit', () => {
  exited = true;
});

function stop() {
  if (exited) return;
  try {
    process.kill(-server.pid, 'SIGTERM'); // the whole group: wrangler and workerd
  } catch {
    // already gone
  }
}

async function get(path) {
  const res = await fetch(ORIGIN + path, {
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: res.status, body: await res.text() };
}

async function waitUntilReady() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited) throw new Error('wrangler dev exited before it was ready');
    try {
      await get('/robots.txt');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error(`no response on ${ORIGIN} after ${READY_TIMEOUT_MS / 1000}s`);
}

let failed = false;
try {
  await waitUntilReady();
  console.log('\nsmoke: server is up, checking pages');
  for (const path of PATHS) {
    const started = Date.now();
    try {
      const { status, body } = await get(path);
      const ok = status >= 200 && status < 400;
      console.log(
        `smoke: ${ok ? 'ok  ' : 'FAIL'} ${status} ${path} (${Date.now() - started} ms)`,
      );
      if (!ok) {
        failed = true;
        console.log(body.slice(0, 1500));
      }
    } catch (err) {
      failed = true;
      console.log(
        `smoke: FAIL ${path}: ${err instanceof Error ? err.message : err}`,
      );
    }
  }
} catch (err) {
  failed = true;
  console.error(`smoke: ${err instanceof Error ? err.message : err}`);
  console.error(log.slice(-4000));
} finally {
  stop();
}

if (failed) {
  console.error(
    '\nsmoke: the built Worker failed to serve a core page (log above).',
  );
  process.exit(1);
}
console.log('\nsmoke: every page loaded');
process.exit(0);
