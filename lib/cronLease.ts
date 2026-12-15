import { and, eq, lt } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { jobCursors } from '../db/schema';

/**
 * A run lease in job_cursors, so two overlapping cron runs of one job never
 * work at the same time. The registry ingest needs this: on Dec 9-10 2026 a
 * run that outlived its 15-minute tick overlapped the next one, both read the
 * same registry pages before either had inserted, and each inserted the same
 * ~60 servers a few seconds apart (twin listings such as mirov / mirov-2).
 *
 * One row per lease, `lock:<name>`: value is the holder's token, updated_at
 * when it was taken. Taking it is a single upsert that only overwrites a row
 * older than the TTL, so a run that crashed without releasing blocks the job
 * for at most `ttlMs`, never forever.
 */

type Db = DrizzleD1Database<Record<string, never>>;

const leaseRow = (name: string) => `lock:${name}`;

/** The token if this run now holds the lease, null if a live run does. */
export async function acquireLease(
  db: Db,
  name: string,
  ttlMs: number,
  now: Date = new Date(),
): Promise<string | null> {
  const token = crypto.randomUUID();
  // updated_at is stored in whole seconds; compare at that precision.
  const staleBefore = new Date(
    Math.floor((now.getTime() - ttlMs) / 1000) * 1000,
  );
  const rows = await db
    .insert(jobCursors)
    .values({ name: leaseRow(name), value: token, updatedAt: now })
    .onConflictDoUpdate({
      target: jobCursors.name,
      set: { value: token, updatedAt: now },
      setWhere: lt(jobCursors.updatedAt, staleBefore),
    })
    .returning({ value: jobCursors.value });
  return rows[0]?.value === token ? token : null;
}

/** Gives the lease back, only if this run still holds it. */
export async function releaseLease(
  db: Db,
  name: string,
  token: string,
): Promise<void> {
  await db
    .delete(jobCursors)
    .where(
      and(eq(jobCursors.name, leaseRow(name)), eq(jobCursors.value, token)),
    );
}
