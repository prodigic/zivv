import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  rmdirSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
  recordOperatorFridayAcquisitionFailure,
  recordOperatorFridayMailboxAbsence,
} from "./friday-operator-stage-notices.js";
import {
  assertOperatorNotQuarantined,
  resolvePrivateCandidateDirectory,
} from "./private-artifacts.js";
import {
  loadRetainedSteveEmailSources,
  requireConfiguredSteveEmailLoadOperator,
  summarizeRetainedSteveEmailLoad,
} from "./steve-email-load.js";
import {
  consumeConfirmedFridayGmailFailure,
  pollFridayGmailInWindowsJob,
  verifyFridayGmailMissingScan,
} from "./steve-gmail-friday-supervised.js";
import { readSteveGmailHandoffStatus } from "./steve-gmail-handoff.js";
import { planFridayMailboxWake } from "./weekly.js";

const wakeInputLimit = 16 * 1024;

export interface FridayMailboxWakeDependencies {
  clock: () => number;
  poll: typeof pollFridayGmailInWindowsJob;
  load?: typeof loadRetainedSteveEmailSources;
}

function invalid(): never {
  throw Error("INVALID_FRIDAY_MAILBOX_WAKE_INPUT");
}

/** Read one bounded wake configuration from stable private local storage. */
export function readFridayWakeConfigFile(filePath: string): Buffer {
  let fd: number | undefined;
  let bytes: Buffer | undefined;
  let stable = false;
  try {
    if (!isAbsolute(filePath)) return invalid();
    const path = resolve(filePath);
    if (resolvePrivateCandidateDirectory(path) !== path) return invalid();
    const before = lstatSync(path, { bigint: true });
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.nlink !== 1n ||
      before.ino === 0n ||
      before.size < 1n ||
      before.size > BigInt(wakeInputLimit)
    )
      return invalid();
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const matches = (stat: typeof before) =>
      stat.isFile() &&
      stat.nlink === 1n &&
      stat.dev === before.dev &&
      stat.ino === before.ino &&
      stat.size === before.size &&
      stat.mtimeNs === before.mtimeNs &&
      stat.ctimeNs === before.ctimeNs;
    if (!matches(fstatSync(fd, { bigint: true }))) return invalid();
    bytes = Buffer.alloc(Number(before.size) + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (
      length !== Number(before.size) ||
      !matches(fstatSync(fd, { bigint: true })) ||
      !matches(lstatSync(path, { bigint: true })) ||
      resolvePrivateCandidateDirectory(path) !== path
    )
      return invalid();
    stable = true;
    return bytes.subarray(0, length);
  } catch {
    return invalid();
  } finally {
    if (!stable) bytes?.fill(0);
    if (fd !== undefined) closeSync(fd);
  }
}

/** Plan from the same configuration shape as an operational wake. */
export function planFridayMailboxWakeFromConfig(
  bytes: Buffer,
  nowEpochMs = Date.now()
) {
  return planFridayMailboxWake(nowEpochMs, readConfig(bytes).earlyScanDays);
}

function readMissingSourceNotice(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  const { outboxDirectory, maxEvidenceAgeMs } = value as Record<
    string,
    unknown
  >;
  if (
    Object.keys(value).length !== 2 ||
    typeof outboxDirectory !== "string" ||
    outboxDirectory.length > 4096 ||
    !isAbsolute(outboxDirectory) ||
    typeof maxEvidenceAgeMs !== "number" ||
    !Number.isSafeInteger(maxEvidenceAgeMs) ||
    maxEvidenceAgeMs < 0
  )
    return invalid();
  return { outboxDirectory, maxEvidenceAgeMs };
}

function readConfig(bytes: Buffer) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length === 0 ||
    bytes.length > wakeInputLimit
  )
    return invalid();
  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    );
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).length !==
        (Object.hasOwn(value, "missingSourceNotice") ? 5 : 4)
    )
      return invalid();
    const {
      credentialDirectory,
      operatorDirectory,
      expectedAccountId,
      earlyScanDays,
      missingSourceNotice,
    } = value as Record<string, unknown>;
    if (
      typeof credentialDirectory !== "string" ||
      credentialDirectory.length > 4096 ||
      !isAbsolute(credentialDirectory) ||
      typeof operatorDirectory !== "string" ||
      operatorDirectory.length > 4096 ||
      !isAbsolute(operatorDirectory) ||
      typeof expectedAccountId !== "string" ||
      expectedAccountId.length > 320 ||
      !/^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+$/u.test(expectedAccountId) ||
      typeof earlyScanDays !== "number" ||
      !Number.isInteger(earlyScanDays) ||
      earlyScanDays < 0 ||
      earlyScanDays > 4
    )
      return invalid();
    return {
      credentialDirectory,
      operatorDirectory,
      expectedAccountId,
      earlyScanDays,
      ...(missingSourceNotice === undefined
        ? {}
        : {
            missingSourceNotice: readMissingSourceNotice(missingSourceNotice),
          }),
    };
  } catch {
    return invalid();
  }
}

