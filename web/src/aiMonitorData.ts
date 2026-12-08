export const STEPS = {
  extraction: { label: 'Event extraction', description: 'Pulls event candidates from source pages and feeds.' },
  venue_lookup: { label: 'Venue lookup', description: 'Suggests specific NYC addresses when a location is vague.' },
  duplicate_match: { label: 'Duplicate matching', description: 'Checks for an existing listing when exact matching is inconclusive.' },
};
export type Step = keyof typeof STEPS;
export type WindowHours = 24 | 168;
export type Outcome = 'ok' | 'partial' | 'error';
export type OutcomeFilter = 'all' | Outcome;

export const DECISION_RESULTS = {
  duplicate_found: { step: 'duplicate_match', label: 'Duplicate found' },
  location_not_found: { step: 'venue_lookup', label: 'No location found' },
} as const satisfies Record<string, { step: Step; label: string }>;
export type DecisionResultFilter = 'all' | keyof typeof DECISION_RESULTS;

export const ISSUES: Record<string, string> = {
  invalid_response: 'Invalid model response', output_limit: 'Output token limit', incomplete_response: 'Incomplete response',
  billing: 'Provider billing or credit balance', rate_limit: 'Provider rate limit', authentication: 'Provider authentication',
  provider_unavailable: 'Provider unavailable', timeout: 'Provider timeout', connection: 'Connection error',
  request_rejected: 'Provider rejected request', unexpected: 'Unexpected error',
};

export interface Attempt {
  id: string;
  step: Step;
  model: string;
  source: string;
  runId: string;
  replayId?: string;
  completedAtMs: number;
  durationMs: number;
  status: Outcome;
  issue?: string;
  inputTokens?: number;
  outputTokens?: number;
  resultCount?: number;
  rejectedCount?: number;
  attempt: number;
  queueAttempt?: number;
  decisionCount?: number;
}

export interface AiDecision {
  subject: string;
  choice: string;
  facts: { label: string; value: string }[];
  sourceUrl?: string;
  alternatives?: string[];
  alternativeCount?: number;
}

export type ReviewInput = { verdict: 'yes' } | { verdict: 'no'; correction: string };
export type SavedReview = ReviewInput & { updatedAtMs: number };
export interface DecisionBatch {
  decisionCount: number;
  decisions: AiDecision[];
  reviews: Record<string, SavedReview>;
}

export interface MonitorSnapshot {
  asOfMs: number;
  limitPerStep: number;
  steps: { step: Step; truncated: boolean; attempts: Attempt[] }[];
}

export function summarize(attempts: Attempt[]) {
  const durations = attempts.map((entry) => entry.durationMs).sort((a, b) => a - b);
  const tokenRows = attempts.filter((row) => row.inputTokens !== undefined && row.outputTokens !== undefined);
  return {
    count: attempts.length,
    errors: attempts.filter((entry) => entry.status === 'error').length,
    partial: attempts.filter((entry) => entry.status === 'partial').length,
    p95: durations.length ? durations[Math.ceil(durations.length * 0.95) - 1] : undefined,
    tokens: tokenRows.reduce((sum, row) => sum + row.inputTokens! + row.outputTokens!, 0),
    tokenRows: tokenRows.length,
  };
}

function matchesDecisionResult(entry: Attempt, result: DecisionResultFilter): boolean {
  if (result === 'all') return true;
  if (entry.step !== DECISION_RESULTS[result].step || entry.status !== 'ok') return false;
  // An unset count (for example, an interrupted call) is not a zero-result decision.
  return result === 'duplicate_found' ? entry.resultCount === 1 : entry.resultCount === 0;
}

export function filterAttempts(attempts: Attempt[], filters: { step: 'all' | Step; source: string; outcome: OutcomeFilter; runId: string; result?: DecisionResultFilter }) {
  const term = filters.runId.trim().toLowerCase();
  return attempts.filter((entry) =>
    (filters.step === 'all' || entry.step === filters.step) &&
    matchesDecisionResult(entry, filters.result ?? 'all') &&
    (!filters.source || entry.source === filters.source) &&
    (filters.outcome === 'all' || entry.status === filters.outcome) &&
    (!term || entry.runId.toLowerCase().includes(term) || entry.replayId?.toLowerCase().includes(term))
  ).sort((a, b) => b.completedAtMs - a.completedAtMs || a.id.localeCompare(b.id));
}
