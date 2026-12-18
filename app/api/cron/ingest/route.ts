import { getCloudflareContext } from '@opennextjs/cloudflare';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { NextResponse } from 'next/server';
import { jobCursors } from '../../../../db/schema';
import { isCronAuthorized } from '../../../../lib/cronAuth';
import { acquireLease, releaseLease } from '../../../../lib/cronLease';
import { getGithubToken } from '../../../../lib/githubAuth';
import {
  fetchAwesomeLists,
  fetchGithubTopicCandidates,
  fetchNpmCandidates,
  fetchRegistryPages,
} from '../../../../lib/ingest/fetchSources';
import {
  nextSweepStep,
  parseSweep,
  type RegistrySweep,
} from '../../../../lib/ingest/registrySweep';
import { ingestCandidates } from '../../../../lib/ingest/run';
import type { IngestCandidate } from '../../../../lib/ingest/sources';

/**
 * Pulls new MCP servers from public sources and stages them as pending,
 * ingested listings (no submitterEmail). From there the stale sweep checks
 * the source, Jev triages it and the imported-listing gate / auto-promote
 * publish what clears the bar, exactly as for the old weekly GitHub Actions
 * run (scripts/ingest-sources.mjs, now a manual backup).
 *
 *   ?source=registry  official MCP Registry, entries updated in the last
 *                     `hours` (default 6; scheduled every 15 min with
 *                     hours=1), or since the last run that finished with
 *                     nothing deferred if that is older (job_cursors),
 *                     capped at 14 days. New entries go in strongest first
 *                     (rankBySignal in lib/ingest/run.ts)
 *   ?source=awesome   the community awesome-list READMEs (daily)
 *   ?source=npm       npm keyword search, rotating page (daily)
 *   ?source=github    GitHub topic search, pushed in the last week (daily)
 *
 * Registry entries already listed update that listing's install when the
 * publisher's declaration changed (lib/ingest/registryRefresh.ts: same rule
 * and guards as scripts/backfill-registry-installs.ts).
 *
 * Bounded per run: at most MAX_NEW new listings, MAX_INSTALL_REFRESH install
 * refreshes and a wall-clock budget, so a big backlog drains over several runs
 * instead of blowing the Worker limit.
 */

const MAX_NEW = 40;
/** Existing listings whose install follows an updated registry entry, per run. */
const MAX_INSTALL_REFRESH = 40;
/** The scheduled tick waits on this run alongside health/enrich/stale-sweep. */
const BUDGET_MS = 4 * 60 * 1000;
/**
 * How far back a registry read may start. The cursor only moves once a run
 * gets through everything it fetched, so while a backlog drains the window
 * grows; anything that slid past this floor would never be read. 72 h lost
 * entries when the registry ran at ~2k a day (Dec 2026).
 */
const MAX_REGISTRY_HOURS = 14 * 24;
/** job_cursors row: where the registry read last finished with nothing deferred. */
const REGISTRY_CURSOR = 'ingest:registry';
/** job_cursors row: the registry read in progress (lib/ingest/registrySweep.ts). */
const REGISTRY_SWEEP = 'ingest:registry:sweep';
/** Registry pages (~100 entries each) one run reads. */
const REGISTRY_PAGES_PER_RUN = 10;
/**
 * How long one run holds its source's lease (lib/cronLease.ts). Longer than a
 * run can last (BUDGET_MS plus the fetch and the last insert), so a live run
 * is never overlapped; short enough that a crashed run only skips a few ticks.
 */
const RUN_LEASE_MS = 10 * 60 * 1000;

const SOURCES = ['registry', 'awesome', 'npm', 'github'] as const;
type Source = (typeof SOURCES)[number];

