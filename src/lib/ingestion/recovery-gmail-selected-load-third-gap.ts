import { lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { decryptLedgerSnapshot } from "./encrypted-backup.js";
import { proveSelectedLoadRunDelta } from "./recovery-gmail-selected-journal-delta.js";
import { observeSelectedLoadLease } from "./recovery-gmail-selected-lease-observation.js";
import { assertSelectedGmailLoadCatalog } from "./recovery-gmail-selected-load-effects.js";
import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import { nextSelectedLoadGapInventory } from "./recovery-gmail-selected-load-next-gap.js";
import { readSelectedLoadEntry } from "./recovery-gmail-selected-load-physical-reader.js";
import type { RecoveryGmailThirdSelectedLoadFrameInput } from "./recovery-gmail-selected-load-third-framing.js";
import { maxThirdSelectedLoadBaselineBytes } from "./recovery-gmail-selected-load-third-start-framing.js";
import { readThirdSelectedLoadPlanFromHistory } from "./recovery-gmail-selected-load-third-start.js";
import {
  readInstalledThirdSelectedLoadResumeIntent,
  type ThirdSelectedLoadResumeGap,
} from "./recovery-gmail-selected-load-third-resume-intent.js";
import { openPreparedRuntimeForAdmission } from "./recovery-runtime.js";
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
  throw Error("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_INTERRUPTION");
}

function sqliteIdentity(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1)
    return invalid();
  return { dev: stat.dev, ino: stat.ino };
}

/** Prove the first durable third-load gap while the inherited backup is still
 * installed. The observed lease and inventory confer no recovery authority. */
export function readThirdSelectedLoadInterruptionEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  resumeIntent?: Buffer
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
    const loadPath = "recovery-gmail-load/" + baseline.runId;
    if (
      !read(
        loadPath + "/execution-baseline.json",
        maxThirdSelectedLoadBaselineBytes
      ).equals(executionBaseline) ||
      !read(loadPath + "/admission.json", 64 * 1024).equals(input.admission)
    )
      return invalid();

    const catalogPath = join(root, "operator/ledger.sqlite");
    const journalPath = join(root, "operator/weekly-runs.sqlite");
    const sqlPaths = [catalogPath, journalPath];
    const sqlIdentities = canonicalJson(sqlPaths.map(sqliteIdentity));
    const catalog = readCanonicalSqliteLedgerReadOnly(catalogPath);
    const journal = readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
    if (catalog.generation !== baseline.generation + 1) return invalid();
    assertSelectedGmailLoadCatalog(
      plan,
      effective.catalog.ledger,
      catalog.ledger,
      baseline.startedAtEpochMs
    );

    const production = "prodigic/zivv/production";
    const prior = validateWeeklyJournalRecoverySnapshot(effective.journal);
    const current = validateWeeklyJournalRecoverySnapshot(journal);
    const priorOwner = prior.ownership.find(
      ({ scope }) => scope === production
    );
    const owner = current.ownership.find(({ scope }) => scope === production);
    const run = current.runState.find(({ id }) => id === baseline.runId);
    const commitTime = catalog.ledger.runs.find(
      ({ runId }) => runId === plan.receipt.importRunId
    )?.committedAtEpochMs;
    if (
      priorOwner?.expiresAtEpochMs !== 0 ||
      !owner ||
      !run ||
      typeof commitTime !== "number" ||
      commitTime < baseline.startedAtEpochMs ||
      commitTime >= owner.expiresAtEpochMs
    )
      return invalid();
    const lease = observeSelectedLoadLease(owner.expiresAtEpochMs);
    if (lease.status === "released" || commitTime > lease.observedAtEpochMs)
      return invalid();

    const delta = proveSelectedLoadRunDelta({
      priorJournal: effective.journal,
      observedJournal: journal,
      startedAtEpochMs: baseline.startedAtEpochMs,
      admissionSha256: baseline.admissionSha256,
      plan,
      source: proof.source,
      runId: baseline.runId,
      raw,
      observedLedger: catalog.ledger,
      catalogDisposition: "committed",
    });
    const state = parseWeeklyRunState(JSON.parse(run.payload));
    const load = state.stages.find(({ stage }) => stage === "load");
    if (
      delta.status !== "committed" ||
      load?.status !== "running" ||
      load.attempt !== 1 ||
      current.stageArtifacts.some(
        ({ runId, stage }) => runId === baseline.runId && stage === "load"
      )
    )
      return invalid();

    const backup = read(selectedLoadBackupPath, 512 * 1024 * 1024);
    const backupSha256 = sha256(backup);
    const inheritedBackup = baseline.entries.find(
      ({ path }) => path === selectedLoadBackupPath
    );
    const reportPath =
      "checkout/data/ingestion/reports/" +
      sha256(plan.receipt.importRunId) +
      ".json";
    if (
      inheritedBackup?.kind !== "file" ||
      inheritedBackup.size !== backup.length ||
      inheritedBackup.sha256 !== backupSha256 ||
      baseline.entries.some(({ path }) => path === reportPath) ||
      canonicalJson(decryptLedgerSnapshot(backup, key)) !==
        canonicalJson(effective.catalog.ledger)
    )
      return invalid();
    const report = read(reportPath, 64 * 1024 * 1024);
    if (
      !report.equals(
        Buffer.from(JSON.stringify(plan.result.report, null, 2) + "\n")
      )
    )
      return invalid();
    const expected = nextSelectedLoadGapInventory({
      entries: baseline.entries,
      loadPath,
      executionBytes: executionBaseline,
      backupSha256,
      backupSize: backup.length,
      reportPath,
      report,
    });
    const installed = resumeIntent
      ? readInstalledThirdSelectedLoadResumeIntent(loadPath, entries, read, key)
      : undefined;
    if (resumeIntent && installed && !installed.bytes.equals(resumeIntent))
      return invalid();
    const originalEntries = installed
      ? entries.filter(
          ({ path }) => path !== installed.path && path !== installed.stage
        )
      : entries;
    const serializedEntries = canonicalJson(entries);
    const originalInventory = canonicalJson(originalEntries);
    if (
      originalInventory !== canonicalJson(expected) ||
      serializedEntries !==
        canonicalJson(opened.inventoryGmailSelectedLoadExecution()) ||
      canonicalJson(catalog) !==
        canonicalJson(readCanonicalSqliteLedgerReadOnly(catalogPath)) ||
      !journal.equals(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)) ||
      sqlIdentities !== canonicalJson(sqlPaths.map(sqliteIdentity))
    )
      return invalid();

    const gap: ThirdSelectedLoadResumeGap = {
      runId: baseline.runId,
      generation: 4,
      ledgerRevision: ledgerDigest(catalog.ledger),
      admissionSha256: baseline.admissionSha256,
      executionBaselineSha256: sha256(executionBaseline),
      completedPrefixSha256: baseline.completedPrefixSha256,
      journalSha256: delta.journalSha256,
      inventorySha256: sha256(originalInventory),
      backupSha256,
      reportSha256: plan.receipt.reportSha256,
      backupSize: backup.length,
      previousOwner: owner,
    };
    return {
      gap,
      lease,
      root,
      opened,
      loadPath,
      catalog,
      journal,
      entries,
      effective,
      baseline,
      backup,
      report,
      reportPath,
      sqlPaths,
      sqlIdentities,
      installed,
    };
  } catch {
    return invalid();
  }
}

export function inspectThirdSelectedLoadInterruption(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer
) {
  const { gap, lease } = readThirdSelectedLoadInterruptionEvidence(
    input,
    executionBaseline
  );
  const {
    backupSize: _backupSize,
    previousOwner: _previousOwner,
    ...report
  } = gap;
  return {
    status: "third-load-committed-interrupted" as const,
    ...report,
    lease,
    activationAllowed: false as const,
    captureAllowed: false as const,
    loadAllowed: false as const,
    freezeAllowed: false as const,
  };
}
