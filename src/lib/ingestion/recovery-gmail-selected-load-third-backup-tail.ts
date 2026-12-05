import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import {
  maxThirdSelectedLoadBackupContinuationBytes,
  verifyThirdSelectedLoadBackupContinuation,
  type ThirdSelectedLoadBackupContinuationEvidence,
} from "./recovery-gmail-selected-load-third-backup-continuation.js";
import { observeFixedSelectedLoadRetryTail } from "./recovery-gmail-selected-load-third-resume-intent.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_BACKUP_CONTINUATION_TAIL");
}

/** Observe only the installed copy or staged copy of the exact signed record. */
export function observeThirdSelectedLoadBackupContinuationTail(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  bytes: Buffer,
  key: Buffer
) {
  const record = verifyThirdSelectedLoadBackupContinuation(bytes, key);
  if (loadPath !== "recovery-gmail-load/" + record.evidence.runId)
    return invalid();
  const path = loadPath + "/backup-continuation.json";
  return {
    record,
    ...observeFixedSelectedLoadRetryTail(
      root,
      path,
      entries,
      bytes,
      maxThirdSelectedLoadBackupContinuationBytes
    ),
  };
}

/** Verify the installed signed record used by the released completion. */
export function readInstalledThirdSelectedLoadBackupContinuation(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  read: (path: string, limit: number) => Buffer,
  key: Buffer
) {
  const path = loadPath + "/backup-continuation.json";
  if (!entries.some((entry) => entry.path.startsWith(path))) return undefined;
  const bytes = read(path, maxThirdSelectedLoadBackupContinuationBytes);
  const tail = observeThirdSelectedLoadBackupContinuationTail(
    root,
    loadPath,
    entries,
    bytes,
    key
  );
  if (!tail.observed.target || tail.observed.candidate) return invalid();
  return { ...tail, bytes };
}

/** Reconstruct only the two inventory entries changed by the pinned rename.
 * The caller must separately prove that the signed record was installed first. */
export function rewindThirdSelectedLoadBackupAdoption(
  entries: readonly RecoveryRuntimeEntry[],
  inheritedBackup: Extract<RecoveryRuntimeEntry, { kind: "file" }>,
  evidence: ThirdSelectedLoadBackupContinuationEvidence
): RecoveryRuntimeEntry[] {
  const { backupState, stagedBackupPath, snapshotSha256, snapshotSize } =
    evidence;
  const targets = entries.filter(({ path }) => path === selectedLoadBackupPath);
  const installed = targets[0];
  if (
    backupState !== "flushed" ||
    !stagedBackupPath ||
    !stagedBackupPath.startsWith(selectedLoadBackupPath + ".") ||
    inheritedBackup.path !== selectedLoadBackupPath ||
    targets.length !== 1 ||
    installed?.kind !== "file" ||
    installed.sha256 !== snapshotSha256 ||
    installed.size !== snapshotSize ||
    entries.some(({ path }) => path.startsWith(selectedLoadBackupPath + "."))
  )
    return invalid();

  const restored: RecoveryRuntimeEntry[] = [
    ...entries.map((entry) =>
      entry.path === selectedLoadBackupPath ? inheritedBackup : entry
    ),
    {
      path: stagedBackupPath,
      kind: "file" as const,
      size: snapshotSize,
      sha256: snapshotSha256,
    },
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (sha256(canonicalJson(restored)) !== evidence.observedInventorySha256)
    return invalid();
  return restored;
}