export async function POST(req: Request) {
  const startedAt = Date.now();
  let authorized = false;
  try {
    if (!(await isCronAuthorized(req))) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }
    authorized = true;
    const params = new URL(req.url).searchParams;
    const source = (params.get('source') ?? 'registry') as Source;
    if (!SOURCES.includes(source)) {
      return NextResponse.json(
        { error: `source must be one of ${SOURCES.join(', ')}` },
        { status: 400 },
      );
    }

    const { env } = await getCloudflareContext();
    if (!env?.DB) throw new Error('Database binding not found');
    const db = drizzle(env.DB as any);
    const now = new Date();

    // One run per source at a time. Two overlapping registry runs read the
    // same pages before either inserted and each inserted the same servers
    // (twin listings, Dec 9-10 2026).
    const lease = `ingest:${source}`;
    const token = await acquireLease(db, lease, RUN_LEASE_MS, now);
    if (!token) {
      console.log(`[ingest] ${source}: skipped, a run is already in progress`);
      return NextResponse.json({
        success: true,
        source,
        skipped: 'another run is in progress',
      });
    }
    try {
      return await runIngest(db, env, source, params, now, startedAt);
    } finally {
      await releaseLease(db, lease, token).catch((err) =>
        console.warn('[ingest] lease release failed:', err),
      );
    }
  } catch (error) {
    // Workers Logs drops a Drizzle error's message; the cause names what D1 said.
    const cause = (error as { cause?: unknown })?.cause;
    const detail = [
      error instanceof Error ? error.message.slice(0, 300) : String(error),
      cause instanceof Error ? `cause: ${cause.message.slice(0, 300)}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    console.error('[ingest] failed:', detail);
    // The cron dispatcher on the site Worker logs this body. The line above
    // belongs to a separate all-mcps-jobs invocation that Workers Logs samples
    // on its own (1 in 5), so a failure's cause could be lost even when the
    // dispatcher's "responded 500" was kept (registry run, Dec 18 2026 01:32
    // UTC). Only an authorized (cron) caller gets the detail.
    return NextResponse.json(
      { error: 'Ingest failed.', ...(authorized ? { detail } : {}) },
      { status: 500 },
    );
  }
}

async function runIngest(
  db: ReturnType<typeof drizzle>,
  env: unknown,
  source: Source,
  params: URLSearchParams,
  now: Date,
  startedAt: number,
) {
  const githubToken = getGithubToken(env);

  let candidates: IngestCandidate[];
  let sweep: RegistrySweep | null = null;
  let nextPage: string | null = null;
  let fetchFailed = false;
  if (source === 'registry') {
    const readCursor = async (name: string) =>
      (
        await db
          .select({ value: jobCursors.value })
          .from(jobCursors)
          .where(eq(jobCursors.name, name))
          .limit(1)
      )[0]?.value ?? null;
    sweep = parseSweep(await readCursor(REGISTRY_SWEEP));
    if (!sweep) {
      // A new sweep reads from the last completed one when that is older
      // than the requested window, so nothing between them is skipped.
      const hours = Math.min(
        Math.max(Number(params.get('hours')) || 6, 1),
        MAX_REGISTRY_HOURS,
      );
      const windowStart = now.getTime() - hours * 3_600_000;
      const floor = now.getTime() - MAX_REGISTRY_HOURS * 3_600_000;
      const cursorMs = Date.parse((await readCursor(REGISTRY_CURSOR)) ?? '');
      const since = Math.max(
        floor,
        Number.isFinite(cursorMs)
          ? Math.min(cursorMs, windowStart)
          : windowStart,
      );
      sweep = {
        since: new Date(since).toISOString(),
        page: null,
        startedAt: now.toISOString(),
      };
    }
    const read = await fetchRegistryPages(
      new Date(sweep.since),
      sweep.page,
      REGISTRY_PAGES_PER_RUN,
    );
    candidates = read.candidates;
    nextPage = read.nextPage;
    fetchFailed = read.failed;
  } else if (source === 'awesome') {
    candidates = await fetchAwesomeLists();
  } else if (source === 'npm') {
    candidates = await fetchNpmCandidates(now);
  } else {
    candidates = await fetchGithubTopicCandidates(now, githubToken);
  }

  const result = await ingestCandidates(db, candidates, {
    now,
    maxNew: MAX_NEW,
    deadline: startedAt + BUDGET_MS,
    githubToken,
    maxInstallRefresh: MAX_INSTALL_REFRESH,
  });
  let sweepStatus: string | undefined;
  if (sweep) {
    const step = nextSweepStep(sweep, {
      nextPage,
      clean:
        !fetchFailed &&
        result.deferred === 0 &&
        (result.installRefresh?.deferred ?? 0) === 0 &&
        !result.installRefreshFailed,
    });
    const save = (name: string, value: string) =>
      db
        .insert(jobCursors)
        .values({ name, value, updatedAt: now })
        .onConflictDoUpdate({
          target: jobCursors.name,
          set: { value, updatedAt: now },
        });
    if (step.kind === 'complete') {
      await save(REGISTRY_CURSOR, step.cursor);
      await db.delete(jobCursors).where(eq(jobCursors.name, REGISTRY_SWEEP));
      sweepStatus = `complete, cursor ${step.cursor}`;
    } else {
      await save(REGISTRY_SWEEP, JSON.stringify(step.sweep));
      sweepStatus =
        step.sweep.page === sweep.page
          ? `rereading from ${sweep.page ?? 'the first page'} (since ${sweep.since})`
          : `next page ${step.sweep.page} (since ${sweep.since})`;
    }
  }
  console.log(
    `[ingest] ${source}`,
    JSON.stringify({ ...result, sweep: sweepStatus, fetchFailed }),
  );
  return NextResponse.json({
    success: true,
    source,
    ...result,
    sweep: sweepStatus,
  });
}
