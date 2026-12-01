import { lstatSync, mkdirSync, rmdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { assertOperatorNotQuarantined } from "./private-artifacts.js";
import {
  loadRetainedSteveEmailSources,
  requireConfiguredSteveEmailLoadOperator,
  summarizeRetainedSteveEmailLoad,
} from "./steve-email-load.js";
import {
  pollFridayGmailInWindowsJob,
  verifyFridayGmailMissingScan,
} from "./steve-gmail-friday-supervised.js";
import { planFridayMailboxWake } from "./weekly.js";

export interface FridayMailboxWakeDependencies {
  clock: () => number;
  poll: typeof pollFridayGmailInWindowsJob;
  load?: typeof loadRetainedSteveEmailSources;
}

function invalid(): never {
  throw Error("INVALID_FRIDAY_MAILBOX_WAKE_INPUT");
}

function readConfig(bytes: Buffer) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > 16384)
    return invalid();
  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    );
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).length !== 4
    )
      return invalid();
    const {
      credentialDirectory,
      operatorDirectory,
      expectedAccountId,
      earlyScanDays,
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
  const result = {
    ...summarizeRetainedSteveEmailLoad(loaded),
    mailboxStatus,
    ...(mailboxEvidence ? { mailboxEvidence } : {}),
  };
  releaseWake();
  return result;
}
