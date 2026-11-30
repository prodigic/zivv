import { observeFixedSelectedLoadRetryTail } from "./recovery-gmail-selected-load-third-resume-intent.js";
import {
  maxThirdSelectedLoadRetrySuccessorBytes,
  verifyThirdSelectedLoadRetrySuccessor,
} from "./recovery-gmail-selected-load-third-retry-successor.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";

const filename = "resume-successor-00001.json";
function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_RETRY_SUCCESSOR");
}

function successorPath(loadPath: string, entries: RecoveryRuntimeEntry[]) {
  const prefix = loadPath + "/resume-successor-";
  const path = loadPath + "/" + filename;
  const related = entries.filter((entry) => entry.path.startsWith(prefix));
  if (related.some((entry) => !entry.path.startsWith(path))) return invalid();
  return { path, stage: path + "-stage", related };
}

/** Observe without adopting the exact signed successor permitted for this run. */
export function observeThirdSelectedLoadRetrySuccessorTail(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  retryIntent: Buffer,
  bytes: Buffer,
  key: Buffer
) {
  const successor = verifyThirdSelectedLoadRetrySuccessor(
    bytes,
    retryIntent,
    key
  );
  if (loadPath !== "recovery-gmail-load/" + successor.runId) return invalid();
  const { path } = successorPath(loadPath, entries);
  return observeFixedSelectedLoadRetryTail(
    root,
    path,
    entries,
    bytes,
    maxThirdSelectedLoadRetrySuccessorBytes
  );
}

/** Completion describes only a canonical successor with an empty stage. */
export function readInstalledThirdSelectedLoadRetrySuccessor(
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  read: (path: string, limit: number) => Buffer,
  retryIntent: Buffer | undefined,
  key: Buffer
) {
  const { path, stage, related } = successorPath(loadPath, entries);
  if (!related.length) return undefined;
  if (
    !retryIntent ||
    related.length !== 2 ||
    !related.some((entry) => entry.path === path && entry.kind === "file") ||
    !related.some((entry) => entry.path === stage && entry.kind === "directory")
  )
    return invalid();
  const bytes = read(path, maxThirdSelectedLoadRetrySuccessorBytes);
  const intent = verifyThirdSelectedLoadRetrySuccessor(bytes, retryIntent, key);
  if (loadPath !== "recovery-gmail-load/" + intent.runId) return invalid();
  return { path, stage, bytes, intent };
}
