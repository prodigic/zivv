import { join, resolve } from "node:path";
import { decryptLedgerSnapshot } from "./encrypted-backup.js";
import { observeSelectedLoadLease } from "./recovery-gmail-selected-lease-observation.js";
import { proveSelectedLoadRunDelta } from "./recovery-gmail-selected-journal-delta.js";
import {
  projectSelectedLoadReleasedJournal,
  reconstructSelectedLoadCompletionJournals,
  verifySelectedLoadCompletionIntent,
} from "./recovery-gmail-selected-load-completion-intent.js";
import {
  prepareSelectedLoadCompletionSeal,
  regenerateSelectedLoadCompletionPlan,
} from "./recovery-gmail-selected-load-completion-plan.js";
import {
  observeSelectedLoadCompletionIntentFile,
  observeSelectedLoadCompletionPrefix,
} from "./recovery-gmail-selected-load-completion-prefix.js";
import { assertSelectedGmailLoadCatalog } from "./recovery-gmail-selected-load-effects.js";
import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import { assertRecordedCompletionInventory } from "./recovery-gmail-selected-load-next-replay.js";
import { selectedLoadCompletionIntentFilename } from "./recovery-gmail-selected-load-paths.js";
import { readSelectedLoadEntry } from "./recovery-gmail-selected-load-physical-reader.js";
import type { RecoveryGmailThirdSelectedLoadFrameInput } from "./recovery-gmail-selected-load-third-framing.js";
import { proveThirdSelectedLoadBackupContinuationCompletion } from "./recovery-gmail-selected-load-third-backup-completion.js";
import { readInstalledThirdSelectedLoadBackupNextFence } from "./recovery-gmail-selected-load-third-backup-next-fence-tail.js";
import { readInstalledThirdSelectedLoadBackupContinuation } from "./recovery-gmail-selected-load-third-backup-tail.js";
import { readInstalledThirdSelectedLoadCommittedRollbackContinuation } from "./recovery-gmail-selected-load-third-committed-rollback-continuation-tail.js";
import { proveThirdSelectedLoadRollbackCompletion } from "./recovery-gmail-selected-load-third-rollback-completion.js";
import { readInstalledThirdSelectedLoadRollbackNextFence } from "./recovery-gmail-selected-load-third-rollback-next-fence-tail.js";
import { readInstalledThirdSelectedLoadRollbackIntent } from "./recovery-gmail-selected-load-third-rollback-tail.js";
import { proveThirdSelectedLoadResumeCompletion } from "./recovery-gmail-selected-load-third-resume-completion.js";
import { readInstalledThirdSelectedLoadResumeIntent } from "./recovery-gmail-selected-load-third-resume-intent.js";
import { readInstalledThirdSelectedLoadRetrySuccessor } from "./recovery-gmail-selected-load-third-successor-tail.js";
import { readThirdSelectedLoadPlanFromHistory } from "./recovery-gmail-selected-load-third-start.js";
import { verifySelectedLoadResult } from "./recovery-gmail-selected-result-proof.js";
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
  throw Error("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_COMPLETION");
}

