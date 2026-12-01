import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyThirdSelectedLoadRollbackIntent } from "./recovery-gmail-selected-load-third-resume-intent.js";
import { verifyThirdSelectedLoadRollbackNextFence } from "./recovery-gmail-selected-load-third-rollback-next-fence.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import type { WeeklyRunLease } from "./weekly-run-journal.js";

const kind = "zivv-third-selected-load-committed-rollback-continuation";
const digest = /^[a-f0-9]{64}$/;
export const maxThirdSelectedLoadCommittedRollbackContinuationBytes = 8192;
export interface ThirdSelectedLoadCommittedRollbackContinuationEvidence {
  ledgerRevision: string;
  committedAtEpochMs: number;
  observedJournalSha256: string;
  observedInventorySha256: string;
  previousOwner: WeeklyRunLease;
}
export interface ThirdSelectedLoadCommittedRollbackContinuation {
  runId: string;
  rollbackSha256: string;
  nextFenceSha256: string | null;
  evidence: ThirdSelectedLoadCommittedRollbackContinuationEvidence;
  owner: string;
  fence: number;
  startedAtEpochMs: number;
  deadlineEpochMs: number;
}
function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_COMMITTED_ROLLBACK_CONTINUATION");
}
function signedBody(
  evidence: ThirdSelectedLoadCommittedRollbackContinuationEvidence,
  rollbackBytes: Buffer,
  nextFenceBytes: Buffer | undefined,
  startedAtEpochMs: number,
  key: Buffer
) {
  const parent = verifyThirdSelectedLoadRollbackIntent(rollbackBytes, key);
  const latest = nextFenceBytes
    ? verifyThirdSelectedLoadRollbackNextFence(
        nextFenceBytes,
        rollbackBytes,
        key
      )
    : parent;
  const {
    ledgerRevision,
    committedAtEpochMs,
    observedJournalSha256,
    observedInventorySha256,
    previousOwner,
  } = evidence;
  const { scope, owner, fence, expiresAtEpochMs } = previousOwner;
  const deadlineEpochMs = startedAtEpochMs + 180_000;
  if (
    ![ledgerRevision, observedJournalSha256, observedInventorySha256].every(
      (value) => typeof value === "string" && digest.test(value)
    ) ||
    scope !== parent.previousOwner.scope ||
    owner !== latest.owner ||
    fence !== latest.fence ||
    !Number.isSafeInteger(fence + 1) ||
    !Number.isSafeInteger(committedAtEpochMs) ||
    !Number.isSafeInteger(expiresAtEpochMs) ||
    committedAtEpochMs < latest.startedAtEpochMs ||
    committedAtEpochMs >= expiresAtEpochMs ||
    expiresAtEpochMs <= 0 ||
    expiresAtEpochMs > latest.deadlineEpochMs ||
    !Number.isSafeInteger(startedAtEpochMs) ||
    !Number.isSafeInteger(deadlineEpochMs) ||
    startedAtEpochMs < latest.deadlineEpochMs ||
    startedAtEpochMs <= expiresAtEpochMs
  )
    return invalid();
  const intent: ThirdSelectedLoadCommittedRollbackContinuation = {
    runId: parent.runId,
    rollbackSha256: sha256(rollbackBytes),
    nextFenceSha256: nextFenceBytes ? sha256(nextFenceBytes) : null,
    evidence: {
      ledgerRevision,
      committedAtEpochMs,
      observedJournalSha256,
      observedInventorySha256,
      previousOwner: { scope, owner, fence, expiresAtEpochMs },
    },
    owner,
    fence: fence + 1,
    startedAtEpochMs,
    deadlineEpochMs,
  };
  return { kind, version: 1, intent };
}
function authenticate(body: ReturnType<typeof signedBody>, key: Buffer) {
  return createHmac("sha256", key)
    .update(kind + "/v1\0")
    .update(canonicalJson(body))
    .digest();
}
function encode(body: ReturnType<typeof signedBody>, signature: string) {
  return Buffer.from(canonicalJson({ ...body, signature }) + "\n");
}
export function signThirdSelectedLoadCommittedRollbackContinuation(
  evidence: ThirdSelectedLoadCommittedRollbackContinuationEvidence,
  rollbackBytes: Buffer,
  nextFenceBytes: Buffer | undefined,
  startedAtEpochMs: number,
  key: Buffer
): Buffer {
  const body = signedBody(
    evidence,
    rollbackBytes,
    nextFenceBytes,
    startedAtEpochMs,
    key
  );
  return encode(body, authenticate(body, key).toString("hex"));
}
export function verifyThirdSelectedLoadCommittedRollbackContinuation(
  bytes: Buffer,
  rollbackBytes: Buffer,
  nextFenceBytes: Buffer | undefined,
  key: Buffer
): ThirdSelectedLoadCommittedRollbackContinuation {
  try {
    if (
      !Buffer.isBuffer(bytes) ||
      !bytes.length ||
      bytes.length > maxThirdSelectedLoadCommittedRollbackContinuationBytes
    )
      return invalid();
    const parsed = JSON.parse(bytes.toString("utf8")) as {
      signature?: unknown;
      intent?: ThirdSelectedLoadCommittedRollbackContinuation;
    };
    if (
      typeof parsed?.signature !== "string" ||
      !digest.test(parsed.signature) ||
      !parsed.intent
    )
      return invalid();
    const body = signedBody(
      parsed.intent.evidence,
      rollbackBytes,
      nextFenceBytes,
      parsed.intent.startedAtEpochMs,
      key
    );
    if (
      !bytes.equals(encode(body, parsed.signature)) ||
      !timingSafeEqual(
        Buffer.from(parsed.signature, "hex"),
        authenticate(body, key)
      )
    )
      return invalid();
    return body.intent;
  } catch {
    return invalid();
  }
}
export function assertThirdSelectedLoadCommittedRollbackContinuationCurrent(
  intent: ThirdSelectedLoadCommittedRollbackContinuation,
  evidence: ThirdSelectedLoadCommittedRollbackContinuationEvidence,
  nowEpochMs: number
): void {
  if (
    !Number.isSafeInteger(nowEpochMs) ||
    nowEpochMs < intent.startedAtEpochMs ||
    nowEpochMs >= intent.deadlineEpochMs ||
    canonicalJson(intent.evidence) !== canonicalJson(evidence)
  )
    return invalid();
}
