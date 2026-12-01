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
import { maxThirdSelectedLoadBaselineBytes } from "./recovery-gmail-selected-load-third-start-framing.js";
import { readThirdSelectedLoadPlanFromHistory } from "./recovery-gmail-selected-load-third-start.js";
import { observeThirdSelectedLoadBackupRefresh } from "./recovery-gmail-selected-load-third-backup.js";
import { assertThirdSelectedLoadBackupNextFenceCurrent } from "./recovery-gmail-selected-load-third-backup-next-fence.js";
import { observeThirdSelectedLoadBackupNextFenceTail } from "./recovery-gmail-selected-load-third-backup-next-fence-tail.js";
import type { ThirdSelectedLoadBackupContinuationEvidence } from "./recovery-gmail-selected-load-third-backup-continuation.js";
import {
  observeThirdSelectedLoadBackupContinuationTail,
  rewindThirdSelectedLoadBackupAdoption,
} from "./recovery-gmail-selected-load-third-backup-tail.js";
import { verifyThirdSelectedLoadRetrySuccessor } from "./recovery-gmail-selected-load-third-retry-successor.js";
import { observeThirdSelectedLoadRetrySuccessorTail } from "./recovery-gmail-selected-load-third-successor-tail.js";
import {
  observeThirdSelectedLoadResumeIntentTail,
  thirdSelectedLoadResumeGap,
  thirdSelectedLoadRollbackGap,
  verifyThirdSelectedLoadResumeIntent,
  type ThirdSelectedLoadResumeGap,
} from "./recovery-gmail-selected-load-third-resume-intent.js";
import { assertThirdSelectedLoadRollbackNextFenceCurrent } from "./recovery-gmail-selected-load-third-rollback-next-fence.js";
import { observeThirdSelectedLoadRollbackNextFenceTail } from "./recovery-gmail-selected-load-third-rollback-next-fence-tail.js";
import { observeThirdSelectedLoadRollbackTail } from "./recovery-gmail-selected-load-third-rollback-tail.js";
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

type ThirdGapSource =
  | {
      kind: "original";
      resumeIntent?: Buffer;
      rollbackIntent?: Buffer;
      acquiredRollback?: true;
      rollbackNextFence?: Buffer;
    }
  | { kind: "acquired-retry"; resumeIntent: Buffer; successor?: Buffer }
  | {
      kind: "backup-refresh";
      resumeIntent?: Buffer;
      successor?: Buffer;
      continuation?: Buffer;
      acquiredContinuation?: true;
      nextFence?: Buffer;
    };