/** Prove the durable load artifact and exact physical completion prefix. */
export function readThirdSelectedLoadCompletionEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  expectedResumeIntent?: Buffer,
  expectedSuccessor?: Buffer,
  expectedContinuation?: Buffer,
  expectedNextFence?: Buffer,
  expectedRollback?: Buffer,
  expectedRollbackNextFence?: Buffer,
  expectedCommittedRollbackContinuation?: Buffer
) {
  try {
    const start = readThirdSelectedLoadPlanFromHistory(
      input,
      executionBaseline
    );
    const { baseline, effective } = start;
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
      !read(loadPath + "/execution-baseline.json", 16 * 1024 * 1024).equals(
        executionBaseline
      ) ||
      !read(loadPath + "/admission.json", 65536).equals(input.admission)
    )
      return invalid();
    const catalogPath = join(root, "operator/ledger.sqlite");
    const journalPath = join(root, "operator/weekly-runs.sqlite");
    const catalog = readCanonicalSqliteLedgerReadOnly(catalogPath);
    const observedJournal =
      readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
    if (catalog.generation !== baseline.generation + 1) return invalid();
    assertSelectedGmailLoadCatalog(
      plan,
      effective.catalog.ledger,
      catalog.ledger,
      baseline.startedAtEpochMs
    );
    const identity = {
      runId: baseline.runId,
      admissionSha256: baseline.admissionSha256,
      executionBaselineSha256: sha256(executionBaseline),
      priorFamilySha256: baseline.completedPrefixSha256,
      ledgerRevision: ledgerDigest(catalog.ledger),
      generation: catalog.generation,
    };
    const intentPath = loadPath + "/" + selectedLoadCompletionIntentFilename;
    const hasIntentStage = byPath.has(intentPath + "-stage");
    let installed:
      | ReturnType<typeof observeSelectedLoadCompletionIntentFile>
      | undefined;
    if (entries.some(({ path }) => path.startsWith(intentPath))) {
      try {
        installed = observeSelectedLoadCompletionIntentFile({
          destination: root,
          entries,
          identity,
          key,
        });
      } catch {
        if (!hasIntentStage || byPath.has(intentPath)) return invalid();
      }
    }
    const projected = installed
      ? undefined
      : projectSelectedLoadReleasedJournal(observedJournal);
    const completionOwner = installed?.fields.owner ?? projected?.owner;
    if (!completionOwner) return invalid();
    const commitTime = catalog.ledger.runs.find(
      ({ runId }) => runId === plan.receipt.importRunId
    )?.committedAtEpochMs;
    if (
      typeof commitTime !== "number" ||
      completionOwner.expiresAtEpochMs <= baseline.startedAtEpochMs ||
      commitTime >= completionOwner.expiresAtEpochMs
    )
      return invalid();
    const journals = projected
      ? {
          guardedJournal: observedJournal,
          releasedJournal: projected.releasedJournal,
        }
      : reconstructSelectedLoadCompletionJournals(
          observedJournal,
          installed!.fields
        );
    const released = observedJournal.equals(journals.releasedJournal);
    const lease = observeSelectedLoadLease(
      released ? 0 : completionOwner.expiresAtEpochMs
    );
    const journal = validateWeeklyJournalRecoverySnapshot(observedJournal);
    const row = journal.runState.find(
      ({ id, scope }) =>
        id === identity.runId && scope === "prodigic/zivv/production"
    );
    if (!row) return invalid();
    const state = parseWeeklyRunState(JSON.parse(row.payload));
    const snapshot = read(selectedLoadBackupPath, 512 * 1024 * 1024);
    const reportPath =
      "checkout/data/ingestion/reports/" +
      sha256(plan.receipt.importRunId) +
      ".json";
    if (baseline.entries.some(({ path }) => path === reportPath))
      return invalid();
    const report = read(reportPath, 64 * 1024 * 1024);
    if (
      canonicalJson(decryptLedgerSnapshot(snapshot, key)) !==
        canonicalJson(catalog.ledger) ||
      !report.equals(
        Buffer.from(JSON.stringify(plan.result.report, null, 2) + "\n")
      )
    )
      return invalid();
    const saved = readInstalledThirdSelectedLoadResumeIntent(
      loadPath,
      entries,
      read,
      key
    );
    if (expectedResumeIntent && !saved?.bytes.equals(expectedResumeIntent))
      return invalid();
    const successor = readInstalledThirdSelectedLoadRetrySuccessor(
      loadPath,
      entries,
      read,
      saved?.bytes,
      key
    );
    if (expectedSuccessor && !successor?.bytes.equals(expectedSuccessor))
      return invalid();
    const continuation = readInstalledThirdSelectedLoadBackupContinuation(
      root,
      loadPath,
      entries,
      read,
      key
    );
    if (
      expectedContinuation &&
      !continuation?.bytes.equals(expectedContinuation)
    )
      return invalid();
    const nextFence = readInstalledThirdSelectedLoadBackupNextFence(
      root,
      loadPath,
      entries,
      read,
      continuation?.bytes,
      key
    );
    if (expectedNextFence && !nextFence?.bytes.equals(expectedNextFence))
      return invalid();
    const rollback = readInstalledThirdSelectedLoadRollbackIntent(
      root,
      loadPath,
      entries,
      read,
      key
    );
    const rollbackNextFence = readInstalledThirdSelectedLoadRollbackNextFence(
      root,
      loadPath,
      entries,
      read,
      rollback?.bytes,
      key
    );
    const committedRollbackContinuation =
      readInstalledThirdSelectedLoadCommittedRollbackContinuation(
        root,
        loadPath,
        entries,
        read,
        rollback?.bytes,
        rollbackNextFence?.bytes,
        key
      );
    if (
      (expectedCommittedRollbackContinuation &&
        !committedRollbackContinuation?.bytes.equals(
          expectedCommittedRollbackContinuation
        )) ||
      (expectedRollback && !rollback?.bytes.equals(expectedRollback)) ||
      (expectedRollbackNextFence &&
        !rollbackNextFence?.bytes.equals(expectedRollbackNextFence)) ||
      (rollback && (saved || successor || continuation || nextFence))
    )
      return invalid();
    const resumed = rollback
      ? proveThirdSelectedLoadRollbackCompletion({
          rollback,
          nextFence: rollbackNextFence,
          committedContinuation: committedRollbackContinuation,
          ledgerRevision: identity.ledgerRevision,
          start,
          executionBaseline,
          completion: { owner: completionOwner },
          releasedJournal: journals.releasedJournal,
          commitTime,
          reportPath,
          report,
        })
      : continuation
        ? proveThirdSelectedLoadBackupContinuationCompletion({
            continuation,
            nextFence,
            saved,
            successor,
            start,
            executionBaseline,
            completion: { owner: completionOwner },
            releasedJournal: journals.releasedJournal,
            catalog,
            commitTime,
            snapshot,
            reportPath,
            report,
          })
        : saved
          ? proveThirdSelectedLoadResumeCompletion({
              saved,
              successor,
              start,
              executionBaseline,
              completion: { owner: completionOwner },
              releasedJournal: journals.releasedJournal,
              catalog,
              commitTime,
              reportPath,
              report,
            })
          : undefined;
    const delta = proveSelectedLoadRunDelta({
      priorJournal: effective.journal,
      observedJournal: journals.guardedJournal,
      startedAtEpochMs: baseline.startedAtEpochMs,
      admissionSha256: identity.admissionSha256,
      plan,
      source: proof.source,
      runId: identity.runId,
      raw,
      observedLedger: catalog.ledger,
      catalogDisposition: "committed",
      ...(resumed ? { successor: resumed.successor } : {}),
    });
    if (
      delta.status !== "committed" ||
      state.stages.find(({ stage }) => stage === "load")?.status !== "succeeded"
    )
      return invalid();
    const runStateSha256 = sha256(canonicalJson(state));
    const signedInput = {
      encryptedCatalog: snapshot,
      runStateSha256,
      reportSha256: plan.receipt.reportSha256,
      ...(resumed ? { successorSha256: resumed.successorSha256 } : {}),
      key,
    };
    const inventoryInput = {
      loadPath,
      prior: [...baseline.entries, ...(resumed?.addedEntries ?? [])],
      execution: executionBaseline,
      snapshot,
      reportPath,
      report,
    };
    const preIntentInventory = entries.filter(
      ({ path }) => !path.startsWith(intentPath)
    );
    if (!installed)
      assertRecordedCompletionInventory({
        ...inventoryInput,
        inventory: preIntentInventory,
      });
    const proposed = installed
      ? undefined
      : prepareSelectedLoadCompletionSeal({
          ...signedInput,
          entries: preIntentInventory,
          identity,
          guardedJournal: observedJournal,
        });
    const completion =
      installed ??
      (hasIntentStage
        ? observeSelectedLoadCompletionIntentFile({
            destination: root,
            entries,
            identity,
            key,
            expectedBytes: proposed!.completionBytes,
          })
        : {
            ...verifySelectedLoadCompletionIntent(
              proposed!.completionBytes,
              key,
              identity
            ),
            state: "absent" as const,
            candidate: undefined,
          });
    const sealed =
      proposed ??
      regenerateSelectedLoadCompletionPlan({
        ...signedInput,
        entries,
        intent: completion.fields,
        observedJournal,
      });
    if (installed)
      assertRecordedCompletionInventory({
        ...inventoryInput,
        inventory: sealed.inventory,
      });
    const prefix = observeSelectedLoadCompletionPrefix({
      destination: root,
      runId: identity.runId,
      entries,
      files: sealed.files,
      result: sealed.result,
    });
    if (
      completion.state !== "settled" &&
      (prefix.settledCount !== 0 || prefix.next?.state !== "absent")
    )
      return invalid();
    const result = verifySelectedLoadResult(sealed.result, key, {
      runId: identity.runId,
      admissionSha256: identity.admissionSha256,
      executionBaselineSha256: identity.executionBaselineSha256,
      ledgerRevision: identity.ledgerRevision,
      generation: identity.generation,
      journalSha256: sha256(journals.releasedJournal),
      guardedJournalSha256: sha256(journals.guardedJournal),
      runStateSha256,
      reportSha256: plan.receipt.reportSha256,
      ...(resumed ? { successorSha256: resumed.successorSha256 } : {}),
      historyManifestSha256: completion.fields.historyManifestSha256,
    });
    if (
      result.resultSha256 !== completion.fields.resultSha256 ||
      canonicalJson(entries) !==
        canonicalJson(opened.inventoryGmailSelectedLoadExecution()) ||
      canonicalJson(catalog) !==
        canonicalJson(readCanonicalSqliteLedgerReadOnly(catalogPath)) ||
      !observedJournal.equals(
        readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
      )
    )
      return invalid();
    const pending =
      completion.state !== "settled" || !!prefix.next || !released;
    return {
      report: {
        status: pending
          ? ("completion-pending" as const)
          : ("selected-load-complete" as const),
        lease,
        runId: identity.runId,
        generation: identity.generation,
        ledgerRevision: identity.ledgerRevision,
        resultSha256: result.resultSha256,
        admissionSha256: identity.admissionSha256,
        accepted: plan.result.report.acceptedEventIds.length,
        activationAllowed: false as const,
        captureAllowed: false as const,
        loadAllowed: false as const,
      },
      ...(pending
        ? { completionPending: { intent: completion, plan: sealed, prefix } }
        : {}),
      effective,
      raw,
      observedCatalog: catalog,
      observedJournal,
      physicalEntries: entries,
    };
  } catch {
    return invalid();
  }
}

/** Verify one fully released third load and preserve the original report shape. */
export function inspectThirdSelectedLoadCompletion(
  ...args: Parameters<typeof readThirdSelectedLoadCompletionEvidence>
) {
  const { report } = readThirdSelectedLoadCompletionEvidence(...args);
  if (report.status !== "selected-load-complete") return invalid();
  const { lease: _lease, ...complete } = report;
  return { ...complete, status: "selected-load-complete" as const };
}
