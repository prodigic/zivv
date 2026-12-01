import {
  maxThirdSelectedLoadBackupNextFenceBytes,
  verifyThirdSelectedLoadBackupNextFence,
} from "./recovery-gmail-selected-load-third-backup-next-fence.js";
import { observeFixedSelectedLoadRetryTail } from "./recovery-gmail-selected-load-third-resume-intent.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";

const filename = "backup-next-fence.json";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_BACKUP_NEXT_FENCE_TAIL");
}

/** Recognize only the exact signed successor and its fixed installer alias. */
export function observeThirdSelectedLoadBackupNextFenceTail(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  bytes: Buffer,
  continuation: Buffer,
  key: Buffer
) {
  const record = verifyThirdSelectedLoadBackupNextFence(
    bytes,
    continuation,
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
      maxThirdSelectedLoadBackupNextFenceBytes
    ),
  };
}

/** For completion, require the installed successor and an empty stage. */
export function readInstalledThirdSelectedLoadBackupNextFence(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  read: (path: string, limit: number) => Buffer,
  continuation: Buffer | undefined,
  key: Buffer
) {
  const path = loadPath + "/" + filename;
  if (!entries.some((entry) => entry.path.startsWith(path))) return undefined;
  if (!continuation) return invalid();
  const bytes = read(path, maxThirdSelectedLoadBackupNextFenceBytes);
  const tail = observeThirdSelectedLoadBackupNextFenceTail(
    root,
    loadPath,
    entries,
    bytes,
    continuation,
    key
  );
  if (!tail.observed.target || tail.observed.candidate) return invalid();
  return { ...tail, bytes };
}
