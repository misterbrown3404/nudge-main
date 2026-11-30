import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startReviewerResponseWorker } from '../reviewer-worker.mjs';

describe('reviewer-response worker', () => {
  it('runs immediately and on its interval without overlapping sweeps', async () => {
    let tick;
    let resolveFirst;
    let runs = 0;
    const stop = startReviewerResponseWorker({
      intervalMs: 60_000,
      setIntervalImpl: callback => { tick = callback; return { unref() {} }; },
      clearIntervalImpl: () => {},
      run: () => {
        runs += 1;
        if (runs === 1) return new Promise(resolve => { resolveFirst = resolve; });
      },
    });
    assert.equal(runs, 1, 'the first sweep starts immediately');
    tick();
    assert.equal(runs, 1, 'a timer tick cannot overlap the running sweep');
    resolveFirst();
    await new Promise(resolve => setImmediate(resolve));
    tick();
    assert.equal(runs, 2, 'the next timer tick runs after completion');
    stop();
  });

  it('stops future timer work and contains sweep errors', async () => {
    let tick;
    let runs = 0;
    const errors = [];
    const stop = startReviewerResponseWorker({
      setIntervalImpl: callback => { tick = callback; return { unref() {} }; },
      clearIntervalImpl: () => {},
      run: async () => { runs += 1; throw Object.assign(new Error('private detail'), { code: 'DB_DOWN' }); },
      onError: error => errors.push(error.code),
    });
    await new Promise(resolve => setImmediate(resolve));
    stop();
    tick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(runs, 1);
    assert.deepEqual(errors, ['DB_DOWN']);
  });
});
