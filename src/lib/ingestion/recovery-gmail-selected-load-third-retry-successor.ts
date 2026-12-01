import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyThirdSelectedLoadResumeIntent } from "./recovery-gmail-selected-load-third-resume-intent.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import type { WeeklyRunLease } from "./weekly-run-journal.js";
import { maxThirdSelectedLoadRetrySuccessorBytes } from "./recovery-gmail-selected-load-frame-limits.js";

export { maxThirdSelectedLoadRetrySuccessorBytes } from "./recovery-gmail-selected-load-frame-limits.js";

const kind = "zivv-selected-third-load-retry-successor";
const digest = /^[a-f0-9]{64}$/;

interface AcquiredRetryEvidence {
  owner: WeeklyRunLease;
  observedJournalSha256: string;
  observedInventorySha256: string;
}

export interface ThirdSelectedLoadRetrySuccessor {
  runId: string;
  retryIntentSha256: string;
  observedJournalSha256: string;
  observedInventorySha256: string;
  previousOwner: WeeklyRunLease;
  owner: string;
  fence: number;
  startedAtEpochMs: number;
  deadlineEpochMs: number;
}

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_RETRY_SUCCESSOR");
}

function bodyFor(
  retryIntent: Buffer,
  evidence: AcquiredRetryEvidence,
  startedAtEpochMs: number,
  key: Buffer
) {
  const prior = verifyThirdSelectedLoadResumeIntent(retryIntent, key);
  const { scope, owner, fence, expiresAtEpochMs } = evidence.owner;
  const { observedJournalSha256, observedInventorySha256 } = evidence;
  const deadlineEpochMs = startedAtEpochMs + 180_000;
  if (
    scope !== prior.previousOwner.scope ||
    owner !== prior.owner ||
    fence !== prior.fence ||
    !Number.isSafeInteger(fence + 1) ||
    !Number.isSafeInteger(expiresAtEpochMs) ||
    (expiresAtEpochMs !== 0 &&
      (expiresAtEpochMs < prior.startedAtEpochMs ||
        expiresAtEpochMs > prior.deadlineEpochMs)) ||
    !Number.isSafeInteger(startedAtEpochMs) ||
    !Number.isSafeInteger(deadlineEpochMs) ||
    startedAtEpochMs < prior.deadlineEpochMs ||
    startedAtEpochMs <= expiresAtEpochMs ||
    typeof observedJournalSha256 !== "string" ||
    !digest.test(observedJournalSha256) ||
    typeof observedInventorySha256 !== "string" ||
    !digest.test(observedInventorySha256)
  )
    return invalid();
  const intent: ThirdSelectedLoadRetrySuccessor = {
    runId: prior.runId,
    retryIntentSha256: sha256(retryIntent),
    observedJournalSha256,
    observedInventorySha256,
    previousOwner: { scope, owner, fence, expiresAtEpochMs },
    owner,
    fence: fence + 1,
    startedAtEpochMs,
    deadlineEpochMs,
  };
  return { kind, version: 1, intent };
}

function authenticate(body: ReturnType<typeof bodyFor>, key: Buffer) {
  return createHmac("sha256", key)
    .update(kind + "/v1\0")
    .update(canonicalJson(body))
    .digest();
}

function encode(body: ReturnType<typeof bodyFor>, signature: string) {
  return Buffer.from(canonicalJson({ ...body, signature }) + "\n");
}

/** Sign one fence after the already-acquired retry's lease and deadline. */
export function signThirdSelectedLoadRetrySuccessor(
  retryIntent: Buffer,
  evidence: AcquiredRetryEvidence,
  startedAtEpochMs: number,
  key: Buffer
) {
  const body = bodyFor(retryIntent, evidence, startedAtEpochMs, key);
  return encode(body, authenticate(body, key).toString("hex"));
}

export function verifyThirdSelectedLoadRetrySuccessor(
  bytes: Buffer,
  retryIntent: Buffer,
  key: Buffer
) {
  try {
    if (
      !Buffer.isBuffer(bytes) ||
      bytes.length < 1 ||
      bytes.length > maxThirdSelectedLoadRetrySuccessorBytes
    )
      return invalid();
    const parsed = JSON.parse(bytes.toString("utf8")) as {
      signature?: unknown;
      intent?: ThirdSelectedLoadRetrySuccessor;
    };
    const signature = parsed?.signature;
    const intent = parsed?.intent;
    if (typeof signature !== "string" || !digest.test(signature) || !intent)
      return invalid();
    const body = bodyFor(
      retryIntent,
      {
        owner: intent.previousOwner,
        observedJournalSha256: intent.observedJournalSha256,
        observedInventorySha256: intent.observedInventorySha256,
      },
      intent.startedAtEpochMs,
      key
    );
    if (
      !bytes.equals(encode(body, signature)) ||
      !timingSafeEqual(Buffer.from(signature, "hex"), authenticate(body, key))
    )
      return invalid();
    return body.intent;
  } catch {
    return invalid();
  }
}

/** Fresh physical and journal evidence must reproduce the signed successor. */
export function assertThirdSelectedLoadRetrySuccessorCurrent(
  successor: ThirdSelectedLoadRetrySuccessor,
  evidence: AcquiredRetryEvidence,
  nowEpochMs: number
): void {
  if (
    !Number.isSafeInteger(nowEpochMs) ||
    nowEpochMs < successor.startedAtEpochMs ||
    nowEpochMs >= successor.deadlineEpochMs ||
    canonicalJson(successor.previousOwner) !== canonicalJson(evidence.owner) ||
    successor.observedJournalSha256 !== evidence.observedJournalSha256 ||
    successor.observedInventorySha256 !== evidence.observedInventorySha256
  )
    return invalid();
}