function readThirdSelectedLoadGap<Generation extends 3 | 4>(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  generation: Generation,
  source: ThirdGapSource
) {
  const { resumeIntent } = source;
  const suppliedSuccessor =
    "successor" in source ? source.successor : undefined;
  try {
    const rolledBack = generation === 3;
    if (
      (suppliedSuccessor && !resumeIntent) ||
      (rolledBack && (source.kind !== "original" || resumeIntent)) ||
      (source.kind === "original" &&
        ((!rolledBack && source.rollbackIntent) ||
          (source.acquiredRollback && !source.rollbackIntent) ||
          (source.rollbackNextFence &&
            (!source.acquiredRollback || !source.rollbackIntent))))
    )
      return invalid();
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
    const rollbackTail =
      source.kind === "original" && source.rollbackIntent
        ? observeThirdSelectedLoadRollbackTail(
            root,
            loadPath,
            entries,
            source.rollbackIntent,
            key
          )
        : undefined;
    const rollbackNextFenceTail =
      source.kind === "original" &&
      source.rollbackNextFence &&
      source.rollbackIntent
        ? observeThirdSelectedLoadRollbackNextFenceTail(
            root,
            loadPath,
            entries,
            source.rollbackNextFence,
            source.rollbackIntent,
            key
          )
        : undefined;
    const acquiredRollbackEntries = rollbackNextFenceTail
      ? entries.filter(({ path }) => !rollbackNextFenceTail.paths.has(path))
      : entries;
    const predecessorEntries = rollbackTail
      ? acquiredRollbackEntries.filter(
          ({ path }) => !rollbackTail.paths.has(path)
        )
      : acquiredRollbackEntries;
    const continuationTail =
      source.kind === "backup-refresh" && source.continuation
        ? observeThirdSelectedLoadBackupContinuationTail(
            root,
            loadPath,
            entries,
            source.continuation,
            key
          )
        : undefined;
    const nextFenceTail =
      source.kind === "backup-refresh" &&
      source.nextFence &&
      source.continuation
        ? observeThirdSelectedLoadBackupNextFenceTail(
            root,
            loadPath,
            entries,
            source.nextFence,
            source.continuation,
            key
          )
        : undefined;
    const continuationEntries = nextFenceTail
      ? entries.filter(({ path }) => !nextFenceTail.paths.has(path))
      : entries;
    const backupEntries = continuationTail
      ? continuationEntries.filter(
          ({ path }) => !continuationTail.paths.has(path)
        )
      : continuationEntries;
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
    let continuationAcquisition;
    if (source.kind === "backup-refresh" && source.acquiredContinuation) {
      if (
        !continuationTail?.observed.target ||
        continuationTail.observed.candidate
      )
        return invalid();
      const { record } = continuationTail;
      continuationAcquisition = reconstructSelectedLoadAcquiredIntentJournal({
        observedJournal: journal,
        intent: {
          ...record,
          previousOwner: record.evidence.previousOwner,
          journalSha256: record.evidence.observedJournalSha256,
        },
      });
    }
    let rollbackAcquisition;
    if (source.kind === "original" && source.acquiredRollback) {
      if (!rollbackTail?.observed.target || rollbackTail.observed.candidate)
        return invalid();
      rollbackAcquisition = reconstructSelectedLoadAcquiredIntentJournal({
        observedJournal: journal,
        intent: rollbackTail.intent,
      });
    }
    const parentJournal =
      continuationAcquisition?.previousJournal ??
      rollbackAcquisition?.previousJournal ??
      journal;
    if (
      catalog.generation !== generation ||
      catalog.generation !== baseline.generation + (rolledBack ? 0 : 1)
    )
      return invalid();
    if (rolledBack) {
      if (canonicalJson(catalog) !== canonicalJson(effective.catalog))
        return invalid();
    } else {
      assertSelectedGmailLoadCatalog(
        plan,
        effective.catalog.ledger,
        catalog.ledger,
        baseline.startedAtEpochMs
      );
    }

    const retryIntent =
      source.kind !== "original" && resumeIntent
        ? verifyThirdSelectedLoadResumeIntent(resumeIntent, key)
        : undefined;
    const successorIntent =
      source.kind === "backup-refresh" && suppliedSuccessor && resumeIntent
        ? verifyThirdSelectedLoadRetrySuccessor(
            suppliedSuccessor,
            resumeIntent,
            key
          )
        : undefined;
    const successorAcquisition = successorIntent
      ? reconstructSelectedLoadAcquiredIntentJournal({
          observedJournal: parentJournal,
          intent: {
            ...successorIntent,
            journalSha256: successorIntent.observedJournalSha256,
          },
        })
      : undefined;
    const acquired = retryIntent
      ? reconstructSelectedLoadAcquiredIntentJournal({
          observedJournal:
            successorAcquisition?.previousJournal ?? parentJournal,
          intent: retryIntent,
        })
      : undefined;
    const originalJournal = acquired?.previousJournal ?? parentJournal;

    const production = "prodigic/zivv/production";
    const prior = validateWeeklyJournalRecoverySnapshot(effective.journal);
    const initial = validateWeeklyJournalRecoverySnapshot(originalJournal);
    const priorOwner = prior.ownership.find(
      ({ scope }) => scope === production
    );
    const owner = initial.ownership.find(({ scope }) => scope === production);
    const run = initial.runState.find(({ id }) => id === baseline.runId);
    const imported = catalog.ledger.runs.find(
      ({ runId }) => runId === plan.receipt.importRunId
    );
    if (priorOwner?.expiresAtEpochMs !== 0 || !owner || !run) return invalid();
    const lease = observeSelectedLoadLease(owner.expiresAtEpochMs);
    if (lease.status === "released") return invalid();
    if (rolledBack) {
      if (
        imported ||
        owner.expiresAtEpochMs <= baseline.startedAtEpochMs ||
        lease.observedAtEpochMs < baseline.startedAtEpochMs
      )
        return invalid();
    } else {
      const commitTime = imported?.committedAtEpochMs;
      if (
        typeof commitTime !== "number" ||
        commitTime < baseline.startedAtEpochMs ||
        commitTime >= owner.expiresAtEpochMs ||
        commitTime > lease.observedAtEpochMs
      )
        return invalid();
    }

    const catalogDisposition = rolledBack ? "unchanged" : "committed";
    const delta = proveSelectedLoadRunDelta({
      priorJournal: effective.journal,
      observedJournal: originalJournal,
      startedAtEpochMs: baseline.startedAtEpochMs,
      admissionSha256: baseline.admissionSha256,
      plan,
      source: proof.source,
      runId: baseline.runId,
      raw,
      observedLedger: catalog.ledger,
      catalogDisposition,
    });
    const state = parseWeeklyRunState(JSON.parse(run.payload));
    const load = state.stages.find(({ stage }) => stage === "load");
    if (
      delta.status !== catalogDisposition ||
      state.stages.slice(0, 3).some(({ status }) => status !== "succeeded") ||
      load?.status !== "running" ||
      load.attempt !== 1 ||
      initial.stageArtifacts.some(
        ({ runId, stage }) => runId === baseline.runId && stage === "load"
      )
    )
      return invalid();

    const backup = read(selectedLoadBackupPath, 512 * 1024 * 1024);
    const inheritedBackup = baseline.entries.find(
      ({ path }) => path === selectedLoadBackupPath
    );
    if (inheritedBackup?.kind !== "file") return invalid();
    const backupRefresh =
      source.kind === "backup-refresh"
        ? observeThirdSelectedLoadBackupRefresh({
            root,
            entries: backupEntries,
            inheritedBackup,
            backup,
            catalog: catalog.ledger,
            key,
          })
        : undefined;
    const backupSha256 = inheritedBackup.sha256;
    const backupSize = inheritedBackup.size;
    const reportPath =
      "checkout/data/ingestion/reports/" +
      sha256(plan.receipt.importRunId) +
      ".json";
    if (baseline.entries.some(({ path }) => path === reportPath))
      return invalid();
    if (
      backupRefresh?.state !== "installed" &&
      (backupSize !== backup.length ||
        backupSha256 !== sha256(backup) ||
        canonicalJson(decryptLedgerSnapshot(backup, key)) !==
          canonicalJson(effective.catalog.ledger))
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
      backupSize,
      reportPath,
      report,
    });
    const resumeTail = resumeIntent
      ? observeThirdSelectedLoadResumeIntentTail(
          root,
          loadPath,
          entries,
          resumeIntent,
          key
        )
      : undefined;
    const successorTail =
      suppliedSuccessor && resumeIntent
        ? observeThirdSelectedLoadRetrySuccessorTail(
            root,
            loadPath,
            entries,
            resumeIntent,
            suppliedSuccessor,
            key
          )
        : undefined;
    const normalizedEntries =
      backupRefresh?.normalizedEntries ?? predecessorEntries;
    const acquiredEntries = successorTail
      ? normalizedEntries.filter(({ path }) => !successorTail.paths.has(path))
      : normalizedEntries;
    if (
      successorIntent &&
      (!successorTail?.observed.target ||
        successorTail.observed.candidate ||
        sha256(canonicalJson(acquiredEntries)) !==
          successorIntent.observedInventorySha256)
    )
      return invalid();
    const originalEntries = resumeTail
      ? acquiredEntries.filter(({ path }) => !resumeTail.paths.has(path))
      : acquiredEntries;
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

    const gap = {
      runId: baseline.runId,
      generation,
      ledgerRevision: ledgerDigest(catalog.ledger),
      admissionSha256: baseline.admissionSha256,
      executionBaselineSha256: sha256(executionBaseline),
      completedPrefixSha256: baseline.completedPrefixSha256,
      journalSha256: delta.journalSha256,
      inventorySha256: sha256(originalInventory),
      backupSha256,
      reportSha256: plan.receipt.reportSha256,
      backupSize,
      previousOwner: owner,
    } satisfies Omit<ThirdSelectedLoadResumeGap, "generation"> & {
      generation: Generation;
    };
    if (
      rollbackTail &&
      canonicalJson(thirdSelectedLoadRollbackGap(rollbackTail.intent)) !==
        canonicalJson(gap)
    )
      return invalid();
    let acquiredRetry;
    if (acquired && retryIntent && resumeIntent) {
      const retryOwner =
        successorAcquisition?.observedOwner ?? acquired.observedOwner;
      const retryLease = observeSelectedLoadLease(retryOwner.expiresAtEpochMs);
      if (
        !resumeTail?.observed.target ||
        resumeTail.observed.candidate ||
        retryLease.observedAtEpochMs <
          (successorIntent ?? retryIntent).startedAtEpochMs ||
        canonicalJson(thirdSelectedLoadResumeGap(retryIntent)) !==
          canonicalJson(gap) ||
        canonicalJson(resumeTail.observed) !==
          canonicalJson(
            observeThirdSelectedLoadResumeIntentTail(
              root,
              loadPath,
              entries,
              resumeIntent,
              key
            ).observed
          )
      )
        return invalid();
      acquiredRetry = {
        owner: retryOwner,
        lease: retryLease,
        intentSha256: sha256(resumeIntent),
        observedJournalSha256: sha256(parentJournal),
        observedInventorySha256: sha256(canonicalJson(acquiredEntries)),
      };
    }
    let backupContinuation:
      | ThirdSelectedLoadBackupContinuationEvidence
      | undefined = backupRefresh
      ? {
          runId: gap.runId,
          gapSha256: sha256(canonicalJson(gap)),
          resumeIntentSha256: resumeIntent ? sha256(resumeIntent) : null,
          successorSha256: suppliedSuccessor ? sha256(suppliedSuccessor) : null,
          observedJournalSha256: sha256(parentJournal),
          observedInventorySha256: sha256(canonicalJson(backupEntries)),
          backupState: backupRefresh.state,
          stagedBackupPath: backupRefresh.stagedBackupPath,
          snapshotSha256: backupRefresh.snapshotSha256,
          snapshotSize: backupRefresh.snapshotSize,
          previousOwner: acquiredRetry?.owner ?? gap.previousOwner,
          priorDeadlineEpochMs:
            successorIntent?.deadlineEpochMs ??
            retryIntent?.deadlineEpochMs ??
            baseline.startedAtEpochMs + 180_000,
        }
      : undefined;
    if (
      backupContinuation?.backupState === "installed" &&
      continuationTail?.record.evidence.backupState === "flushed"
    ) {
      if (
        !continuationTail.observed.target ||
        continuationTail.observed.candidate
      )
        return invalid();
      const recorded = continuationTail.record.evidence;
      const restored = rewindThirdSelectedLoadBackupAdoption(
        backupEntries,
        inheritedBackup,
        recorded
      );
      backupContinuation = {
        ...backupContinuation,
        backupState: "flushed",
        stagedBackupPath: recorded.stagedBackupPath,
        observedInventorySha256: sha256(canonicalJson(restored)),
      };
    }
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
      backupRefresh,
      backupContinuation,
      continuationTail,
      continuationAcquisition,
      nextFenceTail,
      rollbackTail,
      rollbackAcquisition,
      rollbackNextFenceTail,
      acquiredRollbackEntries,
      continuationEntries,
      report,
      reportPath,
      sqlPaths,
      sqlIdentities,
      resumeTail,
      successorTail,
      acquiredRetry,
    };
  } catch {
    return invalid();
  }
}

