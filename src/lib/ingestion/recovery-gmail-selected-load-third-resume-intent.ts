import { createHmac, timingSafeEqual } from "node:crypto";
import { basename, join } from "node:path";
import { inspectRecoveryInstalledFile } from "./encrypted-backup.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import type { WeeklyRunLease } from "./weekly-run-journal.js";
import { maxThirdSelectedLoadResumeIntentBytes } from "./recovery-gmail-selected-load-frame-limits.js";

export { maxThirdSelectedLoadResumeIntentBytes } from "./recovery-gmail-selected-load-frame-limits.js";

const kind = "zivv-selected-third-load-resume-intent";
const rollbackKind = "zivv-selected-third-load-rollback-intent";
const digests = [
  "runId",
  "admissionSha256",
  "executionBaselineSha256",
  "completedPrefixSha256",
  "journalSha256",
  "inventorySha256",
  "ledgerRevision",
  "backupSha256",
  "reportSha256",
] as const;
const digest = /^[a-f0-9]{64}$/;
const filename = "resume-intent.json";

export interface ThirdSelectedLoadResumeGap extends Record<
  (typeof digests)[number],
  string
> {
  generation: 4;
  backupSize: number;
  previousOwner: WeeklyRunLease;
}

export interface ThirdSelectedLoadResumeIntent extends ThirdSelectedLoadResumeGap {
  owner: string;
  fence: number;
  startedAtEpochMs: number;
  deadlineEpochMs: number;
}

export interface ThirdSelectedLoadRollbackGap extends Omit<
  ThirdSelectedLoadResumeGap,
  "generation"
> {
  generation: 3;
}
export interface ThirdSelectedLoadRollbackIntent extends ThirdSelectedLoadRollbackGap {
  owner: string;
  fence: number;
  startedAtEpochMs: number;
  deadlineEpochMs: number;
}
function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_RESUME_INTENT");
}

function exactObject(value: unknown, fields: readonly string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    canonicalJson(Object.keys(value).sort()) !==
      canonicalJson([...fields].sort())
  )
    return invalid();
  return value as Record<string, unknown>;
}

function authenticate(body: unknown, key: Buffer, recordKind: string) {
  if (!Buffer.isBuffer(key) || key.length !== 32) return invalid();
  return createHmac("sha256", key)
    .update(recordKind + "/v1\0")
    .update(canonicalJson(body))
    .digest();
}

type ThirdSelectedLoadIntent =
  | ThirdSelectedLoadResumeIntent
  | ThirdSelectedLoadRollbackIntent;

function validate<Generation extends 3 | 4>(
  value: unknown,
  generation: Generation
): asserts value is Extract<
  ThirdSelectedLoadIntent,
  { generation: Generation }
> {
  const raw = exactObject(value, [
    ...digests,
    "generation",
    "backupSize",
    "previousOwner",
    "owner",
    "fence",
    "startedAtEpochMs",
    "deadlineEpochMs",
  ]);
  for (const name of digests) {
    const field = raw[name];
    if (typeof field !== "string" || !digest.test(field)) return invalid();
  }
  const intent = raw as unknown as ThirdSelectedLoadIntent;
  exactObject(intent.previousOwner, [
    "scope",
    "owner",
    "fence",
    "expiresAtEpochMs",
  ]);
  const previous = intent.previousOwner;
  const hash = sha256("selected-load/" + intent.admissionSha256);
  const owner = [
    hash.slice(0, 8),
    hash.slice(8, 12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join("-");
  if (
    intent.generation !== generation ||
    !Number.isSafeInteger(intent.backupSize) ||
    intent.backupSize < 1 ||
    intent.backupSize > 512 * 1024 * 1024 ||
    previous.scope !== "prodigic/zivv/production" ||
    previous.owner !== owner ||
    intent.owner !== owner ||
    !Number.isSafeInteger(previous.fence) ||
    previous.fence < 1 ||
    !Number.isSafeInteger(intent.fence) ||
    intent.fence !== previous.fence + 1 ||
    !Number.isSafeInteger(previous.expiresAtEpochMs) ||
    previous.expiresAtEpochMs <= 0 ||
    !Number.isSafeInteger(intent.startedAtEpochMs) ||
    intent.startedAtEpochMs <= previous.expiresAtEpochMs ||
    !Number.isSafeInteger(intent.deadlineEpochMs) ||
    intent.deadlineEpochMs !== intent.startedAtEpochMs + 180_000
  )
    return invalid();
}

function signIntent(
  gap: ThirdSelectedLoadResumeGap | ThirdSelectedLoadRollbackGap,
  startedAtEpochMs: number,
  key: Buffer,
  recordKind: string,
  generation: 3 | 4
) {
  const intent = {
    ...gap,
    owner: gap.previousOwner.owner,
    fence: gap.previousOwner.fence + 1,
    startedAtEpochMs,
    deadlineEpochMs: startedAtEpochMs + 180_000,
  };
  validate(intent, generation);
  const body = { kind: recordKind, version: 1, intent };
  return Buffer.from(
    canonicalJson({
      ...body,
      signature: authenticate(body, key, recordKind).toString("hex"),
    }) + "\n"
  );
}

function verifyIntent<Generation extends 3 | 4>(
  bytes: Buffer,
  key: Buffer,
  recordKind: string,
  generation: Generation
) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length > maxThirdSelectedLoadResumeIntentBytes
  )
    return invalid();
  const { signature, ...body } = exactObject(
    JSON.parse(bytes.toString("utf8")),
    ["kind", "version", "intent", "signature"]
  );
  if (
    body.kind !== recordKind ||
    body.version !== 1 ||
    typeof signature !== "string" ||
    !digest.test(signature) ||
    !bytes.equals(Buffer.from(canonicalJson({ ...body, signature }) + "\n")) ||
    !timingSafeEqual(
      Buffer.from(signature, "hex"),
      authenticate(body, key, recordKind)
    )
  )
    return invalid();
  validate(body.intent, generation);
  return body.intent;
}

