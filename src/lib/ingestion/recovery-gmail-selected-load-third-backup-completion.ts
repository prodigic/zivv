import { reconstructSelectedLoadAcquiredIntentJournal } from "./recovery-gmail-selected-acquired-intent-journal.js";
import { proveSelectedLoadRunDelta } from "./recovery-gmail-selected-journal-delta.js";
import type { SelectedLoadCompletionIntent } from "./recovery-gmail-selected-load-completion-intent.js";
import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import { nextSelectedLoadGapInventory } from "./recovery-gmail-selected-load-next-gap.js";
import type { readInstalledThirdSelectedLoadBackupNextFence } from "./recovery-gmail-selected-load-third-backup-next-fence-tail.js";
import type { readInstalledThirdSelectedLoadBackupContinuation } from "./recovery-gmail-selected-load-third-backup-tail.js";
import {
  thirdSelectedLoadResumeGap,
  type readInstalledThirdSelectedLoadResumeIntent,
} from "./recovery-gmail-selected-load-third-resume-intent.js";
import type { readInstalledThirdSelectedLoadRetrySuccessor } from "./recovery-gmail-selected-load-third-successor-tail.js";
import type { readThirdSelectedLoadPlanFromHistory } from "./recovery-gmail-selected-load-third-start.js";
import { reconstructSelectedLoadResumeJournal } from "./recovery-gmail-selected-resume-journal.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";
import {
  canonicalJson,
  ledgerDigest,
  type readCanonicalSqliteLedgerReadOnly,
} from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import { validateWeeklyJournalRecoverySnapshot } from "./weekly-run-journal.js";
import { parseWeeklyRunState } from "./weekly-run-state.js";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_BACKUP_COMPLETION");
}