/** Prove the first committed gap before the retry has acquired its fence. */
export function readThirdSelectedLoadInterruptionEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  resumeIntent?: Buffer
) {
  return readThirdSelectedLoadGap(input, executionBaseline, 4, {
    kind: "original",
    resumeIntent,
  });
}

/** Verify the exact generation-three rollback and its optional pinned intent. */
export function readThirdSelectedLoadRollbackEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  rollbackIntent?: Buffer
) {
  return readThirdSelectedLoadGap(input, executionBaseline, 3, {
    kind: "original",
    rollbackIntent,
  });
}

/** Prove a killed third attempt rolled back without granting a new load. */
export function inspectThirdSelectedLoadRollback(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer
) {
  const { gap, lease } = readThirdSelectedLoadRollbackEvidence(
    input,
    executionBaseline
  );
  const {
    previousOwner: _previousOwner,
    backupSize: _backupSize,
    ...report
  } = gap;
  return {
    status: "third-load-rolled-back" as const,
    ...report,
    lease,
    activationAllowed: false as const,
    captureAllowed: false as const,
    loadAllowed: false as const,
    freezeAllowed: false as const,
  };
}

/** Verify ownership-only progress after the exact rollback acquired its fence. */
export function readThirdSelectedLoadRollbackAcquiredEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  rollbackIntent: Buffer,
  rollbackNextFence?: Buffer
) {
  const evidence = readThirdSelectedLoadGap(input, executionBaseline, 3, {
    kind: "original",
    rollbackIntent,
    acquiredRollback: true,
    rollbackNextFence,
  });
  const {
    gap,
    rollbackTail,
    rollbackAcquisition,
    journal,
    acquiredRollbackEntries,
  } = evidence;
  if (!rollbackTail || !rollbackAcquisition) return invalid();
  const lease = observeSelectedLoadLease(
    rollbackAcquisition.observedOwner.expiresAtEpochMs
  );
  if (lease.observedAtEpochMs < rollbackTail.intent.startedAtEpochMs)
    return invalid();
  const observedJournalSha256 = sha256(journal);
  const observedInventorySha256 = sha256(
    canonicalJson(acquiredRollbackEntries)
  );
  return {
    evidence,
    report: {
      status: "third-load-rollback-acquired" as const,
      runId: gap.runId,
      generation: gap.generation,
      rollbackSha256: sha256(rollbackIntent),
      rollbackFence: rollbackTail.intent.fence,
      observedJournalSha256,
      observedInventorySha256,
      lease,
      activationAllowed: false as const,
      captureAllowed: false as const,
      loadAllowed: false as const,
      freezeAllowed: false as const,
    },
    predecessorDeadlineEpochMs: rollbackTail.intent.deadlineEpochMs,
    nextFenceEvidence: {
      observedJournalSha256,
      observedInventorySha256,
      previousOwner: rollbackAcquisition.observedOwner,
    },
  };
}

