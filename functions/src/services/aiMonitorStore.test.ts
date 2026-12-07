import assert from "node:assert/strict";
import test from "node:test";
import type { Firestore } from "firebase-admin/firestore";
import { AI_STEPS } from "./aiMonitor.js";
import { ATTEMPTS_PER_STEP, deleteExpiredAiAttempts, monitorWindow, readAiAttempts } from "./aiMonitorStore.js";

const HOUR = 3_600_000;
const now = Date.parse("2026-12-07T18:00:00Z");

test("monitor duration is explicitly restricted to two bounded periods", () => {
  for (const value of [undefined, null, {}, { hours: 24 }]) assert.equal(monitorWindow(value), 24);
  assert.equal(monitorWindow({ hours: 168 }), 168);
  for (const value of [true, [], "24", { hours: "168" }, { hours: 0 }, { hours: 169 }]) assert.equal(monitorWindow(value), null);
});

test("reads are bounded per step and explicitly project the allowed fields", async () => {
  const queries: unknown[][] = [];
  const firestore = {
    collection(name: string) {
      assert.equal(name, "_aiMonitor");
      return { doc: (step: string) => ({ collection(nested: string) {
        assert.equal(nested, "attempts");
        return { where: (...where: unknown[]) => ({ orderBy: (...order: unknown[]) => ({ limit: (limit: number) => ({ select: (...fields: string[]) => {
          assert.ok(fields.includes("decisionCount"));
          assert.ok(!fields.includes("decisions"));
          return { get: async () => {
          queries.push([step, where, order, limit]);
          const size = step === "extraction" ? ATTEMPTS_PER_STEP + 1 : step === "venue_lookup" ? 1 : 0;
          return { size, docs: Array.from({ length: size }, (_, i) => ({ id: `entry-${i}`, data: () => ({
            source: "dice", runId: "run", model: "model", attempt: 1, completedAtMs: now - i, durationMs: 1, status: "ok",
            privatePrompt: "must not leak", inputTokens: 0,
          }) })) };
        } };
        } }) }) }) };
      } }) };
    },
  } as unknown as Firestore;
  const result = await readAiAttempts(168, firestore, now);
  assert.deepEqual(queries, AI_STEPS.map((step) => [step, ["completedAtMs", ">=", now - 168 * HOUR], ["completedAtMs", "desc"], ATTEMPTS_PER_STEP + 1]));
  assert.deepEqual(result.steps.map(({ step, truncated, attempts }) => [step, truncated, attempts.length]), [
    ["extraction", true, ATTEMPTS_PER_STEP], ["venue_lookup", false, 1], ["duplicate_match", false, 0],
  ]);
  assert.deepEqual(result.steps[0].attempts[0], {
    id: "entry-0", step: "extraction", source: "dice", runId: "run", model: "model", attempt: 1,
    completedAtMs: now, durationMs: 1, status: "ok", inputTokens: 0,
  });
});

test("cleanup touches only expired monitoring rows and limits write batches", async () => {
  const pending = new Map<string, string[]>(AI_STEPS.map((step, index) => [step, Array.from({ length: index === 0 ? 401 : index }, (_, i) => `${step}/${i}`)]));
  const sizes: number[] = [];
  const firestore = {
    collection(name: string) {
      assert.equal(name, "_aiMonitor");
      return { doc: (step: string) => ({ collection(nested: string) {
        assert.equal(nested, "attempts");
        return { where: (...where: unknown[]) => {
          assert.deepEqual(where, ["completedAtMs", "<", now - 14 * 24 * HOUR]);
          return { orderBy: (order: string) => {
            assert.equal(order, "completedAtMs");
            return { limit: (size: number) => ({ get: async () => {
              const rows = pending.get(step)!.slice(0, size);
              return { empty: !rows.length, size: rows.length, docs: rows.map((ref) => ({ ref })) };
            } }) };
          } };
        } };
      } }) };
    },
    batch() {
      const deleted: string[] = [];
      return { delete: (ref: string) => { deleted.push(ref); }, commit: async () => {
        sizes.push(deleted.length);
        for (const ref of deleted) {
          const rows = pending.get(ref.split("/")[0])!;
          rows.splice(rows.indexOf(ref), 1);
        }
      } };
    },
  } as unknown as Firestore;
  assert.equal(await deleteExpiredAiAttempts(firestore, now), 404);
  assert.deepEqual(sizes.sort((a, b) => b - a), [400, 2, 1, 1]);
  assert.ok([...pending.values()].every((rows) => rows.length === 0));
});
