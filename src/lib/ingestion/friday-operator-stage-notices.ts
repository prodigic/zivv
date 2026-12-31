import { closeSync, lstatSync, openSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createFridayGmailNoticeProvider } from "./friday-gmail-notice-provider.js";
import { dispatchFridayNotice } from "./friday-notice-dispatch.js";
import {
  planFridayMonitorNotice,
  type FridayMonitorEvaluation,
} from "./friday-monitor-evidence.js";
import { readVerifiedFridayWatchdogEvidence } from "./friday-independent-watchdog.js";
import {
  FridayNoticeOutbox,
  listUnresolvedFridayNotices,
} from "./friday-notice-outbox.js";
import { createFridayNoticeAccessTokenProvider } from "./gmail-oauth-refresh.js";
import { resolvePrivateCandidateDirectory } from "./private-artifacts.js";
import { projectLedgerLocation } from "./store-location.js";
import { fridayDeliveryTimes } from "./weekly.js";
import { readWeeklyJournalRecoverySnapshotReadOnly } from "./weekly-run-journal.js";
import { withWindowsFridayNoticeCredentials } from "./windows-gmail-credentials.js";

const outboxFilename = "friday-notices.sqlite";
const sidecars = ["-wal", "-shm", "-journal"];

function invalid(): never {
  throw Error("FRIDAY_OPERATOR_NOTICE_UNVERIFIED");
}

function privateDirectory(path: string): string {
  if (!isAbsolute(path)) return invalid();
  const directory = resolvePrivateCandidateDirectory(path);
  if (!lstatSync(directory).isDirectory()) return invalid();
  return directory;
}

function regularFile(path: string, optional = false) {
  const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!info && optional) return undefined;
  if (!info?.isFile() || info.isSymbolicLink() || info.nlink !== 1n)
    return invalid();
  return info;
}

function assertSafeSidecars(path: string): void {
  for (const suffix of sidecars) regularFile(path + suffix, true);
}

function openExistingOutbox(
  path: string,
  before: NonNullable<ReturnType<typeof regularFile>>
) {
  assertSafeSidecars(path);
  const database = new DatabaseSync(path);
  try {
    const current = regularFile(path);
    if (current?.dev !== before.dev || current.ino !== before.ino)
      return invalid();
    assertSafeSidecars(path);
    return { database, outbox: new FridayNoticeOutbox(database) };
  } catch (error) {
    database.close();
    throw error;
  }
}

function withExistingOutbox<Result>(
  path: string,
  before: NonNullable<ReturnType<typeof regularFile>>,
  operation: (outbox: FridayNoticeOutbox) => Result
): Result {
  const { database, outbox } = openExistingOutbox(path, before);
  try {
    return operation(outbox);
  } finally {
    database.close();
  }
}

/** Return a bounded operator error without disclosing credential or provider details. */
export function operatorFridayNoticeErrorCode(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  switch (code) {
    case "FRIDAY_NOTICE_PREPARATION_FAILED":
    case "FRIDAY_NOTICE_DELIVERY_UNKNOWN":
    case "FRIDAY_NOTICE_RECONCILIATION_UNAVAILABLE":
    case "FRIDAY_NOTICE_RECEIPT_UNVERIFIED":
      return code;
    default:
      return "FRIDAY_OPERATOR_NOTICE_UNVERIFIED";
  }
}

/** Initialize only the explicitly configured private outbox. */
export function initializeOperatorFridayNoticeOutbox(outboxDirectory: string) {
  try {
    const path = join(privateDirectory(outboxDirectory), outboxFilename);
    for (const suffix of sidecars) {
      if (lstatSync(path + suffix, { throwIfNoEntry: false })) return invalid();
    }
    closeSync(openSync(path, "wx", 0o600));
    const database = new DatabaseSync(path);
    try {
      FridayNoticeOutbox.initialize(database);
    } finally {
      database.close();
    }
    return { status: "outbox-initialized" as const };
  } catch {
    return invalid();
  }
}

