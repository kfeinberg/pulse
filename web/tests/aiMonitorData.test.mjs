import assert from 'node:assert/strict';
import test from 'node:test';
import { filterAttempts, summarize } from '../src/aiMonitorData.ts';

const base = { step: 'extraction', source: 'dice', runId: 'dailyScrape-2026-12-07', status: 'ok', durationMs: 10, completedAtMs: 1 };

test('summaries distinguish failures, partial results and missing token counts', () => {
  const attempts = [
    { ...base, status: 'error', durationMs: 2000 },
    { ...base, status: 'partial', durationMs: 500, inputTokens: 100, outputTokens: 15 },
    { ...base, inputTokens: 0, outputTokens: 0 },
  ];
  assert.deepEqual(summarize(attempts), { count: 3, errors: 1, partial: 1, p95: 2000, tokens: 115, tokenRows: 2 });
  assert.deepEqual(summarize([]), { count: 0, errors: 0, partial: 0, p95: undefined, tokens: 0, tokenRows: 0 });
});

test('filters combine step, source, outcome, and case-insensitive run/replay ID, newest first', () => {
  const first = { ...base, id: 'first', status: 'error' };
  const later = { ...first, id: 'later', completedAtMs: 2, runId: 'other', replayId: 'Replay-2026-12-07' };
  const attempts = [first, { ...first, id: 'wrong-source', source: 'posh' }, later,
    { ...first, id: 'wrong-step', step: 'duplicate_match' }, { ...first, id: 'wrong-outcome', status: 'ok' }];
  assert.deepEqual(filterAttempts(attempts, { step: 'extraction', source: 'dice', outcome: 'error', runId: ' 2026-12-07 ' }), [later, first]);
  assert.deepEqual(filterAttempts(attempts, { step: 'all', source: '', outcome: 'all', runId: ' REPLAY ' }), [later]);
});