export function inspectThirdSelectedLoadRollbackAcquired(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  rollbackIntent: Buffer
) {
  return readThirdSelectedLoadRollbackAcquiredEvidence(
    input,
    executionBaseline,
    rollbackIntent
  ).report;
}

/** Admit only one successor for the exact acquired rollback and its original catalog. */
export function readThirdSelectedLoadRollbackNextFenceExecutionEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  rollbackIntent: Buffer,
  rollbackNextFence: Buffer
) {
  const { evidence, report, predecessorDeadlineEpochMs, nextFenceEvidence } =
    readThirdSelectedLoadRollbackAcquiredEvidence(
      input,
      executionBaseline,
      rollbackIntent,
      rollbackNextFence
    );
  if (!evidence.rollbackTail || !evidence.rollbackNextFenceTail)
    return invalid();
  const now = Date.now();
  if (report.lease.status === "active" || now < predecessorDeadlineEpochMs)
    throw Error("THIRD_SELECTED_LOAD_ROLLBACK_PREDECESSOR_NOT_EXPIRED");
  assertThirdSelectedLoadRollbackNextFenceCurrent(
    evidence.rollbackNextFenceTail.record,
    nextFenceEvidence,
    now
  );
  return {
    ...evidence,
    rollbackTail: evidence.rollbackTail,
    rollbackNextFenceTail: evidence.rollbackNextFenceTail,
    nextFenceEvidence,
  };
}