/** Review one edition's unresolved notices without acquiring a delivery claim. */
export function listOperatorFridayNotices({
  outboxDirectory,
  editionId,
  afterKey,
}: {
  outboxDirectory: string;
  editionId: string;
  afterKey: string;
}) {
  try {
    const path = join(privateDirectory(outboxDirectory), outboxFilename);
    const before = regularFile(path)!;
    assertSafeSidecars(path);
    const database = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
    try {
      const current = regularFile(path);
      if (current?.dev !== before.dev || current.ino !== before.ino)
        return invalid();
      assertSafeSidecars(path);
      database.exec("PRAGMA trusted_schema=OFF");
      return listUnresolvedFridayNotices(database, editionId, afterKey);
    } finally {
      database.close();
    }
  } catch {
    return invalid();
  }
}

/** Read the configured shared journal and queue one current run observation. */
export function recordOperatorFridayRunAttention(
  input: {
    checkoutRoot: string;
    outboxDirectory: string;
    editionId: string;
    runId: string;
  },
  clock: () => number = Date.now
) {
  let journal: Buffer | undefined;
  try {
    const { checkoutRoot, outboxDirectory, editionId, runId } = input;
    if (!isAbsolute(checkoutRoot) || !/^[a-f0-9]{64}$/.test(runId))
      return invalid();
    fridayDeliveryTimes(editionId);
    const location = projectLedgerLocation(checkoutRoot);
    if (location.backend !== "sqlite") return invalid();
    const operator = privateDirectory(location.directory);
    const outboxRoot = privateDirectory(outboxDirectory);
    const fromOperator = relative(operator, outboxRoot);
    if (
      !fromOperator ||
      (fromOperator !== ".." &&
        !fromOperator.startsWith(".." + sep) &&
        !isAbsolute(fromOperator))
    )
      return invalid();
    const path = join(outboxRoot, outboxFilename);
    const before = regularFile(path)!;
    assertSafeSidecars(path);
    const observedAtEpochMs = clock();
    const snapshot = readWeeklyJournalRecoverySnapshotReadOnly(
      join(operator, "weekly-runs.sqlite")
    );
    journal = snapshot;
    return withExistingOutbox(path, before, (outbox) => {
      const recorded = outbox.recordRunAttention({
        journal: snapshot,
        editionId,
        runId,
        observedAtEpochMs,
        nowEpochMs: observedAtEpochMs,
        maxEvidenceAgeMs: 0,
      });
      if (!recorded) return { status: "no-stage-notice" as const, editionId };
      if (recorded.notice.kind !== "run-attention") return invalid();
      return {
        status:
          recorded.status === "pending" ? ("queued" as const) : recorded.status,
        editionId,
        stage: recorded.notice.stage,
        stageStatus: recorded.notice.stageStatus,
      };
    });
  } catch {
    return invalid();
  } finally {
    journal?.fill(0);
  }
}

/** Verify and queue an exact independent observation without opening the run journal. */
export function recordOperatorFridayWatchdog(
  input: Omit<
    Parameters<typeof readVerifiedFridayWatchdogEvidence>[0],
    "nowEpochMs"
  > & {
    outboxDirectory: string;
  },
  clock: () => number = Date.now
) {
  try {
    const { outboxDirectory, ...observation } = input;
    const { editionId } = observation;
    fridayDeliveryTimes(editionId);
    const verified = readVerifiedFridayWatchdogEvidence({
      ...observation,
      nowEpochMs: clock(),
    });
    const path = join(privateDirectory(outboxDirectory), outboxFilename);
    return withExistingOutbox(path, regularFile(path)!, (outbox) => {
      const recorded = outbox.record(verified);
      if (!recorded)
        return { status: "no-watchdog-notice" as const, editionId };
      if (recorded.notice.kind !== "missed-start") return invalid();
      return {
        status:
          recorded.status === "pending" ? ("queued" as const) : recorded.status,
        editionId,
      };
    });
  } catch {
    return invalid();
  }
}

