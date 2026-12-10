import { describe, expect, it } from 'vitest';
import { nextSweepStep, parseSweep, type RegistrySweep } from './registrySweep';

const sweep: RegistrySweep = {
  since: '2026-12-01T00:00:00.000Z',
  page: null,
  startedAt: '2026-12-09T01:00:00.000Z',
};

describe('nextSweepStep', () => {
  it('moves to the next page after a clean run', () => {
    expect(
      nextSweepStep(sweep, { nextPage: 'acme/x:1.0.0', clean: true }),
    ).toEqual({
      kind: 'continue',
      sweep: { ...sweep, page: 'acme/x:1.0.0' },
    });
  });

  it('rereads the same pages when a run left anything behind', () => {
    const mid = { ...sweep, page: 'acme/x:1.0.0' };
    expect(
      nextSweepStep(mid, { nextPage: 'zeta/y:2.0.0', clean: false }),
    ).toEqual({
      kind: 'continue',
      sweep: mid,
    });
  });

  it('moves the time cursor to the start of the sweep once the last page is done', () => {
    expect(
      nextSweepStep({ ...sweep, page: 'p' }, { nextPage: null, clean: true }),
    ).toEqual({
      kind: 'complete',
      cursor: sweep.startedAt,
    });
  });
});

describe('parseSweep', () => {
  it('reads a stored sweep and rejects anything else', () => {
    expect(parseSweep(JSON.stringify(sweep))).toEqual(sweep);
    expect(parseSweep(JSON.stringify({ ...sweep, page: 'p' }))?.page).toBe('p');
    expect(parseSweep('2026-10-19T17:31:50.316Z')).toBeNull();
    expect(parseSweep('{"since":"nope","startedAt":"x"}')).toBeNull();
    expect(parseSweep(null)).toBeNull();
  });
});