/** Verify the original committed gap and exact snapshot behind the released continuation. */
export function proveThirdSelectedLoadBackupContinuationCompletion(input: {
  continuation: NonNullable<
    ReturnType<typeof readInstalledThirdSelectedLoadBackupContinuation>
  >;
  nextFence?: ReturnType<typeof readInstalledThirdSelectedLoadBackupNextFence>;
  saved?: ReturnType<typeof readInstalledThirdSelectedLoadResumeIntent>;
  successor?: ReturnType<typeof readInstalledThirdSelectedLoadRetrySuccessor>;
  start: ReturnType<typeof readThirdSelectedLoadPlanFromHistory>;
  executionBaseline: Buffer;
  completion: Pick<SelectedLoadCompletionIntent, "owner">;
  releasedJournal: Buffer;
  catalog: ReturnType<typeof readCanonicalSqliteLedgerReadOnly>;
  commitTime: number;
  snapshot: Buffer;
  reportPath: string;
  report: Buffer;
}) {
  const { continuation, nextFence, completion, saved, successor, start } =
    input;
  const { baseline, effective } = start;
  const { plan, proof, raw } = effective;
  const { record } = continuation;
  const { evidence } = record;
  const inherited = baseline.entries.find(
    ({ path }) => path === selectedLoadBackupPath
  );
  const parent = successor?.intent ?? saved?.intent;
  const finalOwner = nextFence?.record ?? record;
  if (
    evidence.runId !== baseline.runId ||
    inherited?.kind !== "file" ||
    evidence.resumeIntentSha256 !== (saved ? sha256(saved.bytes) : null) ||
    evidence.successorSha256 !== (successor ? sha256(successor.bytes) : null) ||
    evidence.priorDeadlineEpochMs !==
      (parent?.deadlineEpochMs ?? baseline.startedAtEpochMs + 180_000) ||
    (parent &&
      (evidence.previousOwner.owner !== parent.owner ||
        evidence.previousOwner.fence !== parent.fence ||
        (evidence.previousOwner.expiresAtEpochMs !== 0 &&
          evidence.previousOwner.expiresAtEpochMs <=
            parent.startedAtEpochMs))) ||
    finalOwner.startedAtEpochMs > Date.now() ||
    completion.owner.owner !== finalOwner.owner ||
    completion.owner.fence !== finalOwner.fence ||
    completion.owner.expiresAtEpochMs <= finalOwner.startedAtEpochMs ||
    completion.owner.expiresAtEpochMs > finalOwner.deadlineEpochMs ||
    input.snapshot.length !== evidence.snapshotSize ||
    sha256(input.snapshot) !== evidence.snapshotSha256
  )
    return invalid();

  const completedPredecessor = reconstructSelectedLoadResumeJournal({
    completedJournal: input.releasedJournal,
    intent: {
      owner: finalOwner.owner,
      fence: finalOwner.fence,
      previousOwner:
        nextFence?.record.evidence.previousOwner ?? evidence.previousOwner,
      journalSha256:
        nextFence?.record.evidence.observedJournalSha256 ??
        evidence.observedJournalSha256,
    },
    runId: baseline.runId,
  });
  const priorJournal = nextFence
    ? reconstructSelectedLoadAcquiredIntentJournal({
        observedJournal: completedPredecessor,
        intent: {
          ...record,
          previousOwner: evidence.previousOwner,
          journalSha256: evidence.observedJournalSha256,
        },
      }).previousJournal
    : completedPredecessor;
  const retryJournal = successor
    ? reconstructSelectedLoadAcquiredIntentJournal({
        observedJournal: priorJournal,
        intent: {
          ...successor.intent,
          journalSha256: successor.intent.observedJournalSha256,
        },
      }).previousJournal
    : priorJournal;
  const originalJournal = saved
    ? reconstructSelectedLoadAcquiredIntentJournal({
        observedJournal: retryJournal,
        intent: saved.intent,
      }).previousJournal
    : retryJournal;

  const original = validateWeeklyJournalRecoverySnapshot(originalJournal);
  const originalOwner = original.ownership.find(
    ({ scope }) => scope === "prodigic/zivv/production"
  );
  const beforeRun = original.runState.find(({ id }) => id === baseline.runId);
  const beforeLoad = beforeRun
    ? parseWeeklyRunState(JSON.parse(beforeRun.payload)).stages.find(
        ({ stage }) => stage === "load"
      )
    : undefined;
  const delta = proveSelectedLoadRunDelta({
    priorJournal: effective.journal,
    observedJournal: originalJournal,
    startedAtEpochMs: baseline.startedAtEpochMs,
    admissionSha256: baseline.admissionSha256,
    plan,
    source: proof.source,
    runId: baseline.runId,
    raw,
    observedLedger: input.catalog.ledger,
    catalogDisposition: "committed",
  });
  if (
    !originalOwner ||
    input.commitTime < baseline.startedAtEpochMs ||
    input.commitTime >= originalOwner.expiresAtEpochMs ||
    delta.status !== "committed" ||
    beforeLoad?.status !== "running" ||
    beforeLoad.attempt !== 1 ||
    original.stageArtifacts.some(
      ({ runId, stage }) => runId === baseline.runId && stage === "load"
    )
  )
    return invalid();

  const originalInventory = nextSelectedLoadGapInventory({
    entries: baseline.entries,
    loadPath: "recovery-gmail-load/" + baseline.runId,
    executionBytes: input.executionBaseline,
    backupSha256: inherited.sha256,
    backupSize: inherited.size,
    reportPath: input.reportPath,
    report: input.report,
  });
  const gap = {
    runId: baseline.runId,
    generation: input.catalog.generation,
    ledgerRevision: ledgerDigest(input.catalog.ledger),
    admissionSha256: baseline.admissionSha256,
    executionBaselineSha256: sha256(input.executionBaseline),
    completedPrefixSha256: baseline.completedPrefixSha256,
    journalSha256: delta.journalSha256,
    inventorySha256: sha256(canonicalJson(originalInventory)),
    backupSha256: inherited.sha256,
    reportSha256: plan.receipt.reportSha256,
    backupSize: inherited.size,
    previousOwner: originalOwner,
  };
  if (
    sha256(canonicalJson(gap)) !== evidence.gapSha256 ||
    (saved &&
      canonicalJson(thirdSelectedLoadResumeGap(saved.intent)) !==
        canonicalJson(gap))
  )
    return invalid();

  const tailEntries = (tail: {
    path: string;
    stage: string;
    bytes: Buffer;
  }): RecoveryRuntimeEntry[] => [
    {
      path: tail.path,
      kind: "file",
      size: tail.bytes.length,
      sha256: sha256(tail.bytes),
    },
    { path: tail.stage, kind: "directory" },
  ];
  const sorted = (entries: RecoveryRuntimeEntry[]) =>
    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const firstRetry = [
    ...originalInventory,
    ...(saved ? tailEntries(saved) : []),
  ];
  if (
    successor &&
    sha256(canonicalJson(sorted(firstRetry))) !==
      successor.intent.observedInventorySha256
  )
    return invalid();
  const priorSnapshot: RecoveryRuntimeEntry = {
    path: evidence.stagedBackupPath ?? selectedLoadBackupPath,
    kind: "file",
    size: evidence.snapshotSize,
    sha256: evidence.snapshotSha256,
  };
  const continuableInventory = sorted([
    ...(evidence.backupState === "installed"
      ? firstRetry.filter(({ path }) => path !== selectedLoadBackupPath)
      : firstRetry),
    ...(successor ? tailEntries(successor) : []),
    priorSnapshot,
  ]);
  if (
    sha256(canonicalJson(continuableInventory)) !==
    evidence.observedInventorySha256
  )
    return invalid();
  if (nextFence) {
    const installedInventory = sorted([
      ...continuableInventory.filter(
        ({ path }) =>
          path !== selectedLoadBackupPath && path !== evidence.stagedBackupPath
      ),
      { ...priorSnapshot, path: selectedLoadBackupPath },
      ...tailEntries(continuation),
    ]);
    if (
      sha256(canonicalJson(installedInventory)) !==
      nextFence.record.evidence.observedInventorySha256
    )
      return invalid();
  }
  return {
    successor: {
      previousOwner: originalOwner,
      count: (successor ? 3 : saved ? 2 : 1) + (nextFence ? 1 : 0),
      deadlineEpochMs: finalOwner.deadlineEpochMs,
    },
    successorSha256: sha256(nextFence?.bytes ?? continuation.bytes),
    addedEntries: [
      ...(saved ? tailEntries(saved) : []),
      ...(successor ? tailEntries(successor) : []),
      ...tailEntries(continuation),
      ...(nextFence ? tailEntries(nextFence) : []),
    ],
  };
}
