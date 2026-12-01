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
  start: ReturnType<typeof readThirdSelectedLoadPlanFromHistory>;
  executionBaseline: Buffer;
  completion: Pick<SelectedLoadCompletionIntent, "owner">;
  releasedJournal: Buffer;
  commitTime: number;
  reportPath: string;
  report: Buffer;
}) {
  const { rollback, start, completion } = input;
  const { baseline, effective } = start;
  const { plan, proof, raw } = effective;
  const { intent } = rollback;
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
    input.commitTime < intent.startedAtEpochMs ||
    input.commitTime >= completion.owner.expiresAtEpochMs ||
    completion.owner.scope !== intent.previousOwner.scope ||
    completion.owner.owner !== intent.owner ||
    completion.owner.fence !== intent.fence ||
    completion.owner.expiresAtEpochMs <= intent.startedAtEpochMs ||
    completion.owner.expiresAtEpochMs > intent.deadlineEpochMs ||
    backup?.kind !== "file" ||
    backup.sha256 !== intent.backupSha256 ||
    backup.size !== intent.backupSize
  )
    return invalid();

  const previousJournal = reconstructSelectedLoadResumeJournal({
    completedJournal: input.releasedJournal,
    intent,
    runId: baseline.runId,
  });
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
      count: 1,
      deadlineEpochMs: intent.deadlineEpochMs,
    },
    successorSha256: sha256(rollback.bytes),
    addedEntries: [
      {
        path: rollback.path,
        kind: "file" as const,
        size: rollback.bytes.length,
        sha256: sha256(rollback.bytes),
      },
      { path: rollback.stage, kind: "directory" as const },
    ],
  };
}
