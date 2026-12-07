import assert from "node:assert/strict";
import test from "node:test";
import { getAiDecisions, getAiMonitor, pipelineGate, pipelineGeocode, pipelineWrite, replayStage, saveAiFeedback, scrapeNow } from "./index.js";

const monitorRequest = (token?: { email: string; email_verified: boolean }, data: unknown = { hours: 24 }) =>
  ({ ...(token ? { auth: { token } } : {}), data }) as Parameters<typeof getAiMonitor.run>[0];

test("AI monitoring requires the verified admin and rejects unbounded reads", async () => {
  const owner = "kalli.feinberg@gmail.com";
  const denied = { code: "permission-denied" };
  await assert.rejects(getAiMonitor.run(monitorRequest()), denied);
  await assert.rejects(getAiMonitor.run(monitorRequest({ email: "other@example.com", email_verified: true })), denied);
  await assert.rejects(getAiMonitor.run(monitorRequest({ email: owner, email_verified: false })), denied);
  await assert.rejects(getAiMonitor.run(monitorRequest({ email: owner, email_verified: true }, { hours: 1000 })), { code: "invalid-argument" });
});

test("decision details and feedback both reject anonymous, other, and unverified accounts before database access", async () => {
  for (const endpoint of [getAiDecisions, saveAiFeedback]) {
    for (const token of [undefined, { email: "not-admin@example.com", email_verified: true }, { email: "kalli.feinberg@gmail.com", email_verified: false }]) {
      await assert.rejects(endpoint.run(monitorRequest(token)), { code: "permission-denied" });
    }
    await assert.rejects(endpoint.run(monitorRequest({ email: "kalli.feinberg@gmail.com", email_verified: true })), { code: "invalid-argument" });
  }
});

test("compiled Firebase v2 workers retain private IAM, bounded retries, rate budgets and secret separation", () => {
  const workers = [pipelineGate, pipelineGeocode, pipelineWrite];
  const attempts = [5, 6, 5];
  const timeouts = [60, 300, 300];
  workers.forEach((worker, i) => {
    const endpoint = worker.__endpoint;
    assert.equal(endpoint.platform, "gcfv2");
    assert.equal(endpoint.timeoutSeconds, timeouts[i]);
    assert.equal(endpoint.taskQueueTrigger!.retryConfig!.maxAttempts, attempts[i]);
    assert.deepEqual((endpoint.taskQueueTrigger as unknown as { invoker: string[] }).invoker, ["private"]);
  });
  assert.equal(pipelineGeocode.__endpoint.taskQueueTrigger!.rateLimits!.maxConcurrentDispatches, 1);
  assert.equal(pipelineGeocode.__endpoint.taskQueueTrigger!.rateLimits!.maxDispatchesPerSecond, 1);
  assert.equal(pipelineWrite.__endpoint.taskQueueTrigger!.rateLimits!.maxConcurrentDispatches, 1);
  assert.deepEqual(pipelineGate.__endpoint.secretEnvironmentVariables, []);
  assert.deepEqual(pipelineGeocode.__endpoint.secretEnvironmentVariables, []);
  assert.deepEqual(pipelineWrite.__endpoint.secretEnvironmentVariables, [{ key: "ANTHROPIC_API_KEY" }]);
});

test("unauthenticated manual force extraction returns before any secret/provider/database work", async () => {
  let status = 0;
  let body: unknown;
  const req = { header: () => undefined, query: { force: "1" }, headers: {}, method: "GET" } as unknown as Parameters<typeof scrapeNow>[0];
  const res = { status: (code: number) => { status = code; return res; }, json: (value: unknown) => { body = value; return res; } } as unknown as Parameters<typeof scrapeNow>[1];
  await scrapeNow(req, res);
  assert.equal(status, 403);
  assert.deepEqual(body, { error: "Admin only" });
});

test("unauthenticated replay rejects before any extraction or Firestore access", async () => {
  await assert.rejects(replayStage.run({ data: { stage: "extract", source: "dice", force: true } } as Parameters<typeof replayStage.run>[0]), /Admin only/);
});
