import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { AI_STEPS, type AiAttempt, type AiStep } from "./aiMonitor.js";
import { CORRECTION_LIMIT, REVIEW_LIMIT } from "./aiDecision.js";
import { aiAttemptRef } from "./aiMonitorStore.js";

type AttemptKey = { step: AiStep; attemptId: string };
type Review = { verdict: "yes" } | { verdict: "no"; correction: string };
type ReviewRequest = AttemptKey & { index: number; review: Review };
type SavedReview = Review & { updatedAtMs: number };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function parseAttemptKey(data: unknown): AttemptKey | null {
  const { step, attemptId } = asRecord(data);
  if (typeof step !== "string" || !AI_STEPS.includes(step as AiStep) || typeof attemptId !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(attemptId)) return null;
  return { step: step as AiStep, attemptId };
}

export function parseReview(data: unknown): ReviewRequest | null {
  const key = parseAttemptKey(data);
  if (!key) return null;
  const { verdict, correction, index } = asRecord(data);
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= REVIEW_LIMIT) return null;
  if (verdict === "yes" && correction === undefined) return { ...key, index, review: { verdict } };
  if (verdict !== "no" || typeof correction !== "string" || correction.length > CORRECTION_LIMIT || !correction.trim()) return null;
  return { ...key, index, review: { verdict, correction: correction.trim() } };
}

const feedbackRef = (db: Firestore, { step, attemptId }: AttemptKey) => db.collection("_aiFeedback").doc(`${step}_${attemptId}`);
const choiceKey = (index: number) => `choice${index}`;

export async function readAiDecisions(key: AttemptKey, db: Firestore = getFirestore()) {
  const [attemptDoc, feedbackDoc] = await db.getAll(aiAttemptRef(db, key.step, key.attemptId), feedbackRef(db, key));
  const attempt = attemptDoc.data() as AiAttempt | undefined;
  if (!attempt) return null;
  const decisions = attempt.decisions ?? [];
  const reviews: Record<string, SavedReview> = {};
  const saved = feedbackDoc.data();
  for (const [index] of decisions.entries()) {
    const value = saved?.[choiceKey(index)];
    if (value?.verdict === "yes") reviews[index] = { verdict: "yes", updatedAtMs: value.updatedAtMs };
    if (value?.verdict === "no") reviews[index] = { verdict: "no", correction: value.correction, updatedAtMs: value.updatedAtMs };
  }
  return { decisions, reviews, decisionCount: attempt.decisionCount ?? decisions.length };
}

export async function recordAiReview(input: ReviewRequest, db: Firestore = getFirestore(), now = Date.now()): Promise<SavedReview | null> {
  return db.runTransaction(async (transaction) => {
    const attempt = (await transaction.get(aiAttemptRef(db, input.step, input.attemptId))).data() as AiAttempt | undefined;
    const decision = attempt?.decisions?.[input.index];
    if (!attempt || !decision) return null;
    const key = choiceKey(input.index);
    const saved = { ...input.review, updatedAtMs: now };
    // Retain the reviewed example independently when temporary telemetry expires.
    // Replace just this choice's map atomically so edits don't overwrite other reviews.
    transaction.set(feedbackRef(db, input), {
      attemptId: input.attemptId, step: input.step, source: attempt.source, runId: attempt.runId,
      model: attempt.model, completedAtMs: attempt.completedAtMs,
      [key]: { decision, ...saved },
    }, { mergeFields: ["attemptId", "step", "source", "runId", "model", "completedAtMs", key] });
    return saved;
  });
}
