import {
  maxThirdSelectedLoadResumeIntentBytes,
  observeFixedSelectedLoadRetryTail,
  verifyThirdSelectedLoadRollbackIntent,
  type ThirdSelectedLoadRollbackIntent,
} from "./recovery-gmail-selected-load-third-resume-intent.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";

const filename = "rollback-intent.json";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_ROLLBACK_TAIL");
}

export function observeThirdSelectedLoadRollbackTail(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  bytes: Buffer,
  key: Buffer
) {
  const intent = verifyThirdSelectedLoadRollbackIntent(bytes, key);
  if (loadPath !== "recovery-gmail-load/" + intent.runId) return invalid();
  return {
    intent,
    ...observeFixedSelectedLoadRetryTail(
      root,
      loadPath + "/" + filename,
      entries,
      bytes,
      maxThirdSelectedLoadResumeIntentBytes
    ),
  };
}

export function readInstalledThirdSelectedLoadRollbackIntent(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  read: (path: string, limit: number) => Buffer,
  key: Buffer
) {
  const path = loadPath + "/" + filename;
  if (!entries.some((entry) => entry.path.startsWith(path))) return undefined;
  const bytes = read(path, maxThirdSelectedLoadResumeIntentBytes);
  const tail = observeThirdSelectedLoadRollbackTail(
    root,
    loadPath,
    entries,
    bytes,
    key
  );
  if (!tail.observed.target || tail.observed.candidate) return invalid();
  return { ...tail, bytes };
}

/** Refuse current ownership or a detached retry outside its signed interval. */
export function assertThirdSelectedLoadRollbackCurrent(
  intent: ThirdSelectedLoadRollbackIntent,
  nowEpochMs: number
): void {
  if (
    !Number.isSafeInteger(nowEpochMs) ||
    nowEpochMs <= intent.previousOwner.expiresAtEpochMs
  )
    throw Error("THIRD_SELECTED_LOAD_ROLLBACK_LEASE_NOT_EXPIRED");
  if (
    nowEpochMs < intent.startedAtEpochMs ||
    nowEpochMs >= intent.deadlineEpochMs
  )
    return invalid();
}
