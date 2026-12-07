import assert from "node:assert/strict";
import test from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { Timestamp } from "firebase-admin/firestore";
import { type AiAttempt, observeAi, withAiRun } from "./aiMonitor.js";
import { extractEvents } from "./parser.js";
import { findFuzzyDuplicate } from "./firestore.js";
import type { ScrapedEvent } from "../scrapers/base.js";

const context = { source: "dice", runId: "dailyScrape-2026-12-07" };
const event = {
  title: "Never store this event title", description: "A limited exhibition", date: "2026-12-13", endDate: "2026-12-19",
  startTime: "10:00", endTime: "18:00", location: "Various locations", category: "happening", url: "https://example.com/exhibition",
  temporalStatus: "limited_run", temporalEvidence: "December 13–19",
};
const usage = { input_tokens: 120, output_tokens: 180, cache_read_input_tokens: 23, cache_creation_input_tokens: null };
const text = (value: string) => ({ content: [{ type: "text", text: value }], usage, stop_reason: "end_turn" });
const tool = (name: string, input: unknown) => ({ content: [{ type: "tool_use", name, input }], usage, stop_reason: "tool_use" });

function collector() {
  const entries: AiAttempt[] = [];
  return { entries, sink: async (entry: AiAttempt) => { entries.push(entry); } };
}

test("extraction attempts report malformed output and a successful retry, then report venue lookup independently", async () => {
  const { entries, sink } = collector();
  const replies = [text("malformed raw response"), text(JSON.stringify([event]))];
  const client = { messages: {
    stream: () => ({ finalMessage: async () => replies.shift()! }),
    create: async () => tool("report_locations", { locations: ["89 East 42nd Street, Manhattan"] }),
  } } as unknown as Anthropic;
  const output = await withAiRun(context, sink, () => extractEvents("raw source page", "dice", event.url, "secret", { client }));
  assert.equal(output.length, 1);
  assert.deepEqual(entries.map((entry) => [entry.step, entry.attempt, entry.status, entry.issue, entry.resultCount, entry.inputTokens, entry.outputTokens]), [
    ["extraction", 1, "error", "invalid_response", undefined, 143, 180],
    ["extraction", 2, "ok", undefined, 1, 143, 180],
    ["venue_lookup", 1, "ok", undefined, 1, 143, 180],
  ]);
  for (const entry of entries) {
    assert.equal(entry.source, "dice");
    assert.equal(entry.runId, context.runId);
    assert.ok(entry.durationMs >= 0);
  }
  assert.doesNotMatch(JSON.stringify(entries), /raw source page|raw response|secret/);
  assert.equal(entries[0].decisions, undefined);
  assert.equal(entries[1].decisions?.[0].subject, event.title);
  assert.equal(entries[1].decisions?.[0].choice, "Limited run");
  assert.equal(entries[2].decisions?.[0].facts[0].value, "Various locations");
  assert.deepEqual(entries[2].decisions?.[0].alternatives, ["89 East 42nd Street, Manhattan"]);
});

test("partially usable batches and fully rejected batches are distinct, without changing retry behavior", async () => {
  const { entries, sink } = collector();
  const good = { ...event, location: "89 East 42nd Street, Manhattan" };
  const replies = [text(JSON.stringify([{}])), text(JSON.stringify([good, {}]))];
  const client = { messages: { stream: () => ({ finalMessage: async () => replies.shift()! }) } } as unknown as Anthropic;
  const reasons: string[] = [];
  const result = await withAiRun(context, sink, () => extractEvents("page", "nycforfree", event.url, "secret", { client, report: { partial: (reason) => reasons.push(reason) } }));
  assert.equal(result.length, 1);
  assert.equal(reasons.length, 1);
  assert.deepEqual(entries.map((entry) => [entry.status, entry.resultCount, entry.rejectedCount]), [["error", 0, 1], ["partial", 1, 1]]);
});

test("duplicate matching records queue and replay identity and distinguishes no match from invalid output", async () => {
  const { entries, sink } = collector();
  const replies = [tool("report_duplicate", { match: "none" }), tool("report_duplicate", { match: "bogus" })];
  const client = { messages: { create: async () => replies.shift()! } } as unknown as Anthropic;
  const match = () => findFuzzyDuplicate({ ...event, sourceName: "dice" } as unknown as ScrapedEvent, new Date(0),
    [{ id: "event1", title: "Old event", location: "Old location", startTime: Timestamp.fromMillis(0) }], "secret", { client });
  assert.equal(await withAiRun({ ...context, queueAttempt: 2, replayId: "replay-1" }, sink, match), null);
  await assert.rejects(withAiRun({ ...context, queueAttempt: 3, replayId: "replay-1" }, sink, match), /Invalid duplicate-matching response/);
  assert.equal(entries[0].decisions?.[0].choice, "No duplicate found");
  assert.match(entries[0].decisions?.[0].alternatives?.[0] ?? "", /Old event/);
  assert.equal(entries[1].decisions, undefined);
  assert.deepEqual(entries.map((entry) => [entry.step, entry.queueAttempt, entry.replayId, entry.status, entry.resultCount, entry.issue]), [
    ["duplicate_match", 2, "replay-1", "ok", 0, undefined],
    ["duplicate_match", 3, "replay-1", "error", undefined, "invalid_response"],
  ]);
});

test("concurrent runs do not mix identity; a failed or stalled sink cannot change work outcomes", async () => {
  const { entries, sink } = collector();
  const second = { source: "posh", runId: "posh-2" };
  await Promise.all([context, second].map((run) => withAiRun(run, sink, async () => {
    await Promise.resolve();
    return observeAi("venue_lookup", "model", async ({ counts }) => counts(run === context ? 1 : 2));
  })));
  assert.deepEqual(Object.fromEntries(entries.map((entry) => [entry.source, [entry.runId, entry.resultCount]])), {
    dice: [context.runId, 1], posh: [second.runId, 2],
  });
  const work = () => observeAi("extraction", "model", async () => "unchanged result");
  assert.equal(await withAiRun(context, async () => { throw Error("monitor denied"); }, work), "unchanged result");
  assert.equal(await withAiRun(context, () => new Promise(() => {}), work, 1), "unchanged result");
  const failure = new Error("original provider failure");
  await assert.rejects(withAiRun(context, () => new Promise(() => {}), () => observeAi("extraction", "model", async () => { throw failure; }), 1), (error) => error === failure);
});

test("provider error classification is useful without recording raw error contents", async () => {
  const { entries, sink } = collector();
  for (const [status, message, issue] of [[400, "Your credit balance is too low", "billing"], [429, "private provider details", "rate_limit"], [503, "server proxy details", "provider_unavailable"]] as const) {
    const error = new Anthropic.APIError(status, undefined, message, {});
    await assert.rejects(withAiRun(context, sink, () => observeAi("extraction", "model", async () => { throw error; })), (actual) => actual === error);
    assert.equal(entries.at(-1)?.issue, issue);
    assert.doesNotMatch(JSON.stringify(entries), new RegExp(message));
  }
});
