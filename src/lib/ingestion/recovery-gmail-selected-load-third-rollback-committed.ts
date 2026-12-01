import { lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { decryptLedgerSnapshot } from "./encrypted-backup.js";
import { reconstructSelectedLoadAcquiredIntentJournal } from "./recovery-gmail-selected-acquired-intent-journal.js";
import { proveSelectedLoadRunDelta } from "./recovery-gmail-selected-journal-delta.js";
import { observeSelectedLoadLease } from "./recovery-gmail-selected-lease-observation.js";
import { assertSelectedGmailLoadCatalog } from "./recovery-gmail-selected-load-effects.js";
import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import { nextSelectedLoadGapInventory } from "./recovery-gmail-selected-load-next-gap.js";
import { readSelectedLoadEntry } from "./recovery-gmail-selected-load-physical-reader.js";
import type { RecoveryGmailThirdSelectedLoadFrameInput } from "./recovery-gmail-selected-load-third-framing.js";
import { observeThirdSelectedLoadCommittedRollbackContinuationTail } from "./recovery-gmail-selected-load-third-committed-rollback-continuation-tail.js";
import { assertThirdSelectedLoadCommittedRollbackContinuationCurrent } from "./recovery-gmail-selected-load-third-committed-rollback-continuation.js";
import { thirdSelectedLoadRollbackGap } from "./recovery-gmail-selected-load-third-resume-intent.js";
import { readInstalledThirdSelectedLoadRollbackNextFence } from "./recovery-gmail-selected-load-third-rollback-next-fence-tail.js";
import { readInstalledThirdSelectedLoadRollbackIntent } from "./recovery-gmail-selected-load-third-rollback-tail.js";
import { readThirdSelectedLoadPlanFromHistory } from "./recovery-gmail-selected-load-third-start.js";
import { maxThirdSelectedLoadBaselineBytes } from "./recovery-gmail-selected-load-third-start-framing.js";
import {
  openPreparedRuntimeForAdmission,
  type RecoveryRuntimeEntry,
} from "./recovery-runtime.js";
import {
  canonicalJson,
  ledgerDigest,
  readCanonicalSqliteLedgerReadOnly,
} from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import {
  readWeeklyJournalRecoverySnapshotReadOnly,
  validateWeeklyJournalRecoverySnapshot,
} from "./weekly-run-journal.js";
import { parseWeeklyRunState } from "./weekly-run-state.js";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_COMMITTED_ROLLBACK");
}

function sqliteIdentity(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1)
    return invalid();
  return { dev: stat.dev, ino: stat.ino };
}

function tailEntries(tail: {
  path: string;
  stage: string;
  bytes: Buffer;
}): RecoveryRuntimeEntry[] {
  return [
    {
      path: tail.path,
      kind: "file",
      size: tail.bytes.length,
      sha256: sha256(tail.bytes),
    },
    { path: tail.stage, kind: "directory" },
  ];
}

function sorted(entries: RecoveryRuntimeEntry[]) {
  return entries.sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  );
}

