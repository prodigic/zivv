import {
  maxThirdSelectedLoadCommittedRollbackContinuationBytes,
  verifyThirdSelectedLoadCommittedRollbackContinuation,
} from "./recovery-gmail-selected-load-third-committed-rollback-continuation.js";
import { observeFixedSelectedLoadRetryTail } from "./recovery-gmail-selected-load-third-resume-intent.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";

const filename = "committed-rollback-continuation.json";

function invalid(): never {
  throw Error(
    "INVALID_THIRD_SELECTED_LOAD_COMMITTED_ROLLBACK_CONTINUATION_TAIL"
  );
}

export function observeThirdSelectedLoadCommittedRollbackContinuationTail(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  bytes: Buffer,
  rollback: Buffer,
  nextFence: Buffer | undefined,
  key: Buffer
) {
  const record = verifyThirdSelectedLoadCommittedRollbackContinuation(
    bytes,
    rollback,
    nextFence,
    key
  );
  if (loadPath !== "recovery-gmail-load/" + record.runId) return invalid();
  return {
    record,
    ...observeFixedSelectedLoadRetryTail(
      root,
      loadPath + "/" + filename,
      entries,
      bytes,
      maxThirdSelectedLoadCommittedRollbackContinuationBytes
    ),
  };
}

export function readInstalledThirdSelectedLoadCommittedRollbackContinuation(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  read: (path: string, limit: number) => Buffer,
  rollback: Buffer | undefined,
  nextFence: Buffer | undefined,
  key: Buffer
) {
  const path = loadPath + "/" + filename;
  if (!entries.some((entry) => entry.path.startsWith(path))) return undefined;
  if (!rollback) return invalid();
  const bytes = read(
    path,
    maxThirdSelectedLoadCommittedRollbackContinuationBytes
  );
  const tail = observeThirdSelectedLoadCommittedRollbackContinuationTail(
    root,
    loadPath,
    entries,
    bytes,
    rollback,
    nextFence,
    key
  );
  if (!tail.observed.target || tail.observed.candidate) return invalid();
  return { ...tail, bytes };
}