// A name on the canonical operator filesystem coordinates independent wakes.
function claimFridayMailboxWake(operatorDirectory: string): () => void {
  const path = join(operatorDirectory, "friday-mailbox-wake-active");
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw Error("FRIDAY_MAILBOX_WAKE_OCCUPIED");
    throw Error("FRIDAY_MAILBOX_WAKE_CLAIM_UNAVAILABLE");
  }

  try {
    const claimed = lstatSync(path, { bigint: true });
    if (
      !claimed.isDirectory() ||
      claimed.isSymbolicLink() ||
      claimed.ino === 0n
    )
      throw Error();
    return () => {
      try {
        const current = lstatSync(path, { bigint: true });
        if (
          !current.isDirectory() ||
          current.isSymbolicLink() ||
          current.dev !== claimed.dev ||
          current.ino !== claimed.ino
        )
          throw Error();
        rmdirSync(path);
      } catch {
        throw Error("FRIDAY_MAILBOX_WAKE_RELEASE_UNVERIFIED");
      }
    };
  } catch {
    throw Error("FRIDAY_MAILBOX_WAKE_CLAIM_UNAVAILABLE");
  }
}

/** One explicitly requested wake. The fixed worker handles provider access,
 * then the normal private loader stops at load. */
export async function runFridayMailboxWake(
  root: string,
  bytes: Buffer,
  workerBudgetMs: number,
  {
    clock,
    poll,
    load = loadRetainedSteveEmailSources,
  }: FridayMailboxWakeDependencies = {
    clock: Date.now,
    poll: pollFridayGmailInWindowsJob,
  }
) {
  if (
    !isAbsolute(root) ||
    !Number.isSafeInteger(workerBudgetMs) ||
    workerBudgetMs < 1 ||
    workerBudgetMs > 600000
  )
    return invalid();
  const config = readConfig(bytes);
  const wake = planFridayMailboxWake(clock(), config.earlyScanDays);
  const { editionId } = wake;
  if (wake.status === "not-open") return wake;
  const operatorDirectory = requireConfiguredSteveEmailLoadOperator(
    root,
    config.operatorDirectory
  );
  assertOperatorNotQuarantined(operatorDirectory);
  const releaseWake = claimFridayMailboxWake(operatorDirectory);
  assertOperatorNotQuarantined(operatorDirectory);
  const frame = Buffer.from(
    JSON.stringify({
      credentialDirectory: config.credentialDirectory,
      operatorDirectory,
      expectedAccountId: config.expectedAccountId,
      expectedEditionId: editionId,
      scanStartsAt: new Date(wake.scanStartsAtEpochMs).toISOString(),
    })
  );
  let report;
  try {
    report = await poll(frame, workerBudgetMs);
  } catch (error) {
    if (
      config.missingSourceNotice &&
      consumeConfirmedFridayGmailFailure(error, frame) &&
      error.editionId === editionId
    ) {
      try {
        recordOperatorFridayAcquisitionFailure(
          {
            operatorDirectory,
            outboxDirectory: config.missingSourceNotice.outboxDirectory,
          },
          editionId,
          error.message
        );
      } catch {
        throw Error("FRIDAY_GMAIL_FAILURE_NOTICE_UNVERIFIED");
      }
      releaseWake();
    }
    throw error;
  } finally {
    frame.fill(0);
  }
  const { status: mailboxStatus } = report;
  if (report.editionId !== editionId)
    throw Error("FRIDAY_GMAIL_WORKER_REPORT_UNVERIFIED");
  if (mailboxStatus === "not-open" || mailboxStatus === "closed-for-review") {
    releaseWake();
    return { ...wake, status: mailboxStatus };
  }
  if (mailboxStatus !== "captured" && mailboxStatus !== "missing")
    throw Error("FRIDAY_GMAIL_WORKER_REPORT_UNVERIFIED");
  const mailboxEvidence =
    mailboxStatus === "missing"
      ? verifyFridayGmailMissingScan(
          report.mailboxEvidence,
          {
            scanStartsAtEpochMs: wake.scanStartsAtEpochMs,
            reviewAtEpochMs: wake.newSourceReviewAtEpochMs,
          },
          clock()
        )
      : undefined;
  const loaded = await load({
    root,
    operatorDirectory,
    accountId: config.expectedAccountId,
    expectedEditionId: editionId,
  });
  if (loaded.editionId !== editionId)
    throw Error("FRIDAY_MAILBOX_WAKE_LOAD_UNVERIFIED");
  const retained = summarizeRetainedSteveEmailLoad(loaded);
  const missingSourceEvidence =
    mailboxEvidence &&
    retained.status === "no-retained-source" &&
    loaded.entries.length === 0 &&
    readSteveGmailHandoffStatus({
      operatorDirectory,
      expectedAccountId: config.expectedAccountId,
      expectedEditionId: editionId,
    }).batches.length === 0
      ? mailboxEvidence
      : undefined;
  const notice = config.missingSourceNotice;
  let noticeStatus:
    | ReturnType<typeof recordOperatorFridayMailboxAbsence>
    | "needs-attention"
    | undefined;
  if (notice) {
    noticeStatus = "no-missing-source-notice";
    if (missingSourceEvidence) {
      try {
        noticeStatus = recordOperatorFridayMailboxAbsence(
          { operatorDirectory, outboxDirectory: notice.outboxDirectory },
          {
            editionId,
            evidence: missingSourceEvidence,
            nowEpochMs: clock(),
            maxEvidenceAgeMs: notice.maxEvidenceAgeMs,
          }
        );
      } catch {
        noticeStatus = "needs-attention";
      }
    }
  }
  const result = {
    ...retained,
    mailboxStatus,
    ...(missingSourceEvidence
      ? { mailboxEvidence: missingSourceEvidence }
      : {}),
    ...(noticeStatus ? { noticeStatus } : {}),
  };
  releaseWake();
  return result;
}