/** Prove an acquired retry with no other durable effects. The actual observed
 * journal is retained for later guarded work. The rewind proves the initial gap. */
export function readThirdSelectedLoadAcquiredRetryEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  resumeIntent: Buffer,
  successor?: Buffer
) {
  const evidence = readThirdSelectedLoadGap(input, executionBaseline, 4, {
    kind: "acquired-retry",
    resumeIntent,
    successor,
  });
  if (!evidence.acquiredRetry) return invalid();
  return { ...evidence, acquiredRetry: evidence.acquiredRetry };
}

export function inspectThirdSelectedLoadAcquiredRetry(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  resumeIntent: Buffer
) {
  const { gap, acquiredRetry } = readThirdSelectedLoadAcquiredRetryEvidence(
    input,
    executionBaseline,
    resumeIntent
  );
  return {
    status: "third-load-retry-acquired-interrupted" as const,
    runId: gap.runId,
    generation: gap.generation,
    originalJournalSha256: gap.journalSha256,
    observedJournalSha256: acquiredRetry.observedJournalSha256,
    observedInventorySha256: acquiredRetry.observedInventorySha256,
    retryIntentSha256: acquiredRetry.intentSha256,
    retryFence: acquiredRetry.owner.fence,
    lease: acquiredRetry.lease,
    activationAllowed: false as const,
    captureAllowed: false as const,
    loadAllowed: false as const,
    freezeAllowed: false as const,
  };
}

