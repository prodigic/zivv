import { proveSelectedLoadRunDelta } from "./recovery-gmail-selected-journal-delta.js";
import { reconstructSelectedLoadAcquiredIntentJournal } from "./recovery-gmail-selected-acquired-intent-journal.js";
import type { SelectedLoadCompletionIntent } from "./recovery-gmail-selected-load-completion-intent.js";
import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import { nextSelectedLoadGapInventory } from "./recovery-gmail-selected-load-next-gap.js";
import type { readInstalledThirdSelectedLoadResumeIntent } from "./recovery-gmail-selected-load-third-resume-intent.js";
import type { readInstalledThirdSelectedLoadRetrySuccessor } from "./recovery-gmail-selected-load-third-successor-tail.js";
import type { readThirdSelectedLoadPlanFromHistory } from "./recovery-gmail-selected-load-third-start.js";
import { reconstructSelectedLoadResumeJournal } from "./recovery-gmail-selected-resume-journal.js";
import {
  canonicalJson,
  ledgerDigest,
  type readCanonicalSqliteLedgerReadOnly,
} from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import { validateWeeklyJournalRecoverySnapshot } from "./weekly-run-journal.js";
import { parseWeeklyRunState } from "./weekly-run-state.js";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_RESUMED_COMPLETION");
}

/** Reconstruct and verify the original committed gap behind a released retry. */
export function proveThirdSelectedLoadResumeCompletion(input: {
  saved: NonNullable<
    ReturnType<typeof readInstalledThirdSelectedLoadResumeIntent>
  >;
  successor?: NonNullable<
    ReturnType<typeof readInstalledThirdSelectedLoadRetrySuccessor>
  >;
  start: ReturnType<typeof readThirdSelectedLoadPlanFromHistory>;
  executionBaseline: Buffer;
  completion: Pick<SelectedLoadCompletionIntent, "owner">;
  releasedJournal: Buffer;
  catalog: ReturnType<typeof readCanonicalSqliteLedgerReadOnly>;
  commitTime: number;
  reportPath: string;
  report: Buffer;
}) {
  const { saved, start, completion, catalog, successor } = input;
  const { baseline, effective } = start;
  const { plan, proof, raw } = effective;
  const { intent } = saved;
  const latest = successor?.intent ?? intent;
  const backup = baseline.entries.find(
    ({ path }) => path === selectedLoadBackupPath
  );
  const priorOwner = validateWeeklyJournalRecoverySnapshot(
    effective.journal
  ).ownership.find(({ scope }) => scope === "prodigic/zivv/production");
  if (
    catalog.generation !== intent.generation ||
    intent.runId !== baseline.runId ||
    intent.admissionSha256 !== baseline.admissionSha256 ||
    intent.executionBaselineSha256 !== sha256(input.executionBaseline) ||
    intent.completedPrefixSha256 !== baseline.completedPrefixSha256 ||
    intent.ledgerRevision !== ledgerDigest(catalog.ledger) ||
    intent.reportSha256 !== plan.receipt.reportSha256 ||
    priorOwner?.expiresAtEpochMs !== 0 ||
    input.commitTime < baseline.startedAtEpochMs ||
    input.commitTime >= intent.previousOwner.expiresAtEpochMs ||
    intent.startedAtEpochMs > Date.now() ||
    latest.startedAtEpochMs > Date.now() ||
    completion.owner.owner !== latest.owner ||
    completion.owner.fence !== latest.fence ||
    completion.owner.expiresAtEpochMs <= latest.startedAtEpochMs ||
    completion.owner.expiresAtEpochMs > latest.deadlineEpochMs ||
    backup?.kind !== "file" ||
    backup.sha256 !== intent.backupSha256 ||
    backup.size !== intent.backupSize
  )
    return invalid();

  // The historical start proof already bound these inherited bytes to the
  // signed second-load history. The working backup now contains generation four.
  const previousInventory = nextSelectedLoadGapInventory({
    entries: baseline.entries,
    loadPath: "recovery-gmail-load/" + baseline.runId,
    executionBytes: input.executionBaseline,
    backupSha256: backup.sha256,
    backupSize: backup.size,
    reportPath: input.reportPath,
    report: input.report,
  });
  if (sha256(canonicalJson(previousInventory)) !== intent.inventorySha256)
    return invalid();
  const originalEntry = {
    path: saved.path,
    kind: "file" as const,
    size: saved.bytes.length,
    sha256: sha256(saved.bytes),
  };
  const originalStage = { path: saved.stage, kind: "directory" as const };
  if (
    successor &&
    sha256(
      canonicalJson(
        [...previousInventory, originalEntry, originalStage].sort((a, b) =>
          a.path < b.path ? -1 : a.path > b.path ? 1 : 0
        )
      )
    ) !== successor.intent.observedInventorySha256
  )
    return invalid();
  const rewoundJournal = reconstructSelectedLoadResumeJournal({
    completedJournal: input.releasedJournal,
    intent: successor
      ? {
          ...successor.intent,
          journalSha256: successor.intent.observedJournalSha256,
        }
      : intent,
    runId: baseline.runId,
  });
  const previousJournal = successor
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
    observedLedger: catalog.ledger,
    catalogDisposition: "committed",
  });
  const previous = validateWeeklyJournalRecoverySnapshot(previousJournal);
  const selected = previous.runState.find(({ id }) => id === baseline.runId);
  const load = selected
    ? parseWeeklyRunState(JSON.parse(selected.payload)).stages.find(
        ({ stage }) => stage === "load"
      )
    : undefined;
  if (
    delta.status !== "committed" ||
    load?.status !== "running" ||
    load.attempt !== 1 ||
    previous.stageArtifacts.some(
      ({ runId, stage }) => runId === baseline.runId && stage === "load"
    )
  )
    return invalid();

  const successorSha256 = sha256(successor?.bytes ?? saved.bytes);
  return {
    successor: {
      previousOwner: intent.previousOwner,
      count: successor ? 2 : 1,
      deadlineEpochMs: latest.deadlineEpochMs,
    },
    successorSha256,
    addedEntries: [
      originalEntry,
      originalStage,
      ...(successor
        ? [
            {
              path: successor.path,
              kind: "file" as const,
              size: successor.bytes.length,
              sha256: successorSha256,
            },
            { path: successor.stage, kind: "directory" as const },
          ]
        : []),
    ],
  };
}