/** Verify a committed rollback before any backup refresh or load artifact. */
export function readThirdSelectedLoadCommittedRollbackEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  expectedRollback: Buffer,
  expectedNextFence?: Buffer,
  expectedContinuation?: Buffer
) {
  try {
    const { baseline, effective } = readThirdSelectedLoadPlanFromHistory(
      input,
      executionBaseline
    );
    const {
      recoveryKey: key,
      selector: _selector,
      ...host
    } = input.family.prior;
    const { plan, proof, raw } = effective;
    const opened = openPreparedRuntimeForAdmission({
      ...host,
      recoveryKey: key,
    });
    if (opened.receiptSha256 !== baseline.preparedReceiptSha256)
      return invalid();
    const root = resolve(host.destination);
    const entries = opened.inventoryGmailSelectedLoadExecution();
    const byPath = new Map(entries.map((entry) => [entry.path, entry]));
    if (byPath.size !== entries.length) return invalid();
    const read = (path: string, limit: number) =>
      readSelectedLoadEntry(root, byPath.get(path), limit);
    const runId = baseline.runId;
    const loadPath = "recovery-gmail-load/" + runId;
    if (
      !read(
        loadPath + "/execution-baseline.json",
        maxThirdSelectedLoadBaselineBytes
      ).equals(executionBaseline) ||
      !read(loadPath + "/admission.json", 65536).equals(input.admission)
    )
      return invalid();

    const rollback = readInstalledThirdSelectedLoadRollbackIntent(
      root,
      loadPath,
      entries,
      read,
      key
    );
    if (!rollback?.bytes.equals(expectedRollback)) return invalid();
    const next = readInstalledThirdSelectedLoadRollbackNextFence(
      root,
      loadPath,
      entries,
      read,
      rollback.bytes,
      key
    );
    if (expectedNextFence ? !next?.bytes.equals(expectedNextFence) : next)
      return invalid();

    const continuationTail = expectedContinuation
      ? observeThirdSelectedLoadCommittedRollbackContinuationTail(
          root,
          loadPath,
          entries,
          expectedContinuation,
          rollback.bytes,
          next?.bytes,
          key
        )
      : undefined;
    const observedBeforeContinuation = continuationTail
      ? entries.filter(({ path }) => !continuationTail.paths.has(path))
      : entries;
    const intent = rollback.intent;
    const latest = next?.record ?? intent;
    const catalogPath = join(root, "operator/ledger.sqlite");
    const journalPath = join(root, "operator/weekly-runs.sqlite");
    const sqlitePaths = [catalogPath, journalPath];
    const identities = canonicalJson(sqlitePaths.map(sqliteIdentity));
    const catalog = readCanonicalSqliteLedgerReadOnly(catalogPath);
    const journal = readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
    if (
      catalog.generation !== baseline.generation + 1 ||
      effective.catalog.generation !== 3
    )
      return invalid();
    assertSelectedGmailLoadCatalog(
      plan,
      effective.catalog.ledger,
      catalog.ledger,
      baseline.startedAtEpochMs
    );
    const nextAcquisition = next
      ? reconstructSelectedLoadAcquiredIntentJournal({
          observedJournal: journal,
          intent: {
            ...next.record,
            previousOwner: next.record.evidence.previousOwner,
            journalSha256: next.record.evidence.observedJournalSha256,
          },
        })
      : undefined;
    const acquisition = reconstructSelectedLoadAcquiredIntentJournal({
      observedJournal: nextAcquisition?.previousJournal ?? journal,
      intent,
    });
    const originalJournal = acquisition.previousJournal;
    const owner = nextAcquisition?.observedOwner ?? acquisition.observedOwner;
    const lease = observeSelectedLoadLease(owner.expiresAtEpochMs);
    const commitTime = catalog.ledger.runs.find(
      ({ runId }) => runId === plan.receipt.importRunId
    )?.committedAtEpochMs;
    if (
      lease.status === "released" ||
      typeof commitTime !== "number" ||
      commitTime < latest.startedAtEpochMs ||
      commitTime >= owner.expiresAtEpochMs ||
      commitTime > lease.observedAtEpochMs
    )
      return invalid();

    const precommit = validateWeeklyJournalRecoverySnapshot(originalJournal);
    const originalOwner = precommit.ownership.find(
      ({ scope }) => scope === intent.previousOwner.scope
    );
    const row = precommit.runState.find(({ id }) => id === runId);
    const load = row
      ? parseWeeklyRunState(JSON.parse(row.payload)).stages.find(
          ({ stage }) => stage === "load"
        )
      : undefined;
    if (
      !originalOwner ||
      load?.status !== "running" ||
      load.attempt !== 1 ||
      precommit.stageArtifacts.some(
        ({ runId: artifactRun, stage }) =>
          artifactRun === runId && stage === "load"
      )
    )
      return invalid();
    const deltaInput = {
      priorJournal: effective.journal,
      startedAtEpochMs: baseline.startedAtEpochMs,
      admissionSha256: baseline.admissionSha256,
      plan,
      source: proof.source,
      runId,
      raw,
    };
    const originalDelta = proveSelectedLoadRunDelta({
      ...deltaInput,
      observedJournal: originalJournal,
      observedLedger: effective.catalog.ledger,
      catalogDisposition: "unchanged",
    });
    const currentDelta = proveSelectedLoadRunDelta({
      ...deltaInput,
      observedJournal: journal,
      observedLedger: catalog.ledger,
      catalogDisposition: "committed",
      successor: {
        previousOwner: originalOwner,
        count: next ? 2 : 1,
        deadlineEpochMs: latest.deadlineEpochMs,
      },
    });

    const snapshot = read(selectedLoadBackupPath, 512 * 1024 * 1024);
    const inherited = baseline.entries.find(
      ({ path }) => path === selectedLoadBackupPath
    );
    const reportPath =
      "checkout/data/ingestion/reports/" +
      sha256(plan.receipt.importRunId) +
      ".json";
    const report = read(reportPath, 64 * 1024 * 1024);
    if (
      originalDelta.status !== "unchanged" ||
      currentDelta.status !== "committed" ||
      inherited?.kind !== "file" ||
      inherited.size !== snapshot.length ||
      inherited.sha256 !== sha256(snapshot) ||
      canonicalJson(decryptLedgerSnapshot(snapshot, key)) !==
        canonicalJson(effective.catalog.ledger) ||
      baseline.entries.some(({ path }) => path === reportPath) ||
      !report.equals(
        Buffer.from(JSON.stringify(plan.result.report, null, 2) + "\n")
      )
    )
      return invalid();
    const before = nextSelectedLoadGapInventory({
      entries: baseline.entries,
      loadPath,
      executionBytes: executionBaseline,
      backupSha256: inherited.sha256,
      backupSize: inherited.size,
      reportPath,
      report,
    });
    const gap = {
      runId,
      generation: 3,
      ledgerRevision: ledgerDigest(effective.catalog.ledger),
      admissionSha256: baseline.admissionSha256,
      executionBaselineSha256: sha256(executionBaseline),
      completedPrefixSha256: baseline.completedPrefixSha256,
      journalSha256: originalDelta.journalSha256,
      inventorySha256: sha256(canonicalJson(before)),
      backupSha256: inherited.sha256,
      backupSize: inherited.size,
      reportSha256: plan.receipt.reportSha256,
      previousOwner: originalOwner,
    };
    const afterRollback = sorted([...before, ...tailEntries(rollback)]);
    if (
      canonicalJson(gap) !==
        canonicalJson(thirdSelectedLoadRollbackGap(intent)) ||
      (next &&
        sha256(canonicalJson(afterRollback)) !==
          next.record.evidence.observedInventorySha256) ||
      canonicalJson(
        next ? sorted([...afterRollback, ...tailEntries(next)]) : afterRollback
      ) !== canonicalJson(observedBeforeContinuation) ||
      canonicalJson(entries) !==
        canonicalJson(opened.inventoryGmailSelectedLoadExecution()) ||
      canonicalJson(catalog) !==
        canonicalJson(readCanonicalSqliteLedgerReadOnly(catalogPath)) ||
      !journal.equals(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)) ||
      identities !== canonicalJson(sqlitePaths.map(sqliteIdentity))
    )
      return invalid();
    const observedJournalSha256 = sha256(journal);
    const observedInventorySha256 = sha256(
      canonicalJson(observedBeforeContinuation)
    );
    const continuationEvidence = {
      ledgerRevision: ledgerDigest(catalog.ledger),
      committedAtEpochMs: commitTime,
      observedJournalSha256,
      observedInventorySha256,
      previousOwner: owner,
    };
    if (continuationTail) {
      if (lease.status !== "expired") return invalid();
      assertThirdSelectedLoadCommittedRollbackContinuationCurrent(
        continuationTail.record,
        continuationEvidence,
        Date.now()
      );
    }
    return {
      root,
      opened,
      catalog,
      journal,
      entries,
      effective,
      baseline,
      backup: snapshot,
      importReport: report,
      reportPath,
      sqlPaths: sqlitePaths,
      sqlIdentities: identities,
      gap,
      lease,
      continuationTail,
      report: {
        status: "third-load-rollback-committed-interrupted" as const,
        runId,
        generation: catalog.generation,
        rollbackSha256: sha256(rollback.bytes),
        ...(next ? { nextFenceSha256: sha256(next.bytes) } : {}),
        fence: owner.fence,
        observedJournalSha256,
        observedInventorySha256,
        lease,
        activationAllowed: false as const,
        captureAllowed: false as const,
        loadAllowed: false as const,
        freezeAllowed: false as const,
      },
      continuationEvidence,
      predecessorDeadlineEpochMs: latest.deadlineEpochMs,
    };
  } catch {
    return invalid();
  }
}

export function inspectThirdSelectedLoadCommittedRollback(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  expectedRollback: Buffer,
  expectedNextFence?: Buffer
) {
  return readThirdSelectedLoadCommittedRollbackEvidence(
    input,
    executionBaseline,
    expectedRollback,
    expectedNextFence
  ).report;
}