/** Read exact backup evidence before a load artifact or settlement exists. */
export function readThirdSelectedLoadBackupInterruptionEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  resumeIntent?: Buffer,
  successor?: Buffer,
  continuation?: Buffer
) {
  const evidence = readThirdSelectedLoadGap(input, executionBaseline, 4, {
    kind: "backup-refresh",
    resumeIntent,
    successor,
    continuation,
  });
  if (!evidence.backupRefresh || !evidence.backupContinuation) return invalid();
  return {
    ...evidence,
    backupRefresh: evidence.backupRefresh,
    backupContinuation: evidence.backupContinuation,
  };
}

export function inspectThirdSelectedLoadBackupInterruption(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  resumeIntent?: Buffer,
  successor?: Buffer
) {
  const evidence = readThirdSelectedLoadBackupInterruptionEvidence(
    input,
    executionBaseline,
    resumeIntent,
    successor
  );
  const { gap, acquiredRetry, backupRefresh } = evidence;
  return {
    status: "third-load-backup-refresh-interrupted" as const,
    runId: gap.runId,
    generation: gap.generation,
    ledgerRevision: gap.ledgerRevision,
    originalJournalSha256: gap.journalSha256,
    observedJournalSha256: sha256(evidence.journal),
    observedInventorySha256: sha256(canonicalJson(evidence.entries)),
    backupState: backupRefresh.state,
    inheritedBackupSha256: gap.backupSha256,
    snapshotSha256: backupRefresh.snapshotSha256,
    snapshotSize: backupRefresh.snapshotSize,
    fence: acquiredRetry?.owner.fence ?? gap.previousOwner.fence,
    lease: acquiredRetry?.lease ?? evidence.lease,
    activationAllowed: false as const,
    captureAllowed: false as const,
    loadAllowed: false as const,
    freezeAllowed: false as const,
  };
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

/** Verify the installed continuation's exact acquired fence before any load artifact. */
export function readThirdSelectedLoadBackupContinuationAcquiredEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  continuation: Buffer,
  resumeIntent?: Buffer,
  successor?: Buffer,
  nextFence?: Buffer
) {
  const evidence = readThirdSelectedLoadGap(input, executionBaseline, 4, {
    kind: "backup-refresh",
    resumeIntent,
    successor,
    continuation,
    acquiredContinuation: true,
    nextFence,
  });
  const {
    gap,
    continuationAcquisition,
    continuationTail,
    backupContinuation,
    backupRefresh,
  } = evidence;
  if (
    !continuationAcquisition ||
    !continuationTail ||
    !backupContinuation ||
    backupRefresh?.state !== "installed" ||
    canonicalJson(backupContinuation) !==
      canonicalJson(continuationTail.record.evidence)
  )
    return invalid();

  const { observedOwner } = continuationAcquisition;
  const lease = observeSelectedLoadLease(observedOwner.expiresAtEpochMs);
  if (lease.observedAtEpochMs < continuationTail.record.startedAtEpochMs)
    return invalid();
  const observedJournalSha256 = sha256(evidence.journal);
  const observedInventorySha256 = sha256(
    canonicalJson(evidence.continuationEntries)
  );
  const report = {
    status: "third-load-backup-continuation-acquired" as const,
    runId: gap.runId,
    generation: gap.generation,
    ledgerRevision: gap.ledgerRevision,
    continuationSha256: sha256(continuation),
    priorJournalSha256: backupContinuation.observedJournalSha256,
    observedJournalSha256,
    observedInventorySha256,
    snapshotSha256: backupContinuation.snapshotSha256,
    snapshotSize: backupContinuation.snapshotSize,
    fence: observedOwner.fence,
    lease,
    activationAllowed: false as const,
    captureAllowed: false as const,
    loadAllowed: false as const,
    freezeAllowed: false as const,
  };
  return {
    evidence,
    report,
    predecessorDeadlineEpochMs: continuationTail.record.deadlineEpochMs,
    nextFenceEvidence: {
      observedJournalSha256,
      observedInventorySha256,
      previousOwner: observedOwner,
    },
  };
}

