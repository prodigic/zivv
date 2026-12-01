import { createHmac, timingSafeEqual } from "node:crypto";

import { verifyThirdSelectedLoadRollbackIntent } from "./recovery-gmail-selected-load-third-resume-intent.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import type { WeeklyRunLease } from "./weekly-run-journal.js";

const kind = "zivv-third-selected-load-rollback-next-fence";
const digest = /^[a-f0-9]{64}$/;
export const maxThirdSelectedLoadRollbackNextFenceBytes = 8192;

export interface ThirdSelectedLoadRollbackNextFenceEvidence {
  observedJournalSha256: string;
  observedInventorySha256: string;
  previousOwner: WeeklyRunLease;
}

export interface ThirdSelectedLoadRollbackNextFence {
  runId: string;
  rollbackSha256: string;
  evidence: ThirdSelectedLoadRollbackNextFenceEvidence;
  owner: string;
  fence: number;
  startedAtEpochMs: number;
  deadlineEpochMs: number;
}

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_ROLLBACK_NEXT_FENCE");
}

function signedBody(
  evidence: ThirdSelectedLoadRollbackNextFenceEvidence,
  predecessor: Buffer,
  startedAtEpochMs: number,
  key: Buffer
) {
  const parent = verifyThirdSelectedLoadRollbackIntent(predecessor, key);
  const { observedJournalSha256, observedInventorySha256, previousOwner } =
    evidence;
  const { scope, owner, fence, expiresAtEpochMs } = previousOwner;
  const deadlineEpochMs = startedAtEpochMs + 180_000;
  if (
    typeof observedJournalSha256 !== "string" ||
    !digest.test(observedJournalSha256) ||
    typeof observedInventorySha256 !== "string" ||
    !digest.test(observedInventorySha256) ||
    scope !== parent.previousOwner.scope ||
    owner !== parent.owner ||
    fence !== parent.fence ||
    !Number.isSafeInteger(fence + 1) ||
    !Number.isSafeInteger(expiresAtEpochMs) ||
    (expiresAtEpochMs !== 0 &&
      (expiresAtEpochMs < parent.startedAtEpochMs ||
        expiresAtEpochMs > parent.deadlineEpochMs)) ||
    !Number.isSafeInteger(startedAtEpochMs) ||
    !Number.isSafeInteger(deadlineEpochMs) ||
    startedAtEpochMs < parent.deadlineEpochMs ||
    startedAtEpochMs <= expiresAtEpochMs
  )
    return invalid();

  const intent: ThirdSelectedLoadRollbackNextFence = {
    runId: parent.runId,
    rollbackSha256: sha256(predecessor),
    evidence: {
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

/** Sign one next fence from the exact acquired-only rollback state. */
export function signThirdSelectedLoadRollbackNextFence(
  evidence: ThirdSelectedLoadRollbackNextFenceEvidence,
  predecessor: Buffer,
  startedAtEpochMs: number,
  key: Buffer
) {
  const body = signedBody(evidence, predecessor, startedAtEpochMs, key);
  return encode(body, authenticate(body, key).toString("hex"));
}

export function verifyThirdSelectedLoadRollbackNextFence(
  bytes: Buffer,
  predecessor: Buffer,
  key: Buffer
) {
  try {
    if (
      !Buffer.isBuffer(bytes) ||
      !bytes.length ||
      bytes.length > maxThirdSelectedLoadRollbackNextFenceBytes
    )
      return invalid();
    const parsed = JSON.parse(bytes.toString("utf8")) as {
      signature?: unknown;
      intent?: ThirdSelectedLoadRollbackNextFence;
    };
    if (
      typeof parsed?.signature !== "string" ||
      !digest.test(parsed.signature) ||
      !parsed.intent
    )
      return invalid();
    const body = signedBody(
      parsed.intent.evidence,
      predecessor,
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

export function assertThirdSelectedLoadRollbackNextFenceCurrent(
  intent: ThirdSelectedLoadRollbackNextFence,
  evidence: ThirdSelectedLoadRollbackNextFenceEvidence,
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
