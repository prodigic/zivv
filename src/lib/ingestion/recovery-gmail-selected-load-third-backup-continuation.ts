import { createHmac, timingSafeEqual } from "node:crypto";
import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import { canonicalJson } from "./sqlite-store.js";
import type { WeeklyRunLease } from "./weekly-run-journal.js";
import { maxThirdSelectedLoadBackupContinuationBytes } from "./recovery-gmail-selected-load-frame-limits.js";

export { maxThirdSelectedLoadBackupContinuationBytes } from "./recovery-gmail-selected-load-frame-limits.js";

const kind = "zivv-selected-third-load-backup-continuation";
const digest = /^[a-f0-9]{64}$/;

export interface ThirdSelectedLoadBackupContinuationEvidence {
  runId: string;
  gapSha256: string;
  resumeIntentSha256: string | null;
  successorSha256: string | null;
  observedJournalSha256: string;
  observedInventorySha256: string;
  backupState: "flushed" | "installed";
  stagedBackupPath: string | null;
  snapshotSha256: string;
  snapshotSize: number;
  previousOwner: WeeklyRunLease;
  priorDeadlineEpochMs: number;
}

export interface ThirdSelectedLoadBackupContinuation {
  evidence: ThirdSelectedLoadBackupContinuationEvidence;
  owner: string;
  fence: number;
  startedAtEpochMs: number;
  deadlineEpochMs: number;
}

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_BACKUP_CONTINUATION");
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && digest.test(value);
}

function bodyFor(
  evidence: ThirdSelectedLoadBackupContinuationEvidence,
  startedAtEpochMs: number
) {
  const {
    runId,
    gapSha256,
    resumeIntentSha256,
    successorSha256,
    observedJournalSha256,
    observedInventorySha256,
    backupState,
    stagedBackupPath,
    snapshotSha256,
    snapshotSize,
    priorDeadlineEpochMs,
  } = evidence;
  const { scope, owner, fence, expiresAtEpochMs } = evidence.previousOwner;
  const deadlineEpochMs = startedAtEpochMs + 180_000;
  if (
    ![
      runId,
      gapSha256,
      observedJournalSha256,
      observedInventorySha256,
      snapshotSha256,
    ].every(isDigest) ||
    (resumeIntentSha256 !== null && !isDigest(resumeIntentSha256)) ||
    (successorSha256 !== null &&
      (!isDigest(successorSha256) || resumeIntentSha256 === null)) ||
    (backupState !== "flushed" && backupState !== "installed") ||
    (backupState === "flushed"
      ? typeof stagedBackupPath !== "string" ||
        !stagedBackupPath.startsWith(selectedLoadBackupPath) ||
        !/^\.[1-9][0-9]*\.[a-f0-9]{16}\.tmp$/.test(
          stagedBackupPath.slice(selectedLoadBackupPath.length)
        )
      : stagedBackupPath !== null) ||
    !Number.isSafeInteger(snapshotSize) ||
    snapshotSize < 1 ||
    snapshotSize > 512 * 1024 * 1024 ||
    scope !== "prodigic/zivv/production" ||
    typeof owner !== "string" ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(owner) ||
    !Number.isSafeInteger(fence) ||
    fence < 1 ||
    !Number.isSafeInteger(fence + 1) ||
    !Number.isSafeInteger(priorDeadlineEpochMs) ||
    priorDeadlineEpochMs < 1 ||
    !Number.isSafeInteger(expiresAtEpochMs) ||
    expiresAtEpochMs < 0 ||
    expiresAtEpochMs > priorDeadlineEpochMs ||
    !Number.isSafeInteger(startedAtEpochMs) ||
    !Number.isSafeInteger(deadlineEpochMs) ||
    startedAtEpochMs < priorDeadlineEpochMs ||
    startedAtEpochMs <= expiresAtEpochMs
  )
    return invalid();

  const intent: ThirdSelectedLoadBackupContinuation = {
    evidence: {
      runId,
      gapSha256,
      resumeIntentSha256,
      successorSha256,
      observedJournalSha256,
      observedInventorySha256,
      backupState,
      stagedBackupPath,
      snapshotSha256,
      snapshotSize,
      previousOwner: { scope, owner, fence, expiresAtEpochMs },
      priorDeadlineEpochMs,
    },
    owner,
    fence: fence + 1,
    startedAtEpochMs,
    deadlineEpochMs,
  };
  return { kind, version: 1, intent };
}

function authenticate(body: ReturnType<typeof bodyFor>, key: Buffer) {
  if (!Buffer.isBuffer(key) || key.length !== 32) return invalid();
  return createHmac("sha256", key)
    .update(kind + "/v1\0")
    .update(canonicalJson(body))
    .digest();
}

function encode(body: ReturnType<typeof bodyFor>, signature: string) {
  return Buffer.from(canonicalJson({ ...body, signature }) + "\n");
}

/** Sign the next fence against the still-unsettled encrypted snapshot. */
export function signThirdSelectedLoadBackupContinuation(
  evidence: ThirdSelectedLoadBackupContinuationEvidence,
  startedAtEpochMs: number,
  key: Buffer
) {
  const body = bodyFor(evidence, startedAtEpochMs);
  return encode(body, authenticate(body, key).toString("hex"));
}

export function verifyThirdSelectedLoadBackupContinuation(
  bytes: Buffer,
  key: Buffer
) {
  try {
    if (
      !Buffer.isBuffer(bytes) ||
      !bytes.length ||
      bytes.length > maxThirdSelectedLoadBackupContinuationBytes
    )
      return invalid();
    const parsed = JSON.parse(bytes.toString("utf8")) as {
      signature?: unknown;
      intent?: ThirdSelectedLoadBackupContinuation;
    };
    const signature = parsed?.signature;
    const intent = parsed?.intent;
    if (!isDigest(signature) || !intent) return invalid();
    const body = bodyFor(intent.evidence, intent.startedAtEpochMs);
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

export function assertThirdSelectedLoadBackupContinuationCurrent(
  record: ThirdSelectedLoadBackupContinuation,
  evidence: ThirdSelectedLoadBackupContinuationEvidence,
  nowEpochMs: number
): void {
  if (
    !Number.isSafeInteger(nowEpochMs) ||
    nowEpochMs < record.startedAtEpochMs ||
    nowEpochMs >= record.deadlineEpochMs ||
    canonicalJson(record.evidence) !== canonicalJson(evidence)
  )
    return invalid();
}