/** Admit a signed successor from the current acquired parent and its installed snapshot. */
export function readThirdSelectedLoadBackupNextFenceExecutionEvidence(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  continuation: Buffer,
  nextFence: Buffer,
  resumeIntent?: Buffer,
  successor?: Buffer
) {
  const acquired = readThirdSelectedLoadBackupContinuationAcquiredEvidence(
    input,
    executionBaseline,
    continuation,
    resumeIntent,
    successor,
    nextFence
  );
  const { evidence } = acquired;
  if (!evidence.nextFenceTail || evidence.backupRefresh?.state !== "installed")
    return invalid();
  const now = Date.now();
  if (
    acquired.report.lease.status === "active" ||
    now < acquired.predecessorDeadlineEpochMs
  )
    throw Error("THIRD_SELECTED_LOAD_BACKUP_CONTINUATION_LEASE_NOT_EXPIRED");
  assertThirdSelectedLoadBackupNextFenceCurrent(
    evidence.nextFenceTail.record,
    acquired.nextFenceEvidence,
    now
  );
  return {
    ...evidence,
    backupRefresh: evidence.backupRefresh,
    nextFenceTail: evidence.nextFenceTail,
    nextFenceEvidence: acquired.nextFenceEvidence,
  };
}

export function inspectThirdSelectedLoadBackupContinuationAcquired(
  input: RecoveryGmailThirdSelectedLoadFrameInput,
  executionBaseline: Buffer,
  continuation: Buffer,
  resumeIntent?: Buffer,
  successor?: Buffer
) {
  return readThirdSelectedLoadBackupContinuationAcquiredEvidence(
    input,
    executionBaseline,
    continuation,
    resumeIntent,
    successor
  ).report;
}
