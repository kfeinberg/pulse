import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { AI_STEPS, type AiAttempt, type AiStep } from "./aiMonitor.js";

export function aiAttemptRef(db: Firestore, step: AiStep, id: string) {
  return collection(db, step).doc(id);
}

const HOUR = 60 * 60 * 1000;
export const ATTEMPTS_PER_STEP = 200;
const RETENTION_HOURS = 14 * 24;

function collection(db: Firestore, step: AiStep) {
  return db.collection("_aiMonitor").doc(step).collection("attempts");
}

export async function saveAiAttempt(entry: AiAttempt): Promise<void> {
  await collection(getFirestore(), entry.step).doc(entry.id).set(entry);
}

export function monitorWindow(data: unknown): 24 | 168 | null {
  if (data === undefined || data === null) return 24;
  if (typeof data !== "object" || Array.isArray(data)) return null;
  const hours = (data as { hours?: unknown }).hours;
  return hours === undefined ? 24 : hours === 24 || hours === 168 ? hours : null;
}

const ATTEMPT_FIELDS = ["source", "runId", "model", "attempt", "queueAttempt", "replayId", "completedAtMs",
  "durationMs", "status", "issue", "inputTokens", "outputTokens", "resultCount", "rejectedCount", "decisionCount"];

export async function readAiAttempts(hours: 24 | 168, db: Firestore = getFirestore(), now = Date.now()) {
  return {
    asOfMs: now,
    limitPerStep: ATTEMPTS_PER_STEP,
    steps: await Promise.all(AI_STEPS.map(async (step) => {
      const snapshot = await collection(db, step).where("completedAtMs", ">=", now - hours * HOUR)
        .orderBy("completedAtMs", "desc").limit(ATTEMPTS_PER_STEP + 1).select(...ATTEMPT_FIELDS).get();
      return {
        step,
        truncated: snapshot.size > ATTEMPTS_PER_STEP,
        attempts: snapshot.docs.slice(0, ATTEMPTS_PER_STEP).map((doc): AiAttempt => {
          // Project explicitly: adding a storage field must not expose it to the client.
          const { source, runId, model, attempt, queueAttempt, replayId, completedAtMs, durationMs, status,
            issue, inputTokens, outputTokens, resultCount, rejectedCount, decisionCount } = doc.data() as AiAttempt;
          return { id: doc.id, step, source, runId, model, attempt, completedAtMs, durationMs, status,
            ...(queueAttempt === undefined ? {} : { queueAttempt }), ...(replayId === undefined ? {} : { replayId }),
            ...(issue === undefined ? {} : { issue }), ...(inputTokens === undefined ? {} : { inputTokens }),
            ...(outputTokens === undefined ? {} : { outputTokens }), ...(resultCount === undefined ? {} : { resultCount }),
            ...(rejectedCount === undefined ? {} : { rejectedCount }), ...(decisionCount === undefined ? {} : { decisionCount }) };
        }),
      };
    })),
  };
}

// Keep the cleanup bounded even if there is a backlog. The monitor only
// queries the last week regardless of whether cleanup is delayed.
export async function deleteExpiredAiAttempts(db: Firestore = getFirestore(), now = Date.now()): Promise<number> {
  const counts = await Promise.all(AI_STEPS.map(async (step) => {
    const expired = collection(db, step).where("completedAtMs", "<", now - RETENTION_HOURS * HOUR).orderBy("completedAtMs");
    let removed = 0;
    for (let i = 0; i < 6; i++) {
      const snapshot = await expired.limit(400).get();
      if (snapshot.empty) break;
      const batch = db.batch();
      for (const doc of snapshot.docs) batch.delete(doc.ref);
      await batch.commit();
      removed += snapshot.size;
      if (snapshot.size < 400) break;
    }
    return removed;
  }));
  return counts.reduce((sum, count) => sum + count, 0);
}