function directoryContains(parent: string, child: string): boolean {
  const difference = relative(parent, child);
  return (
    difference !== ".." &&
    !difference.startsWith(".." + sep) &&
    !isAbsolute(difference)
  );
}

/** Queue only a supervised failure; readback must succeed before ownership release. */
export function recordOperatorFridayAcquisitionFailure(
  directories: { outboxDirectory: string; operatorDirectory: string },
  editionId: string,
  reasonCode: string
) {
  const operator = privateDirectory(directories.operatorDirectory);
  const outboxRoot = privateDirectory(directories.outboxDirectory);
  if (
    directoryContains(operator, outboxRoot) ||
    directoryContains(outboxRoot, operator)
  )
    return invalid();
  const path = join(outboxRoot, outboxFilename);
  return withExistingOutbox(path, regularFile(path)!, (outbox) => {
    const recorded = outbox.recordAcquisitionAttention(editionId, reasonCode);
    const readback = outbox.inspect(recorded.notice.key);
    if (!readback || JSON.stringify(readback) !== JSON.stringify(recorded))
      return invalid();
    return recorded.status;
  });
}

/** Queue fresh absence from the trusted supervised mailbox wake. */
export function recordOperatorFridayMailboxAbsence(
  directories: { outboxDirectory: string; operatorDirectory: string },
  evaluation: FridayMonitorEvaluation
) {
  try {
    const planned = planFridayMonitorNotice(evaluation);
    if (!planned) return "no-missing-source-notice" as const;
    if (planned.kind !== "missing-source") return invalid();
    const operator = privateDirectory(directories.operatorDirectory);
    const outboxRoot = privateDirectory(directories.outboxDirectory);
    if (
      directoryContains(operator, outboxRoot) ||
      directoryContains(outboxRoot, operator)
    )
      return invalid();
    const path = join(outboxRoot, outboxFilename);
    return withExistingOutbox(path, regularFile(path)!, (outbox) => {
      const recorded = outbox.record(evaluation);
      if (recorded?.notice.key !== planned.key) return invalid();
      return recorded.status === "pending"
        ? ("queued" as const)
        : recorded.status;
    });
  } catch {
    return invalid();
  }
}

/** Deliver or reconcile one explicitly selected private outbox notice. */
export async function dispatchOperatorFridayNoticeWithWindowsCredentials(
  input: {
    outboxDirectory: string;
    credentialDirectory: string;
    noticeKey: string;
    expectedAccountId: string;
    recipient: string;
  },
  fetcher: typeof fetch = fetch
) {
  try {
    const outboxDirectory = privateDirectory(input.outboxDirectory);
    const credentialDirectory = privateDirectory(input.credentialDirectory);
    if (
      directoryContains(outboxDirectory, credentialDirectory) ||
      directoryContains(credentialDirectory, outboxDirectory)
    )
      return invalid();
    const path = join(outboxDirectory, outboxFilename);
    const { database, outbox } = openExistingOutbox(path, regularFile(path)!);
    try {
      const provider = createFridayGmailNoticeProvider({
        expectedAccountId: input.expectedAccountId,
        recipient: input.recipient,
        fetcher,
        getAccessToken: () =>
          withWindowsFridayNoticeCredentials(
            credentialDirectory,
            (credentials) =>
              createFridayNoticeAccessTokenProvider({
                ...credentials,
                fetcher,
              })()
          ),
      });
      const record = await dispatchFridayNotice(
        outbox,
        input.noticeKey,
        provider
      );
      if (!record) return { status: "no-notice" as const };
      return {
        status: record.status,
        editionId: record.notice.editionId,
        kind: record.notice.kind,
      };
    } finally {
      database.close();
    }
  } catch (error) {
    throw Error(operatorFridayNoticeErrorCode(error));
  }
}
