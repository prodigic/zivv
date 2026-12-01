import {
  maxThirdSelectedLoadRollbackNextFenceBytes,
  verifyThirdSelectedLoadRollbackNextFence,
} from "./recovery-gmail-selected-load-third-rollback-next-fence.js";
import { observeFixedSelectedLoadRetryTail } from "./recovery-gmail-selected-load-third-resume-intent.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";

const filename = "rollback-next-fence.json";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_ROLLBACK_NEXT_FENCE_TAIL");
}

export function observeThirdSelectedLoadRollbackNextFenceTail(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  bytes: Buffer,
  rollback: Buffer,
  key: Buffer
) {
  const record = verifyThirdSelectedLoadRollbackNextFence(bytes, rollback, key);
  if (loadPath !== "recovery-gmail-load/" + record.runId) return invalid();
  return {
    record,
    ...observeFixedSelectedLoadRetryTail(
      root,
      loadPath + "/" + filename,
      entries,
      bytes,
      maxThirdSelectedLoadRollbackNextFenceBytes
    ),
  };
}

export function readInstalledThirdSelectedLoadRollbackNextFence(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  read: (path: string, limit: number) => Buffer,
  rollback: Buffer | undefined,
  key: Buffer
) {
  const path = loadPath + "/" + filename;
  if (!entries.some((entry) => entry.path.startsWith(path))) return undefined;
  if (!rollback) return invalid();
  const bytes = read(path, maxThirdSelectedLoadRollbackNextFenceBytes);
  const tail = observeThirdSelectedLoadRollbackNextFenceTail(
    root,
    loadPath,
    entries,
    bytes,
    rollback,
    key
  );
  if (!tail.observed.target || tail.observed.candidate) return invalid();
  return { ...tail, bytes };
}
