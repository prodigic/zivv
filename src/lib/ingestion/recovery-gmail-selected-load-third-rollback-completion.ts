import { reconstructSelectedLoadAcquiredIntentJournal } from "./recovery-gmail-selected-acquired-intent-journal.js";
import type { ThirdSelectedLoadRollbackNextFence } from "./recovery-gmail-selected-load-third-rollback-next-fence.js";
import { proveSelectedLoadRunDelta } from "./recovery-gmail-selected-journal-delta.js";
import type { SelectedLoadCompletionIntent } from "./recovery-gmail-selected-load-completion-intent.js";
import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import { nextSelectedLoadGapInventory } from "./recovery-gmail-selected-load-next-gap.js";
import {
  thirdSelectedLoadRollbackGap,
  type ThirdSelectedLoadRollbackIntent,
} from "./recovery-gmail-selected-load-third-resume-intent.js";
import type { readThirdSelectedLoadPlanFromHistory } from "./recovery-gmail-selected-load-third-start.js";
import { reconstructSelectedLoadResumeJournal } from "./recovery-gmail-selected-resume-journal.js";
import { canonicalJson, ledgerDigest } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import { validateWeeklyJournalRecoverySnapshot } from "./weekly-run-journal.js";
import { parseWeeklyRunState } from "./weekly-run-state.js";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_ROLLBACK_COMPLETION");
}

