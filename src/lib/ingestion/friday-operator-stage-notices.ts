import { closeSync, lstatSync, openSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { FridayNoticeOutbox } from "./friday-notice-outbox.js";
import { resolvePrivateCandidateDirectory } from "./private-artifacts.js";
import { projectLedgerLocation } from "./store-location.js";
import { fridayDeliveryTimes } from "./weekly.js";
import { readWeeklyJournalRecoverySnapshotReadOnly } from "./weekly-run-journal.js";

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
    journal = readWeeklyJournalRecoverySnapshotReadOnly(
      join(operator, "weekly-runs.sqlite")
    );
    const database = new DatabaseSync(path);
    try {
      const current = regularFile(path);
      if (current?.dev !== before.dev || current.ino !== before.ino)
        return invalid();
      assertSafeSidecars(path);
      const outbox = new FridayNoticeOutbox(database);
      const recorded = outbox.recordRunAttention({
        journal,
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
    } finally {
      database.close();
    }
  } catch {
    return invalid();
  } finally {
    journal?.fill(0);
  }
}
