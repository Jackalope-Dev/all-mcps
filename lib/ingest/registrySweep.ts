/**
 * Where the registry ingest is in its read of the MCP Registry.
 *
 * The registry answers `updated_since` queries in pages ordered by server
 * name, not by date, so "everything since T" can't be read in slices of time.
 * A sweep is one pass over that answer: it starts at `since`, reads a few
 * pages per run (the page cursor is the registry's own `nextCursor`) and, when
 * the last page is done, moves the time cursor to when the sweep started.
 *
 * A run that leaves anything behind (the new-listing cap, the deadline, a
 * failed fetch or install refresh) keeps the sweep where it was, so the next
 * run reads the same pages again; what it inserted is now listed and skipped.
 * Nothing is dropped, and a run only ever holds a few pages in memory: reading
 * a 72-hour window in one go (6k+ entries, Dec 2026) failed every run.
 */
export type RegistrySweep = {
  /** ISO time the sweep reads from (`updated_since`). */
  since: string;
  /** The registry's `nextCursor` for the next page; null = first page. */
  page: string | null;
  /** ISO time the sweep started: the time cursor once it completes. */
  startedAt: string;
};

export type SweepOutcome = {
  /** The registry's cursor after the last page read; null = no more pages. */
  nextPage: string | null;
  /** True when the run left nothing behind and every fetch succeeded. */
  clean: boolean;
};

export type SweepStep =
  /** Keep reading: store this sweep for the next run. */
  | { kind: 'continue'; sweep: RegistrySweep }
  /** Done: move the time cursor here and drop the sweep. */
  | { kind: 'complete'; cursor: string };

export function nextSweepStep(
  sweep: RegistrySweep,
  outcome: SweepOutcome,
): SweepStep {
  if (!outcome.clean) return { kind: 'continue', sweep };
  if (outcome.nextPage) {
    return { kind: 'continue', sweep: { ...sweep, page: outcome.nextPage } };
  }
  return { kind: 'complete', cursor: sweep.startedAt };
}

/** A stored sweep, or null when the row is missing or unreadable. */
export function parseSweep(
  value: string | null | undefined,
): RegistrySweep | null {
  if (!value) return null;
  try {
    const v = JSON.parse(value) as Partial<RegistrySweep>;
    if (typeof v.since !== 'string' || typeof v.startedAt !== 'string') {
      return null;
    }
    if (!Number.isFinite(Date.parse(v.since))) return null;
    return {
      since: v.since,
      page: typeof v.page === 'string' && v.page ? v.page : null,
      startedAt: v.startedAt,
    };
  } catch {
    return null;
  }
}
