import { createHmac, timingSafeEqual } from "node:crypto";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import type { WeeklyRunLease } from "./weekly-run-journal.js";

const kind = "zivv-selected-third-load-resume-intent";
const domain = kind + "/v1\0";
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
export const maxThirdSelectedLoadResumeIntentBytes = 8192;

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

function authenticate(body: unknown, key: Buffer) {
  if (!Buffer.isBuffer(key) || key.length !== 32) return invalid();
  return createHmac("sha256", key)
    .update(domain)
    .update(canonicalJson(body))
    .digest();
}

function validate(
  value: unknown
): asserts value is ThirdSelectedLoadResumeIntent {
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
  const intent = raw as unknown as ThirdSelectedLoadResumeIntent;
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
    intent.generation !== 4 ||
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

export function signThirdSelectedLoadResumeIntent(
  gap: ThirdSelectedLoadResumeGap,
  startedAtEpochMs: number,
  key: Buffer
) {
  const intent = {
    ...gap,
    owner: gap.previousOwner.owner,
    fence: gap.previousOwner.fence + 1,
    startedAtEpochMs,
    deadlineEpochMs: startedAtEpochMs + 180_000,
  };
  validate(intent);
  const body = { kind, version: 1, intent };
  return Buffer.from(
    canonicalJson({
      ...body,
      signature: authenticate(body, key).toString("hex"),
    }) + "\n"
  );
}

export function verifyThirdSelectedLoadResumeIntent(
  bytes: Buffer,
  key: Buffer
) {
  try {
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
      body.kind !== kind ||
      body.version !== 1 ||
      typeof signature !== "string" ||
      !digest.test(signature) ||
      !bytes.equals(
        Buffer.from(canonicalJson({ ...body, signature }) + "\n")
      ) ||
      !timingSafeEqual(Buffer.from(signature, "hex"), authenticate(body, key))
    )
      return invalid();
    validate(body.intent);
    return body.intent;
  } catch {
    return invalid();
  }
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