/** Prove the authenticated rollback gap behind one completed retry. */
export function proveThirdSelectedLoadRollbackCompletion(input: {
  rollback: {
    path: string;
    stage: string;
    bytes: Buffer;
    intent: ThirdSelectedLoadRollbackIntent;
  };
  nextFence?: {
    path: string;
    stage: string;
    bytes: Buffer;
    record: ThirdSelectedLoadRollbackNextFence;
  };
  start: ReturnType<typeof readThirdSelectedLoadPlanFromHistory>;
  executionBaseline: Buffer;
  completion: Pick<SelectedLoadCompletionIntent, "owner">;
  releasedJournal: Buffer;
  commitTime: number;
  reportPath: string;
  report: Buffer;
}) {
  const { rollback, nextFence, start, completion } = input;
  const { baseline, effective } = start;
  const { plan, proof, raw } = effective;
  const { intent } = rollback;
  const latest = nextFence?.record ?? intent;
  const backup = baseline.entries.find(
    ({ path }) => path === selectedLoadBackupPath
  );
  const priorOwner = validateWeeklyJournalRecoverySnapshot(
    effective.journal
  ).ownership.find(({ scope }) => scope === "prodigic/zivv/production");
  if (
    effective.catalog.generation !== 3 ||
    intent.generation !== 3 ||
    intent.runId !== baseline.runId ||
    intent.admissionSha256 !== baseline.admissionSha256 ||
    intent.executionBaselineSha256 !== sha256(input.executionBaseline) ||
    intent.completedPrefixSha256 !== baseline.completedPrefixSha256 ||
    intent.ledgerRevision !== ledgerDigest(effective.catalog.ledger) ||
    intent.reportSha256 !== plan.receipt.reportSha256 ||
    priorOwner?.expiresAtEpochMs !== 0 ||
    intent.startedAtEpochMs > Date.now() ||
    latest.startedAtEpochMs > Date.now() ||
    (nextFence &&
      (nextFence.record.rollbackSha256 !== sha256(rollback.bytes) ||
        nextFence.record.runId !== intent.runId)) ||
    input.commitTime < latest.startedAtEpochMs ||
    input.commitTime >= completion.owner.expiresAtEpochMs ||
    completion.owner.scope !== intent.previousOwner.scope ||
    completion.owner.owner !== latest.owner ||
    completion.owner.fence !== latest.fence ||
    completion.owner.expiresAtEpochMs <= latest.startedAtEpochMs ||
    completion.owner.expiresAtEpochMs > latest.deadlineEpochMs ||
    backup?.kind !== "file" ||
    backup.sha256 !== intent.backupSha256 ||
    backup.size !== intent.backupSize
  )
    return invalid();

  const rewoundJournal = reconstructSelectedLoadResumeJournal({
    completedJournal: input.releasedJournal,
    intent: nextFence
      ? {
          ...nextFence.record,
          previousOwner: nextFence.record.evidence.previousOwner,
          journalSha256: nextFence.record.evidence.observedJournalSha256,
        }
      : intent,
    runId: baseline.runId,
  });
  const previousJournal = nextFence
    ? reconstructSelectedLoadAcquiredIntentJournal({
        observedJournal: rewoundJournal,
        intent,
      }).previousJournal
    : rewoundJournal;
  const delta = proveSelectedLoadRunDelta({
    priorJournal: effective.journal,
    observedJournal: previousJournal,
    startedAtEpochMs: baseline.startedAtEpochMs,
    admissionSha256: baseline.admissionSha256,
    plan,
    source: proof.source,
    runId: baseline.runId,
    raw,
    observedLedger: effective.catalog.ledger,
    catalogDisposition: "unchanged",
  });
  const previous = validateWeeklyJournalRecoverySnapshot(previousJournal);
  const selected = previous.runState.find(({ id }) => id === baseline.runId);
  const load = selected
    ? parseWeeklyRunState(JSON.parse(selected.payload)).stages.find(
        ({ stage }) => stage === "load"
      )
    : undefined;
  if (
    delta.status !== "unchanged" ||
    load?.status !== "running" ||
    load.attempt !== 1 ||
    previous.stageArtifacts.some(
      ({ runId, stage }) => runId === baseline.runId && stage === "load"
    )
  )
    return invalid();
  const previousInventory = nextSelectedLoadGapInventory({
    entries: baseline.entries,
    loadPath: "recovery-gmail-load/" + baseline.runId,
    executionBytes: input.executionBaseline,
    backupSha256: backup.sha256,
    backupSize: backup.size,
    reportPath: input.reportPath,
    report: input.report,
  });
  const rollbackEntry = {
    path: rollback.path,
    kind: "file" as const,
    size: rollback.bytes.length,
    sha256: sha256(rollback.bytes),
  };
  const rollbackStage = { path: rollback.stage, kind: "directory" as const };
  if (
    nextFence &&
    sha256(
      canonicalJson(
        [...previousInventory, rollbackEntry, rollbackStage].sort((a, b) =>
          a.path < b.path ? -1 : a.path > b.path ? 1 : 0
        )
      )
    ) !== nextFence.record.evidence.observedInventorySha256
  )
    return invalid();
  const gap = {
    runId: baseline.runId,
    admissionSha256: baseline.admissionSha256,
    executionBaselineSha256: sha256(input.executionBaseline),
    completedPrefixSha256: baseline.completedPrefixSha256,
    journalSha256: sha256(previousJournal),
    inventorySha256: sha256(canonicalJson(previousInventory)),
    ledgerRevision: ledgerDigest(effective.catalog.ledger),
    generation: 3,
    backupSha256: backup.sha256,
    backupSize: backup.size,
    reportSha256: plan.receipt.reportSha256,
    previousOwner: intent.previousOwner,
  };
  if (
    canonicalJson(gap) !== canonicalJson(thirdSelectedLoadRollbackGap(intent))
  )
    return invalid();
  return {
    successor: {
      previousOwner: intent.previousOwner,
      count: nextFence ? 2 : 1,
      deadlineEpochMs: latest.deadlineEpochMs,
    },
    successorSha256: sha256(nextFence?.bytes ?? rollback.bytes),
    addedEntries: [
      rollbackEntry,
      rollbackStage,
      ...(nextFence
        ? [
            {
              path: nextFence.path,
              kind: "file" as const,
              size: nextFence.bytes.length,
              sha256: sha256(nextFence.bytes),
            },
            { path: nextFence.stage, kind: "directory" as const },
          ]
        : []),
    ],
  };
}
