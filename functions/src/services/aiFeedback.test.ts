import assert from "node:assert/strict";
import test from "node:test";
import type { Firestore } from "firebase-admin/firestore";
import { parseAttemptKey, parseReview, readAiDecisions, recordAiReview } from "./aiFeedback.js";
import { reviewText, reviewUrl } from "./aiDecision.js";

const key = { step: "extraction" as const, attemptId: "a14c98d3-c3f7-4321-be57-ecf3cac10aba" };
const first = { subject: "Event one", choice: "Limited run", facts: [] };
const second = { subject: "Event two", choice: "Scheduled event", facts: [] };

function fixture() {
  type Doc = Record<string, unknown>;
  const docs = new Map<string, Doc>();
  const attemptPath = `_aiMonitor/extraction/attempts/${key.attemptId}`;
  const feedbackPath = `_aiFeedback/extraction_${key.attemptId}`;
  docs.set(attemptPath, { decisions: [first, second], decisionCount: 63, model: "model", completedAtMs: 1, source: "dice", runId: "daily-1" });
  const read = (ref: string) => ({ data: () => docs.get(ref) });
  function collection(name: string) {
    return { doc: (id: string) => {
      const prefix = `${name}/${id}`;
      return name === "_aiMonitor" ? { collection: (nested: string) => collection(`${prefix}/${nested}`) } : prefix;
    } };
  }
  const db = {
    collection,
    getAll: async (...refs: string[]) => refs.map(read),
    runTransaction: async (work: (tx: unknown) => Promise<unknown>) => work({
      get: async (ref: string) => read(ref),
      set: (path: string, data: Doc, options: { mergeFields: string[] }) => {
        assert.equal(path, feedbackPath);
        assert.deepEqual(options.mergeFields, Object.keys(data));
        docs.set(path, { ...docs.get(path), ...data });
      },
    }),
  } as unknown as Firestore;
  return { db, docs, attemptPath, feedbackPath };
}

test("feedback validates bounded attempt keys, indices, and nonempty corrections", () => {
  assert.deepEqual(parseAttemptKey({ ...key, untrusted: "ignored" }), key);
  for (const data of [null, [], { ...key, step: "other" }, { ...key, attemptId: "../events" }]) assert.equal(parseAttemptKey(data), null);
  assert.deepEqual(parseReview({ ...key, index: 1, verdict: "no", correction: "  Use 7 PM  " }), { ...key, index: 1, review: { verdict: "no", correction: "Use 7 PM" } });
  assert.deepEqual(parseReview({ ...key, index: 0, verdict: "yes" }), { ...key, index: 0, review: { verdict: "yes" } });
  for (const value of [
    { index: 60, verdict: "yes" }, { index: -1, verdict: "yes" }, { index: 0.1, verdict: "yes" }, { index: "0", verdict: "yes" },
    { index: 0, verdict: "yes", correction: "not allowed" }, { index: 0, verdict: "no" },
    { index: 0, verdict: "no", correction: " \n " }, { index: 0, verdict: "no", correction: "x".repeat(1001) },
  ]) assert.equal(parseReview({ ...key, ...value }), null);
});

test("reviews are isolated per decision, read back and editable, and retained after the attempt expires", async () => {
  const { db, docs, attemptPath, feedbackPath } = fixture();
  assert.deepEqual(await readAiDecisions(key, db), { decisions: [first, second], decisionCount: 63, reviews: {} });
  assert.deepEqual(await recordAiReview({ ...key, index: 0, review: { verdict: "no", correction: "Should be 7 PM" } }, db, 10), { verdict: "no", correction: "Should be 7 PM", updatedAtMs: 10 });
  await recordAiReview({ ...key, index: 1, review: { verdict: "no", correction: "Not an event" } }, db, 11);
  await recordAiReview({ ...key, index: 0, review: { verdict: "yes" } }, db, 12);
  assert.equal(await recordAiReview({ ...key, index: 2, review: { verdict: "yes" } }, db, 13), null);
  assert.deepEqual((await readAiDecisions(key, db))?.reviews, {
    0: { verdict: "yes", updatedAtMs: 12 }, 1: { verdict: "no", correction: "Not an event", updatedAtMs: 11 },
  });
  assert.deepEqual(docs.get(feedbackPath)?.choice0, { decision: first, verdict: "yes", updatedAtMs: 12 });
  assert.deepEqual(docs.get(attemptPath)?.decisions, [first, second]);
  docs.delete(attemptPath);
  assert.equal(await readAiDecisions(key, db), null);
  assert.equal(await recordAiReview({ ...key, index: 0, review: { verdict: "no", correction: "too late" } }, db), null);
  assert.deepEqual(docs.get(feedbackPath)?.choice1, { decision: second, verdict: "no", correction: "Not an event", updatedAtMs: 11 });
});

test("historical attempts without a decision cannot acquire orphan feedback", async () => {
  const { db, docs, attemptPath, feedbackPath } = fixture();
  docs.set(attemptPath, { status: "ok" });
  assert.deepEqual(await readAiDecisions(key, db), { decisions: [], decisionCount: 0, reviews: {} });
  assert.equal(await recordAiReview({ ...key, index: 0, review: { verdict: "yes" } }, db), null);
  assert.equal(docs.has(feedbackPath), false);
});

test("choice context is bounded and source links do not preserve secrets in URL parameters", () => {
  assert.equal(reviewText("  hello\nworld \u0000 "), "hello world");
  assert.equal(reviewText("abcdefghij", 5), "abcd…");
  assert.equal(reviewUrl("https://example.com/event?k=secret#secret"), "https://example.com/event");
  assert.equal(reviewUrl("javascript:alert(1)"), undefined);
  assert.equal(reviewUrl("https://name:password@example.com/event"), undefined);
});
