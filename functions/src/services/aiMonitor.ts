import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import Anthropic from "@anthropic-ai/sdk";
import { REVIEW_LIMIT, type AiDecision } from "./aiDecision.js";

export const AI_STEPS = ["extraction", "venue_lookup", "duplicate_match"] as const;
export type AiStep = typeof AI_STEPS[number];
export type AiIssue = "invalid_response" | "output_limit" | "incomplete_response" |
  "billing" | "rate_limit" | "authentication" | "provider_unavailable" |
  "timeout" | "connection" | "request_rejected" | "unexpected";

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

interface RunContext {
  source: string;
  runId: string;
  queueAttempt?: number;
  replayId?: string;
}

export interface AiAttempt extends RunContext {
  id: string;
  step: AiStep;
  model: string;
  attempt: number;
  completedAtMs: number;
  durationMs: number;
  status: "ok" | "partial" | "error";
  issue?: AiIssue;
  inputTokens?: number;
  outputTokens?: number;
  resultCount?: number;
  rejectedCount?: number;
  decisions?: AiDecision[];
  decisionCount?: number;
}

type Sink = (entry: AiAttempt) => Promise<unknown>;
const scope = new AsyncLocalStorage<{ context: RunContext; emit: (entry: AiAttempt) => void }>();

// A telemetry outage must not fail or retry the pipeline work. Let writes run
// alongside that work, then give pending writes a bounded grace period.
export async function withAiRun<T>(context: RunContext, sink: Sink, work: () => Promise<T>, graceMs = 1500): Promise<T> {
  const pending = new Set<Promise<void>>();
  let lost = 0;
  const emit = (entry: AiAttempt) => {
    if (pending.size >= 32) { lost++; return; }
    const write = Promise.resolve().then(() => sink(entry)).then(() => undefined, () => { lost++; });
    pending.add(write);
    void write.then(() => pending.delete(write));
  };
  try {
    return await scope.run({ context, emit }, work);
  } finally {
    if (pending.size) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all(pending),
          new Promise<void>((resolve) => { timer = setTimeout(resolve, graceMs); }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    if (lost || pending.size) console.warn("AI monitoring writes failed or did not settle", { lost, pending: pending.size });
  }
}

export class AiResponseError extends Error {
  constructor(readonly issue: "invalid_response" | "output_limit" | "incomplete_response", message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

function classify(error: unknown): AiIssue {
  if (error instanceof AiResponseError) return error.issue;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (error instanceof Anthropic.APIConnectionError) return "connection";
  if (error instanceof Anthropic.APIError) {
    if (error.status === 429) return "rate_limit";
    if (error.status === 401 || error.status === 403) return "authentication";
    if (error.status === 402 || (error.status === 400 && /credit balance|billing/i.test(error.message))) return "billing";
    if (error.status !== undefined && error.status >= 500) return "provider_unavailable";
    return "request_rejected";
  }
  return "unexpected";
}

interface AttemptDetails {
  usage(value: Usage | undefined): void;
  counts(resultCount: number, rejectedCount?: number): void;
  decisions(build: () => AiDecision[], total?: number): void;
}

const nonnegative = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export async function observeAi<T>(step: AiStep, model: string, work: (details: AttemptDetails) => Promise<T>, attempt = 1): Promise<T> {
  const current = scope.getStore();
  if (!current) return work({ usage() {}, counts() {}, decisions() {} });
  const start = performance.now();
  const fields: Pick<AiAttempt, "inputTokens" | "outputTokens" | "resultCount" | "rejectedCount" | "decisions" | "decisionCount"> = {};
  let issue: AiIssue | undefined;
  try {
    return await work({
      usage(usage) {
        if (nonnegative(usage?.input_tokens)) {
          fields.inputTokens = usage.input_tokens + (nonnegative(usage.cache_creation_input_tokens) ? usage.cache_creation_input_tokens : 0)
            + (nonnegative(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : 0);
        }
        if (nonnegative(usage?.output_tokens)) fields.outputTokens = usage.output_tokens;
      },
      counts(resultCount, rejectedCount) {
        if (nonnegative(resultCount)) fields.resultCount = resultCount;
        if (nonnegative(rejectedCount)) fields.rejectedCount = rejectedCount;
      },
      decisions(build, total) {
        try {
          const rows = build();
          if (!rows.length) return;
          fields.decisions = rows.slice(0, REVIEW_LIMIT);
          fields.decisionCount = Math.max(rows.length, total ?? 0);
        } catch {
          // Display-only telemetry must never change an extraction/write outcome.
          console.warn("AI choice summary could not be captured");
        }
      },
    });
  } catch (error) {
    issue = classify(error);
    throw error;
  } finally {
    const { source, runId, queueAttempt, replayId } = current.context;
    const status = issue || (fields.rejectedCount && fields.resultCount === 0) ? "error"
      : fields.rejectedCount ? "partial" : "ok";
    current.emit({
      id: randomUUID(), step, model, attempt, source, runId,
      ...(queueAttempt === undefined ? {} : { queueAttempt }),
      ...(replayId === undefined ? {} : { replayId }),
      completedAtMs: Date.now(), durationMs: Math.round(performance.now() - start), status, ...fields,
      ...(issue ? { issue } : fields.rejectedCount ? { issue: "invalid_response" } : {}),
    });
  }
}