export function signThirdSelectedLoadResumeIntent(
  gap: ThirdSelectedLoadResumeGap,
  startedAtEpochMs: number,
  key: Buffer
) {
  return signIntent(gap, startedAtEpochMs, key, kind, 4);
}

export function verifyThirdSelectedLoadResumeIntent(
  bytes: Buffer,
  key: Buffer
) {
  try {
    return verifyIntent(bytes, key, kind, 4);
  } catch {
    return invalid();
  }
}

/** Sign a generation-three rollback gap under a distinct domain. */
export function signThirdSelectedLoadRollbackIntent(
  gap: ThirdSelectedLoadRollbackGap,
  startedAtEpochMs: number,
  key: Buffer
) {
  try {
    return signIntent(gap, startedAtEpochMs, key, rollbackKind, 3);
  } catch {
    throw Error("INVALID_THIRD_SELECTED_LOAD_ROLLBACK_INTENT");
  }
}

export function verifyThirdSelectedLoadRollbackIntent(
  bytes: Buffer,
  key: Buffer
) {
  try {
    return verifyIntent(bytes, key, rollbackKind, 3);
  } catch {
    throw Error("INVALID_THIRD_SELECTED_LOAD_ROLLBACK_INTENT");
  }
}

export function thirdSelectedLoadRollbackGap(
  intent: ThirdSelectedLoadRollbackIntent
): ThirdSelectedLoadRollbackGap {
  const {
    owner: _owner,
    fence: _fence,
    startedAtEpochMs: _started,
    deadlineEpochMs: _deadline,
    ...gap
  } = intent;
  return gap;
}
/** Match only the exact signed intent and its fixed stage to the pre-fence inventory. */
export function observeThirdSelectedLoadResumeIntentTail(
  root: string,
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  supplied: Buffer,
  key: Buffer
) {
  const intent = verifyThirdSelectedLoadResumeIntent(supplied, key);
  if (loadPath !== "recovery-gmail-load/" + intent.runId) return invalid();
  return observeFixedSelectedLoadRetryTail(
    root,
    loadPath + "/" + filename,
    entries,
    supplied,
    maxThirdSelectedLoadResumeIntentBytes
  );
}

/** Check one caller-authenticated fixed target and its complete staging namespace. */
export function observeFixedSelectedLoadRetryTail(
  root: string,
  path: string,
  entries: RecoveryRuntimeEntry[],
  supplied: Buffer,
  limit: number
) {
  const stage = path + "-stage";
  const observed = inspectRecoveryInstalledFile(
    join(root, path),
    join(root, stage),
    limit
  );
  const { target, candidate } = observed;
  if (
    (target && !target.bytes.equals(supplied)) ||
    (candidate && !candidate.bytes.equals(supplied)) ||
    (target && candidate && (target.nlink !== 2 || candidate.nlink !== 2))
  )
    return invalid();

  const related = entries.filter((entry) => entry.path.startsWith(path));
  const expected = new Map<string, RecoveryRuntimeEntry>();
  if (related.some((entry) => entry.path === stage))
    expected.set(stage, { path: stage, kind: "directory" });
  if ((target || candidate) && !expected.has(stage)) return invalid();
  const sha = sha256(supplied);
  for (const member of [
    [target, path],
    [candidate, candidate ? stage + "/" + basename(candidate.path) : stage],
  ] as const) {
    const [file, relativePath] = member;
    if (file)
      expected.set(relativePath, {
        path: relativePath,
        kind: "file",
        size: supplied.length,
        sha256: sha,
      });
  }
  const remaining = new Set(expected.keys());
  for (const entry of related)
    if (
      !remaining.delete(entry.path) ||
      canonicalJson(expected.get(entry.path)) !== canonicalJson(entry)
    )
      return invalid();
  if (remaining.size) return invalid();
  return { path, stage, observed, paths: new Set(expected.keys()) };
}

/** Verify the installed intent and its empty stage before accepting resumed evidence. */
export function readInstalledThirdSelectedLoadResumeIntent(
  loadPath: string,
  entries: RecoveryRuntimeEntry[],
  read: (path: string, limit: number) => Buffer,
  key: Buffer
) {
  const path = loadPath + "/" + filename;
  const stage = path + "-stage";
  const related = entries.filter((entry) => entry.path.startsWith(path));
  if (!related.length) return undefined;
  if (
    related.length !== 2 ||
    !related.some((entry) => entry.path === path && entry.kind === "file") ||
    !related.some((entry) => entry.path === stage && entry.kind === "directory")
  )
    return invalid();
  const bytes = read(path, maxThirdSelectedLoadResumeIntentBytes);
  return {
    path,
    stage,
    bytes,
    intent: verifyThirdSelectedLoadResumeIntent(bytes, key),
  };
}

export function thirdSelectedLoadResumeGap(
  intent: ThirdSelectedLoadResumeIntent
): ThirdSelectedLoadResumeGap {
  const {
    owner: _owner,
    fence: _fence,
    startedAtEpochMs: _started,
    deadlineEpochMs: _deadline,
    ...gap
  } = intent;
  return gap;
}
