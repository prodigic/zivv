import { createHmac, timingSafeEqual } from "node:crypto";
import { maxThirdSelectedLoadBackupNextFenceBytes } from "./recovery-gmail-selected-load-frame-limits.js";
import { verifyThirdSelectedLoadBackupContinuation } from "./recovery-gmail-selected-load-third-backup-continuation.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import type { WeeklyRunLease } from "./weekly-run-journal.js";

const kind = "zivv-third-selected-load-backup-next-fence";
const digest = /^[a-f0-9]{64}$/;
export { maxThirdSelectedLoadBackupNextFenceBytes } from "./recovery-gmail-selected-load-frame-limits.js";

export interface ThirdSelectedLoadBackupNextFenceEvidence {
  observedJournalSha256: string;
  observedInventorySha256: string;
  previousOwner: WeeklyRunLease;
}

export interface ThirdSelectedLoadBackupNextFence {
  runId: string;
  continuationSha256: string;
  evidence: ThirdSelectedLoadBackupNextFenceEvidence;
  owner: string;
  fence: number;
  startedAtEpochMs: number;
  deadlineEpochMs: number;
}

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_BACKUP_NEXT_FENCE");
}

function signedBody(
  evidence: ThirdSelectedLoadBackupNextFenceEvidence,
  predecessor: Buffer,
  startedAtEpochMs: number,
  key: Buffer
) {
  const parent = verifyThirdSelectedLoadBackupContinuation(predecessor, key);
  const { observedJournalSha256, observedInventorySha256, previousOwner } =
    evidence;
  const { scope, owner, fence, expiresAtEpochMs } = previousOwner;
  const deadlineEpochMs = startedAtEpochMs + 180_000;
  if (
    typeof observedJournalSha256 !== "string" ||
    !digest.test(observedJournalSha256) ||
    typeof observedInventorySha256 !== "string" ||
    !digest.test(observedInventorySha256) ||
    scope !== parent.evidence.previousOwner.scope ||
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

  const intent: ThirdSelectedLoadBackupNextFence = {
    runId: parent.evidence.runId,
    continuationSha256: sha256(predecessor),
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

/** Sign one next fence from the exact acquired-only continuation state. */
export function signThirdSelectedLoadBackupNextFence(
  evidence: ThirdSelectedLoadBackupNextFenceEvidence,
  predecessor: Buffer,
  startedAtEpochMs: number,
  key: Buffer
) {
  const body = signedBody(evidence, predecessor, startedAtEpochMs, key);
  return encode(body, authenticate(body, key).toString("hex"));
}

export function verifyThirdSelectedLoadBackupNextFence(
  bytes: Buffer,
  predecessor: Buffer,
  key: Buffer
) {
  try {
    if (
      !Buffer.isBuffer(bytes) ||
      !bytes.length ||
      bytes.length > maxThirdSelectedLoadBackupNextFenceBytes
    )
      return invalid();
    const parsed = JSON.parse(bytes.toString("utf8")) as {
      signature?: unknown;
      intent?: ThirdSelectedLoadBackupNextFence;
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

export function assertThirdSelectedLoadBackupNextFenceCurrent(
  intent: ThirdSelectedLoadBackupNextFence,
  evidence: ThirdSelectedLoadBackupNextFenceEvidence,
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
