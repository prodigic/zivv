#!/usr/bin/env node
import {
  selectedLoadRefusalDetail,
  selectedLoadRefusalCode,
} from "../dist/lib/ingestion/selected-load-refusal.js";

import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  captureOperatorRecoveryCheckpoint,
  decryptOperatorRecovery,
  encryptOperatorRecovery,
  stageOperatorRecovery,
  retireAndCaptureOperatorRecovery,
  verifyOperatorRetirementEvidence,
} from "../dist/lib/ingestion/operator-recovery.js";
import { inspectOperatorRecoveryLocations } from "../dist/lib/ingestion/operator-recovery-location.js";
import {
  prepareOperatorRecoveryRuntime,
  verifyPreparedOperatorRuntime,
} from "../dist/lib/ingestion/recovery-runtime.js";
import { resumeOperatorRecoveryImport } from "../dist/lib/ingestion/recovery-import-admission.js";
import { resumeOperatorRecoveryCandidate } from "../dist/lib/ingestion/recovery-candidate-admission.js";
import { resumeOperatorRecoveryFrozen } from "../dist/lib/ingestion/recovery-frozen-admission.js";
import { resumeOperatorRecoveryDispatch } from "../dist/lib/ingestion/recovery-dispatch-admission.js";
import { resumeOperatorRecoveryVerified } from "../dist/lib/ingestion/recovery-verified-admission.js";
import { recaptureOperatorRecoveryFrozenResult } from "../dist/lib/ingestion/recovery-result-recapture.js";
import {
  loadBackupKey,
  inspectRecoveryInstalledFile,
  installRecoveryIntent,
  secureOperatorDirectory,
} from "../dist/lib/ingestion/encrypted-backup.js";
import { projectLedgerLocation } from "../dist/lib/ingestion/store-location.js";
import {
  resolveDetachedRecoveryIntentOutput as selectedLoadAdmissionOutput,
  resolvePrivateCandidateDirectory,
} from "../dist/lib/ingestion/private-artifacts.js";

function privateInput(path, limit) {
  const absolute = resolve(path);
  resolvePrivateCandidateDirectory(dirname(absolute));
  const stat = lstatSync(absolute);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1 ||
    stat.size > limit
  )
    throw Error("UNSAFE_RECOVERY_INPUT");
  return readFileSync(absolute);
}

const thirdSelectedLoadStartCommands = [
  "prepare-third-selected-load-start",
  "install-third-selected-load-start",
  "execute-third-selected-load",
  "inspect-third-selected-load-completion",
  "recover-third-selected-load-completion",
  "inspect-third-selected-load-interruption",
  "inspect-third-selected-load-rollback",
  "prepare-third-selected-load-rollback",
  "resume-third-selected-load-rollback",
  "inspect-third-selected-load-rollback-acquired",
  "inspect-third-selected-load-rollback-committed",
  "prepare-third-selected-load-committed-rollback-continuation",
  "resume-third-selected-load-committed-rollback-continuation",
  "prepare-third-selected-load-rollback-next-fence",
  "resume-third-selected-load-rollback-next-fence",
  "inspect-third-selected-load-acquired-retry",
  "inspect-third-selected-load-backup-interruption",
  "prepare-third-selected-load-backup-continuation",
  "resume-third-selected-load-backup-continuation",
  "inspect-third-selected-load-backup-continuation-acquired",
  "prepare-third-selected-load-backup-next-fence",
  "resume-third-selected-load-backup-next-fence",
  "prepare-third-selected-load-retry-successor",
  "resume-third-selected-load-retry-successor",
  "prepare-third-selected-load-resume",
  "resume-third-selected-load",
];

const thirdSelectedLoadCommands = [
  ...thirdSelectedLoadStartCommands,
  "inspect-third-selected-load",
  "prepare-third-selected-load",
  "install-third-selected-load",
];

const nextSelectedLoadCommands = [
  ...thirdSelectedLoadCommands,
  "inspect-next-selected-load",
  "prepare-next-selected-load",
  "install-next-selected-load",
  "execute-next-selected-load",
  "resume-next-selected-load",
  "inspect-composed-gmail-obligations",
];

const selectedLoadCommands = [
  ...nextSelectedLoadCommands,
  "inspect-selected-load",
  "install-selected-load",
  "execute-selected-load",
  "resume-selected-load",
  "inspect-selected-load-interruption",
];

async function readSelectedLoadSelector(selectorFile) {
  const { copyRecoveryGmailSelectedReceiptSelector } =
    await import("../dist/lib/ingestion/recovery-gmail-capture-admission-proof.js");
  const { canonicalJson } =
    await import("../dist/lib/ingestion/sqlite-store.js");
  const bytes = privateInput(selectorFile, 16 * 1024);
  let selector;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    selector = copyRecoveryGmailSelectedReceiptSelector(JSON.parse(text));
    const canonical = canonicalJson(selector);
    if (
      !bytes.equals(Buffer.from(canonical)) &&
      !bytes.equals(Buffer.from(canonical + "\n"))
    )
      throw Error("INVALID_RECOVERY_GMAIL_SELECTED_LOAD_SELECTOR");
  } catch {
    throw Error("INVALID_RECOVERY_GMAIL_SELECTED_LOAD_SELECTOR");
  }
  return selector;
}

function safeSelectedLoadError(error) {
  if (
    error instanceof Error &&
    error.message === "RECOVERY_GMAIL_SELECTED_LOAD_EXECUTION_FAILED" &&
    error.cause instanceof Error &&
    /^[A-Z][A-Z0-9_]{2,79}$/.test(error.cause.message)
  )
    return new Error(
      error.cause.message,
      error.cause.message === selectedLoadRefusalCode &&
        error.cause.cause instanceof Error &&
        selectedLoadRefusalDetail(error.cause.cause.message)
        ? { cause: new Error(error.cause.cause.message) }
        : undefined
    );
  return error;
}

async function saveSelectedLoadAdmission(
  output,
  create,
  verify,
  mismatch,
  limit = 64 * 1024
) {
  const { target, stage } = output;
  const { sha256 } = await import("../dist/lib/ingestion/steve-preflight.js");
  const saved = inspectRecoveryInstalledFile(target, stage, limit);
  const bytes = saved.target?.bytes ?? saved.candidate?.bytes ?? create();
  const record = verify(bytes);
  installRecoveryIntent(target, bytes, stage);
  const observed = inspectRecoveryInstalledFile(target, stage, limit);
  if (!observed.target?.bytes.equals(bytes) || observed.candidate)
    throw Error(mismatch);
  return { record, admissionSha256: sha256(bytes) };
}

async function prepareThirdSelectedLoadRollback(
  input,
  executionBaseline,
  requested
) {
  const { readThirdSelectedLoadRollbackEvidence } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
  const {
    maxThirdSelectedLoadResumeIntentBytes,
    signThirdSelectedLoadRollbackIntent,
    thirdSelectedLoadRollbackGap,
    verifyThirdSelectedLoadRollbackIntent,
  } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js");
  const { canonicalJson } =
    await import("../dist/lib/ingestion/sqlite-store.js");
  const { gap, lease } = readThirdSelectedLoadRollbackEvidence(
    input,
    executionBaseline
  );
  if (
    lease.status !== "expired" ||
    Date.now() <= gap.previousOwner.expiresAtEpochMs
  )
    throw Error("THIRD_SELECTED_LOAD_ROLLBACK_LEASE_NOT_EXPIRED");

  const output = selectedLoadAdmissionOutput(
    input.family.prior.destination,
    requested
  );
  const key = input.family.prior.recoveryKey;
  const { record, admissionSha256: rollbackIntentSha256 } =
    await saveSelectedLoadAdmission(
      output,
      () => signThirdSelectedLoadRollbackIntent(gap, Date.now(), key),
      (bytes) => {
        const intent = verifyThirdSelectedLoadRollbackIntent(bytes, key);
        const now = Date.now();
        if (
          canonicalJson(thirdSelectedLoadRollbackGap(intent)) !==
            canonicalJson(gap) ||
          now < intent.startedAtEpochMs ||
          now >= intent.deadlineEpochMs
        )
          throw Error("INVALID_THIRD_SELECTED_LOAD_ROLLBACK_INTENT");
        return intent;
      },
      "RECOVERY_GMAIL_THIRD_ROLLBACK_REPORT_MISMATCH",
      maxThirdSelectedLoadResumeIntentBytes
    );
  return {
    status: "third-load-rollback-prepared",
    runId: record.runId,
    generation: record.generation,
    rollbackIntentSha256,
    previousFence: record.previousOwner.fence,
    nextFence: record.fence,
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
    freezeAllowed: false,
  };
}

async function prepareThirdSelectedLoadCommittedRollbackContinuation(
  input,
  executionBaseline,
  rollback,
  nextFence,
  requested
) {
  const { readThirdSelectedLoadCommittedRollbackEvidence } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-rollback-committed.js");
  const {
    assertThirdSelectedLoadCommittedRollbackContinuationCurrent,
    maxThirdSelectedLoadCommittedRollbackContinuationBytes,
    signThirdSelectedLoadCommittedRollbackContinuation,
    verifyThirdSelectedLoadCommittedRollbackContinuation,
  } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-committed-rollback-continuation.js");
  const { continuationEvidence, predecessorDeadlineEpochMs, report } =
    readThirdSelectedLoadCommittedRollbackEvidence(
      input,
      executionBaseline,
      rollback,
      nextFence
    );
  const now = Date.now();
  if (
    report.lease.status !== "expired" ||
    now < predecessorDeadlineEpochMs ||
    now <= continuationEvidence.previousOwner.expiresAtEpochMs
  )
    throw Error("THIRD_COMMITTED_ROLLBACK_PREDECESSOR_NOT_EXPIRED");
  const output = selectedLoadAdmissionOutput(
    input.family.prior.destination,
    requested
  );
  const key = input.family.prior.recoveryKey;
  const { record, admissionSha256: continuationSha256 } =
    await saveSelectedLoadAdmission(
      output,
      () =>
        signThirdSelectedLoadCommittedRollbackContinuation(
          continuationEvidence,
          rollback,
          nextFence,
          Date.now(),
          key
        ),
      (bytes) => {
        const intent = verifyThirdSelectedLoadCommittedRollbackContinuation(
          bytes,
          rollback,
          nextFence,
          key
        );
        assertThirdSelectedLoadCommittedRollbackContinuationCurrent(
          intent,
          continuationEvidence,
          Date.now()
        );
        return intent;
      },
      "RECOVERY_GMAIL_THIRD_COMMITTED_ROLLBACK_CONTINUATION_MISMATCH",
      maxThirdSelectedLoadCommittedRollbackContinuationBytes
    );
  return {
    status: "third-load-committed-rollback-continuation-prepared",
    runId: record.runId,
    generation: report.generation,
    rollbackSha256: record.rollbackSha256,
    nextFenceSha256: record.nextFenceSha256,
    continuationSha256,
    previousFence: record.evidence.previousOwner.fence,
    nextFence: record.fence,
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
    freezeAllowed: false,
  };
}

async function prepareThirdSelectedLoadRollbackNextFence(
  input,
  executionBaseline,
  rollbackIntent,
  requested
) {
  const { readThirdSelectedLoadRollbackAcquiredEvidence } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
  const {
    assertThirdSelectedLoadRollbackNextFenceCurrent,
    maxThirdSelectedLoadRollbackNextFenceBytes,
    signThirdSelectedLoadRollbackNextFence,
    verifyThirdSelectedLoadRollbackNextFence,
  } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-rollback-next-fence.js");
  const { nextFenceEvidence, predecessorDeadlineEpochMs, report } =
    readThirdSelectedLoadRollbackAcquiredEvidence(
      input,
      executionBaseline,
      rollbackIntent
    );
  const now = Date.now();
  if (
    report.lease.status === "active" ||
    now < predecessorDeadlineEpochMs ||
    now <= nextFenceEvidence.previousOwner.expiresAtEpochMs
  )
    throw Error("THIRD_SELECTED_LOAD_ROLLBACK_PREDECESSOR_NOT_EXPIRED");

  const output = selectedLoadAdmissionOutput(
    input.family.prior.destination,
    requested
  );
  const key = input.family.prior.recoveryKey;
  const { record, admissionSha256: nextFenceSha256 } =
    await saveSelectedLoadAdmission(
      output,
      () =>
        signThirdSelectedLoadRollbackNextFence(
          nextFenceEvidence,
          rollbackIntent,
          Date.now(),
          key
        ),
      (bytes) => {
        const intent = verifyThirdSelectedLoadRollbackNextFence(
          bytes,
          rollbackIntent,
          key
        );
        assertThirdSelectedLoadRollbackNextFenceCurrent(
          intent,
          nextFenceEvidence,
          Date.now()
        );
        return intent;
      },
      "RECOVERY_GMAIL_THIRD_ROLLBACK_NEXT_FENCE_REPORT_MISMATCH",
      maxThirdSelectedLoadRollbackNextFenceBytes
    );
  return {
    status: "third-load-rollback-next-fence-prepared",
    runId: record.runId,
    generation: report.generation,
    rollbackSha256: record.rollbackSha256,
    nextFenceSha256,
    previousFence: record.evidence.previousOwner.fence,
    nextFence: record.fence,
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
    freezeAllowed: false,
  };
}

async function prepareThirdSelectedLoadBackupContinuation(
  input,
  executionBaseline,
  resumeIntent,
  successor,
  requested
) {
  const { readThirdSelectedLoadBackupInterruptionEvidence } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
  const {
    assertThirdSelectedLoadBackupContinuationCurrent,
    maxThirdSelectedLoadBackupContinuationBytes,
    signThirdSelectedLoadBackupContinuation,
    verifyThirdSelectedLoadBackupContinuation,
  } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-backup-continuation.js");
  const prior = input.family.prior;
  const output = selectedLoadAdmissionOutput(prior.destination, requested);
  const { backupContinuation: evidence } =
    readThirdSelectedLoadBackupInterruptionEvidence(
      input,
      executionBaseline,
      resumeIntent,
      successor
    );
  const now = Date.now();
  if (
    now < evidence.priorDeadlineEpochMs ||
    now <= evidence.previousOwner.expiresAtEpochMs
  )
    throw Error("THIRD_SELECTED_LOAD_BACKUP_LEASE_NOT_EXPIRED");
  const { record, admissionSha256: continuationSha256 } =
    await saveSelectedLoadAdmission(
      output,
      () =>
        signThirdSelectedLoadBackupContinuation(
          evidence,
          Date.now(),
          prior.recoveryKey
        ),
      (bytes) => {
        const continuation = verifyThirdSelectedLoadBackupContinuation(
          bytes,
          prior.recoveryKey
        );
        assertThirdSelectedLoadBackupContinuationCurrent(
          continuation,
          evidence,
          Date.now()
        );
        return continuation;
      },
      "RECOVERY_GMAIL_THIRD_BACKUP_CONTINUATION_REPORT_MISMATCH",
      maxThirdSelectedLoadBackupContinuationBytes
    );
  return {
    status: "third-load-backup-continuation-prepared",
    runId: record.evidence.runId,
    generation: 4,
    continuationSha256,
    backupState: record.evidence.backupState,
    snapshotSha256: record.evidence.snapshotSha256,
    previousFence: record.evidence.previousOwner.fence,
    continuationFence: record.fence,
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
    freezeAllowed: false,
  };
}

async function prepareThirdSelectedLoadBackupNextFence(
  input,
  executionBaseline,
  continuation,
  resumeIntent,
  successor,
  requested
) {
  const { readThirdSelectedLoadBackupContinuationAcquiredEvidence } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
  const {
    assertThirdSelectedLoadBackupNextFenceCurrent,
    maxThirdSelectedLoadBackupNextFenceBytes,
    signThirdSelectedLoadBackupNextFence,
    verifyThirdSelectedLoadBackupNextFence,
  } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-backup-next-fence.js");
  const { recoveryKey, destination } = input.family.prior;
  const output = selectedLoadAdmissionOutput(destination, requested);
  const { nextFenceEvidence, predecessorDeadlineEpochMs } =
    readThirdSelectedLoadBackupContinuationAcquiredEvidence(
      input,
      executionBaseline,
      continuation,
      resumeIntent,
      successor
    );
  const now = Date.now();
  if (
    now < predecessorDeadlineEpochMs ||
    now <= nextFenceEvidence.previousOwner.expiresAtEpochMs
  )
    throw Error("THIRD_SELECTED_LOAD_BACKUP_CONTINUATION_NOT_EXPIRED");
  const { record, admissionSha256 } = await saveSelectedLoadAdmission(
    output,
    () =>
      signThirdSelectedLoadBackupNextFence(
        nextFenceEvidence,
        continuation,
        Date.now(),
        recoveryKey
      ),
    (bytes) => {
      const parsed = verifyThirdSelectedLoadBackupNextFence(
        bytes,
        continuation,
        recoveryKey
      );
      assertThirdSelectedLoadBackupNextFenceCurrent(
        parsed,
        nextFenceEvidence,
        Date.now()
      );
      return parsed;
    },
    "RECOVERY_GMAIL_THIRD_BACKUP_NEXT_FENCE_REPORT_MISMATCH",
    maxThirdSelectedLoadBackupNextFenceBytes
  );
  return {
    status: "third-load-backup-next-fence-prepared",
    runId: record.runId,
    generation: 4,
    continuationSha256: record.continuationSha256,
    nextFenceSha256: admissionSha256,
    previousFence: record.evidence.previousOwner.fence,
    nextFence: record.fence,
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
    freezeAllowed: false,
  };
}

async function prepareThirdSelectedLoadRetrySuccessor(
  input,
  executionBaseline,
  resumeIntent,
  requested
) {
  const { readThirdSelectedLoadAcquiredRetryEvidence } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
  const { verifyThirdSelectedLoadResumeIntent } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js");
  const {
    assertThirdSelectedLoadRetrySuccessorCurrent,
    maxThirdSelectedLoadRetrySuccessorBytes,
    signThirdSelectedLoadRetrySuccessor,
    verifyThirdSelectedLoadRetrySuccessor,
  } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-retry-successor.js");
  const prior = input.family.prior;
  const output = selectedLoadAdmissionOutput(prior.destination, requested);
  const { acquiredRetry } = readThirdSelectedLoadAcquiredRetryEvidence(
    input,
    executionBaseline,
    resumeIntent
  );
  const intent = verifyThirdSelectedLoadResumeIntent(
    resumeIntent,
    prior.recoveryKey
  );
  const now = Date.now();
  if (
    now < intent.deadlineEpochMs ||
    now <= acquiredRetry.owner.expiresAtEpochMs
  )
    throw Error("THIRD_SELECTED_LOAD_RETRY_LEASE_NOT_EXPIRED");
  const { record, admissionSha256: successorSha256 } =
    await saveSelectedLoadAdmission(
      output,
      () =>
        signThirdSelectedLoadRetrySuccessor(
          resumeIntent,
          acquiredRetry,
          Date.now(),
          prior.recoveryKey
        ),
      (bytes) => {
        const successor = verifyThirdSelectedLoadRetrySuccessor(
          bytes,
          resumeIntent,
          prior.recoveryKey
        );
        assertThirdSelectedLoadRetrySuccessorCurrent(
          successor,
          acquiredRetry,
          Date.now()
        );
        return successor;
      },
      "RECOVERY_GMAIL_THIRD_RETRY_SUCCESSOR_REPORT_MISMATCH",
      maxThirdSelectedLoadRetrySuccessorBytes
    );
  return {
    status: "third-load-retry-successor-prepared",
    runId: record.runId,
    generation: 4,
    successorSha256,
    observedJournalSha256: record.observedJournalSha256,
    observedInventorySha256: record.observedInventorySha256,
    retryFence: record.previousOwner.fence,
    successorFence: record.fence,
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
    freezeAllowed: false,
  };
}

async function prepareNextSelectedLoadAdmission(prior, next, requested) {
  const output = selectedLoadAdmissionOutput(prior.destination, requested);
  const {
    createRecoveryGmailNextSelectedLoadAdmission,
    readNextSelectedLoadAdmissionForInstallation,
  } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-next-admission.js");
  const { record, admissionSha256 } = await saveSelectedLoadAdmission(
    output,
    () => createRecoveryGmailNextSelectedLoadAdmission(prior, next, Date.now()),
    (bytes) =>
      readNextSelectedLoadAdmissionForInstallation(prior, next, bytes).record,
    "RECOVERY_GMAIL_NEXT_SELECTED_LOAD_ADMISSION_MISMATCH"
  );
  return {
    status: "next-load-admission-prepared",
    runId: record.runId,
    priorLoadFamilySha256: record.priorLoadFamilySha256,
    admissionSha256,
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
  };
}

async function runThirdSelectedLoadCommand(command, family, options) {
  const third = await readSelectedLoadSelector(options["third-selector-file"]);
  if (command === "inspect-third-selected-load") {
    const { inspectThirdRecoveryGmailSelectedLoad } =
      await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-inspection.js");
    return inspectThirdRecoveryGmailSelectedLoad(family, third);
  }

  if (thirdSelectedLoadStartCommands.includes(command)) {
    const { maxThirdSelectedLoadBaselineBytes } =
      await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-start-framing.js");
    const admission = privateInput(options["third-admission-file"], 64 * 1024);
    let executionBaseline;
    try {
      const input = { family, third, admission };
      const path = options["third-execution-baseline-file"];
      if (command !== "prepare-third-selected-load-start") {
        executionBaseline = privateInput(
          path,
          maxThirdSelectedLoadBaselineBytes
        );
        if (
          [
            "inspect-third-selected-load-backup-interruption",
            "prepare-third-selected-load-backup-continuation",
            "resume-third-selected-load-backup-continuation",
            "inspect-third-selected-load-backup-continuation-acquired",
            "prepare-third-selected-load-backup-next-fence",
            "resume-third-selected-load-backup-next-fence",
          ].includes(command)
        ) {
          const {
            inspectThirdSelectedLoadBackupInterruption,
            inspectThirdSelectedLoadBackupContinuationAcquired,
          } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
          const { maxThirdSelectedLoadResumeIntentBytes } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js");
          const { maxThirdSelectedLoadRetrySuccessorBytes } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-retry-successor.js");
          let resumeIntent, successor;
          try {
            if (options["third-resume-intent-file"])
              resumeIntent = privateInput(
                options["third-resume-intent-file"],
                maxThirdSelectedLoadResumeIntentBytes
              );
            if (options["third-retry-successor-file"])
              successor = privateInput(
                options["third-retry-successor-file"],
                maxThirdSelectedLoadRetrySuccessorBytes
              );
            if (command === "prepare-third-selected-load-backup-continuation")
              return await prepareThirdSelectedLoadBackupContinuation(
                input,
                executionBaseline,
                resumeIntent,
                successor,
                options["third-backup-continuation-file"]
              );
            if (
              command === "resume-third-selected-load-backup-continuation" ||
              command ===
                "inspect-third-selected-load-backup-continuation-acquired" ||
              command === "prepare-third-selected-load-backup-next-fence" ||
              command === "resume-third-selected-load-backup-next-fence"
            ) {
              const { maxThirdSelectedLoadBackupContinuationBytes } =
                await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-backup-continuation.js");

              const continuation = privateInput(
                options["third-backup-continuation-file"],
                maxThirdSelectedLoadBackupContinuationBytes
              );
              try {
                if (command === "prepare-third-selected-load-backup-next-fence")
                  return await prepareThirdSelectedLoadBackupNextFence(
                    input,
                    executionBaseline,
                    continuation,
                    resumeIntent,
                    successor,
                    options["third-backup-next-fence-file"]
                  );
                if (
                  command ===
                  "inspect-third-selected-load-backup-continuation-acquired"
                )
                  return inspectThirdSelectedLoadBackupContinuationAcquired(
                    input,
                    executionBaseline,
                    continuation,
                    resumeIntent,
                    successor
                  );
                const {
                  runOperatorRecoveryGmailThirdSelectedLoadBackupContinuation,
                  runOperatorRecoveryGmailThirdSelectedLoadBackupNextFence,
                } =
                  await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
                const request = {
                  input,
                  executionBaseline,
                  ...(resumeIntent ? { resumeIntent } : {}),
                  ...(successor ? { successor } : {}),
                  continuation,
                };
                if (
                  command === "resume-third-selected-load-backup-next-fence"
                ) {
                  const { maxThirdSelectedLoadBackupNextFenceBytes } =
                    await import("../dist/lib/ingestion/recovery-gmail-selected-load-frame-limits.js");
                  const nextFence = privateInput(
                    options["third-backup-next-fence-file"],
                    maxThirdSelectedLoadBackupNextFenceBytes
                  );
                  try {
                    return await runOperatorRecoveryGmailThirdSelectedLoadBackupNextFence(
                      { ...request, nextFence }
                    );
                  } finally {
                    nextFence.fill(0);
                  }
                }
                return await runOperatorRecoveryGmailThirdSelectedLoadBackupContinuation(
                  request
                );
              } finally {
                continuation.fill(0);
              }
            }
            return inspectThirdSelectedLoadBackupInterruption(
              input,
              executionBaseline,
              resumeIntent,
              successor
            );
          } finally {
            resumeIntent?.fill(0);
            successor?.fill(0);
          }
        }
        if (
          command === "resume-third-selected-load" ||
          command === "inspect-third-selected-load-acquired-retry" ||
          command === "prepare-third-selected-load-retry-successor" ||
          command === "resume-third-selected-load-retry-successor"
        ) {
          const { maxThirdSelectedLoadResumeIntentBytes } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js");
          const resumeIntent = privateInput(
            options["third-resume-intent-file"],
            maxThirdSelectedLoadResumeIntentBytes
          );
          try {
            if (command === "prepare-third-selected-load-retry-successor")
              return await prepareThirdSelectedLoadRetrySuccessor(
                input,
                executionBaseline,
                resumeIntent,
                options["third-retry-successor-file"]
              );
            if (command === "resume-third-selected-load-retry-successor") {
              const { maxThirdSelectedLoadRetrySuccessorBytes } =
                await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-retry-successor.js");
              const { runOperatorRecoveryGmailThirdSelectedLoadSuccessor } =
                await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
              const successor = privateInput(
                options["third-retry-successor-file"],
                maxThirdSelectedLoadRetrySuccessorBytes
              );
              try {
                return await runOperatorRecoveryGmailThirdSelectedLoadSuccessor(
                  {
                    input,
                    executionBaseline,
                    resumeIntent,
                    successor,
                  }
                );
              } finally {
                successor.fill(0);
              }
            }
            if (command === "inspect-third-selected-load-acquired-retry") {
              const { inspectThirdSelectedLoadAcquiredRetry } =
                await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
              return inspectThirdSelectedLoadAcquiredRetry(
                input,
                executionBaseline,
                resumeIntent
              );
            }
            const { runOperatorRecoveryGmailThirdSelectedLoadResume } =
              await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
            return await runOperatorRecoveryGmailThirdSelectedLoadResume({
              input,
              executionBaseline,
              resumeIntent,
            });
          } finally {
            resumeIntent.fill(0);
          }
        }
        if (command === "prepare-third-selected-load-resume") {
          const { readThirdSelectedLoadInterruptionEvidence } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
          const {
            maxThirdSelectedLoadResumeIntentBytes,
            signThirdSelectedLoadResumeIntent,
            thirdSelectedLoadResumeGap,
            verifyThirdSelectedLoadResumeIntent,
          } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js");
          const { canonicalJson } =
            await import("../dist/lib/ingestion/sqlite-store.js");
          const output = selectedLoadAdmissionOutput(
            family.prior.destination,
            options["third-resume-intent-file"]
          );
          const { gap, lease } = readThirdSelectedLoadInterruptionEvidence(
            input,
            executionBaseline
          );
          if (lease.status !== "expired")
            throw Error("THIRD_SELECTED_LOAD_LEASE_NOT_EXPIRED");
          const key = family.prior.recoveryKey;
          const { record, admissionSha256: resumeIntentSha256 } =
            await saveSelectedLoadAdmission(
              output,
              () => signThirdSelectedLoadResumeIntent(gap, Date.now(), key),
              (bytes) => {
                const intent = verifyThirdSelectedLoadResumeIntent(bytes, key);
                const now = Date.now();
                if (
                  canonicalJson(thirdSelectedLoadResumeGap(intent)) !==
                    canonicalJson(gap) ||
                  now < intent.startedAtEpochMs ||
                  now >= intent.deadlineEpochMs
                )
                  throw Error("INVALID_THIRD_SELECTED_LOAD_RESUME_INTENT");
                return intent;
              },
              "RECOVERY_GMAIL_THIRD_RESUME_REPORT_MISMATCH",
              maxThirdSelectedLoadResumeIntentBytes
            );
          return {
            status: "third-load-resume-prepared",
            runId: record.runId,
            generation: record.generation,
            resumeIntentSha256,
            activationAllowed: false,
            captureAllowed: false,
            loadAllowed: false,
            freezeAllowed: false,
          };
        }
        if (command === "prepare-third-selected-load-rollback")
          return await prepareThirdSelectedLoadRollback(
            input,
            executionBaseline,
            options["third-rollback-intent-file"]
          );
        if (
          command === "resume-third-selected-load-rollback" ||
          command === "inspect-third-selected-load-rollback-acquired" ||
          command === "inspect-third-selected-load-rollback-committed" ||
          command ===
            "prepare-third-selected-load-committed-rollback-continuation" ||
          command ===
            "resume-third-selected-load-committed-rollback-continuation" ||
          command === "prepare-third-selected-load-rollback-next-fence" ||
          command === "resume-third-selected-load-rollback-next-fence"
        ) {
          const { maxThirdSelectedLoadResumeIntentBytes } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-frame-limits.js");
          const resumeIntent = privateInput(
            options["third-rollback-intent-file"],
            maxThirdSelectedLoadResumeIntentBytes
          );
          try {
            if (
              command === "inspect-third-selected-load-rollback-committed" ||
              command ===
                "prepare-third-selected-load-committed-rollback-continuation" ||
              command ===
                "resume-third-selected-load-committed-rollback-continuation"
            ) {
              let nextFence;
              try {
                if (options["third-rollback-next-fence-file"]) {
                  const { maxThirdSelectedLoadRollbackNextFenceBytes } =
                    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-rollback-next-fence.js");
                  nextFence = privateInput(
                    options["third-rollback-next-fence-file"],
                    maxThirdSelectedLoadRollbackNextFenceBytes
                  );
                }
                if (
                  command ===
                  "prepare-third-selected-load-committed-rollback-continuation"
                )
                  return await prepareThirdSelectedLoadCommittedRollbackContinuation(
                    input,
                    executionBaseline,
                    resumeIntent,
                    nextFence,
                    options["third-committed-rollback-continuation-file"]
                  );
                if (
                  command ===
                  "resume-third-selected-load-committed-rollback-continuation"
                ) {
                  const {
                    maxThirdSelectedLoadCommittedRollbackContinuationBytes,
                  } =
                    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-committed-rollback-continuation.js");
                  const {
                    runOperatorRecoveryGmailThirdSelectedLoadCommittedRollbackContinuation,
                  } =
                    await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
                  const continuation = privateInput(
                    options["third-committed-rollback-continuation-file"],
                    maxThirdSelectedLoadCommittedRollbackContinuationBytes
                  );
                  try {
                    return await runOperatorRecoveryGmailThirdSelectedLoadCommittedRollbackContinuation(
                      {
                        input,
                        executionBaseline,
                        resumeIntent,
                        ...(nextFence ? { successor: nextFence } : {}),
                        continuation,
                      }
                    );
                  } finally {
                    continuation.fill(0);
                  }
                }
                const { inspectThirdSelectedLoadCommittedRollback } =
                  await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-rollback-committed.js");
                return inspectThirdSelectedLoadCommittedRollback(
                  input,
                  executionBaseline,
                  resumeIntent,
                  nextFence
                );
              } finally {
                nextFence?.fill(0);
              }
            }
            if (command === "prepare-third-selected-load-rollback-next-fence")
              return await prepareThirdSelectedLoadRollbackNextFence(
                input,
                executionBaseline,
                resumeIntent,
                options["third-rollback-next-fence-file"]
              );
            if (command === "inspect-third-selected-load-rollback-acquired") {
              const { inspectThirdSelectedLoadRollbackAcquired } =
                await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
              return inspectThirdSelectedLoadRollbackAcquired(
                input,
                executionBaseline,
                resumeIntent
              );
            }
            const {
              runOperatorRecoveryGmailThirdSelectedLoadRollback,
              runOperatorRecoveryGmailThirdSelectedLoadRollbackNextFence,
            } =
              await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
            if (command === "resume-third-selected-load-rollback-next-fence") {
              const { maxThirdSelectedLoadRollbackNextFenceBytes } =
                await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-rollback-next-fence.js");
              const successor = privateInput(
                options["third-rollback-next-fence-file"],
                maxThirdSelectedLoadRollbackNextFenceBytes
              );
              try {
                return await runOperatorRecoveryGmailThirdSelectedLoadRollbackNextFence(
                  {
                    input,
                    executionBaseline,
                    resumeIntent,
                    successor,
                  }
                );
              } finally {
                successor.fill(0);
              }
            }
            return await runOperatorRecoveryGmailThirdSelectedLoadRollback({
              input,
              executionBaseline,
              resumeIntent,
            });
          } finally {
            resumeIntent.fill(0);
          }
        }
        if (
          command === "inspect-third-selected-load-interruption" ||
          command === "inspect-third-selected-load-rollback"
        ) {
          const {
            inspectThirdSelectedLoadInterruption,
            inspectThirdSelectedLoadRollback,
          } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-gap.js");
          const inspect =
            command === "inspect-third-selected-load-rollback"
              ? inspectThirdSelectedLoadRollback
              : inspectThirdSelectedLoadInterruption;
          return inspect(input, executionBaseline);
        }
        if (command === "inspect-third-selected-load-completion") {
          const { readThirdSelectedLoadCompletionEvidence } =
            await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-completion.js");
          return readThirdSelectedLoadCompletionEvidence(
            input,
            executionBaseline
          ).report;
        }
        const {
          runOperatorRecoveryGmailThirdStartInstallation,
          runOperatorRecoveryGmailThirdSelectedLoadExecution,
          runOperatorRecoveryGmailThirdSelectedLoadCompletionRepair,
        } =
          await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
        const operation =
          command === "install-third-selected-load-start"
            ? runOperatorRecoveryGmailThirdStartInstallation
            : command === "recover-third-selected-load-completion"
              ? runOperatorRecoveryGmailThirdSelectedLoadCompletionRepair
              : runOperatorRecoveryGmailThirdSelectedLoadExecution;
        return await operation({ input, executionBaseline });
      }
      const {
        prepareThirdSelectedLoadExecutionBaseline,
        readThirdSelectedLoadStartForInstallation,
      } =
        await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-start.js");
      const output = selectedLoadAdmissionOutput(
        family.prior.destination,
        path
      );
      const { record, admissionSha256: executionBaselineSha256 } =
        await saveSelectedLoadAdmission(
          output,
          () => prepareThirdSelectedLoadExecutionBaseline(input, Date.now()),
          (bytes) =>
            readThirdSelectedLoadStartForInstallation(input, bytes).baseline,
          "RECOVERY_GMAIL_THIRD_START_REPORT_MISMATCH",
          maxThirdSelectedLoadBaselineBytes
        );
      return {
        status: "third-load-start-prepared",
        runId: record.runId,
        executionBaselineSha256,
        activationAllowed: false,
        captureAllowed: false,
        loadAllowed: false,
        freezeAllowed: false,
      };
    } finally {
      admission.fill(0);
      executionBaseline?.fill(0);
    }
  }

  if (command === "install-third-selected-load") {
    const admission = privateInput(options["third-admission-file"], 64 * 1024);
    try {
      const { runOperatorRecoveryGmailThirdSelectedLoadInstallation } =
        await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
      return await runOperatorRecoveryGmailThirdSelectedLoadInstallation({
        family,
        third,
        admission,
      });
    } finally {
      admission.fill(0);
    }
  }

  const output = selectedLoadAdmissionOutput(
    family.prior.destination,
    options["third-admission-file"]
  );
  const {
    createRecoveryGmailThirdSelectedLoadAdmission,
    authenticateRecoveryGmailThirdSelectedLoadAdmission,
  } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-third-admission.js");
  const { record, admissionSha256 } = await saveSelectedLoadAdmission(
    output,
    () =>
      createRecoveryGmailThirdSelectedLoadAdmission(family, third, Date.now()),
    (bytes) =>
      authenticateRecoveryGmailThirdSelectedLoadAdmission(family, third, bytes),
    "RECOVERY_GMAIL_THIRD_SELECTED_LOAD_ADMISSION_MISMATCH"
  );
  return {
    status: "third-load-admission-prepared",
    runId: record.runId,
    completedPrefixSha256: record.completedPrefixSha256,
    admissionSha256,
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
    freezeAllowed: false,
  };
}

async function runSelectedLoadCommand(command, input, options) {
  const selected = {
    ...input,
    selector: await readSelectedLoadSelector(options["selector-file"]),
  };
  if (nextSelectedLoadCommands.includes(command)) {
    const next = await readSelectedLoadSelector(options["next-selector-file"]);
    if (command === "inspect-next-selected-load") {
      const { inspectNextRecoveryGmailSelectedLoad } =
        await import("../dist/lib/ingestion/recovery-gmail-selected-load-next-inspection.js");
      return inspectNextRecoveryGmailSelectedLoad(selected, next);
    }
    if (command === "prepare-next-selected-load")
      return prepareNextSelectedLoadAdmission(
        selected,
        next,
        options["admission-file"]
      );
    const admission = privateInput(options["admission-file"], 64 * 1024);
    try {
      if (thirdSelectedLoadCommands.includes(command))
        return await runThirdSelectedLoadCommand(
          command,
          { prior: selected, next, admission },
          options
        );
      if (command === "inspect-composed-gmail-obligations") {
        const cutoffEpochMs = Date.parse(options.cutoff);
        if (
          !Number.isSafeInteger(cutoffEpochMs) ||
          new Date(cutoffEpochMs).toISOString() !== options.cutoff
        )
          throw Error("INVALID_RECOVERY_GMAIL_CUTOFF");
        const { inspectComposedRecoveryGmailObligations } =
          await import("../dist/lib/ingestion/recovery-gmail-inspector.js");
        return inspectComposedRecoveryGmailObligations({
          prior: selected,
          next,
          admission,
          cutoffEpochMs,
        });
      }
      const { runOperatorRecoveryGmailNextSelectedLoad } =
        await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
      const operation =
        command === "install-next-selected-load"
          ? "install"
          : command === "execute-next-selected-load"
            ? "execute"
            : "resume";
      return await runOperatorRecoveryGmailNextSelectedLoad(operation, {
        prior: selected,
        next,
        admission,
      });
    } catch (error) {
      throw safeSelectedLoadError(error);
    } finally {
      admission.fill(0);
    }
  }
  if (
    command === "install-selected-load" ||
    command === "execute-selected-load" ||
    command === "resume-selected-load"
  ) {
    const launcher =
      await import("../dist/lib/ingestion/recovery-gmail-selected-load-launcher.js");
    try {
      if (command === "install-selected-load")
        return await launcher.resumeOperatorRecoveryGmailSelectedLoadEvidence(
          selected
        );
      if (command === "execute-selected-load")
        return await launcher.executeOperatorRecoveryGmailSelectedLoad(
          selected
        );
      return await launcher.resumeOperatorRecoveryGmailSelectedLoad(selected);
    } catch (error) {
      throw safeSelectedLoadError(error);
    }
  }
  if (command === "inspect-selected-load-interruption") {
    const { inspectSelectedLoadInterruption } =
      await import("../dist/lib/ingestion/recovery-gmail-selected-load-interruption-inspection.js");
    return inspectSelectedLoadInterruption(selected);
  }
  const { inspectInstalledRecoveryGmailSelectedLoadEvidence } =
    await import("../dist/lib/ingestion/recovery-gmail-selected-load-installation.js");
  return inspectInstalledRecoveryGmailSelectedLoadEvidence(selected);
}

try {
  const [command, ...args] = process.argv.slice(2),
    options = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]?.slice(2),
      value = args[index + 1];
    if (
      !args[index]?.startsWith("--") ||
      ![
        "root",
        "out",
        "file",
        "key",
        "destination",
        "receipt",
        "npm-cli",
        "repository",
        "run-id",
        "workflow-commit",
        "source-commit",
        "batch-id",
        "corrections-file",
        "selector-file",
        "next-selector-file",
        "third-selector-file",
        "admission-file",
        "third-admission-file",
        "third-execution-baseline-file",
        "third-resume-intent-file",
        "third-retry-successor-file",
        "third-backup-continuation-file",
        "third-backup-next-fence-file",
        "third-rollback-intent-file",
        "third-rollback-next-fence-file",
        "third-committed-rollback-continuation-file",
        "cutoff",
      ].includes(key) ||
      Object.hasOwn(options, key) ||
      !value ||
      value.startsWith("--")
    )
      throw Error("INVALID_RECOVERY_ARGUMENTS");
    options[key] = value;
  }
  const chainCommand = ["prepare-chain", "resume-chain"].includes(command);
  const selectedLoadCommand = selectedLoadCommands.includes(command);
  const expected = chainCommand
    ? [
        "file",
        "key",
        "destination",
        "npm-cli",
        ...(command === "resume-chain"
          ? ["repository", "workflow-commit"]
          : []),
      ]
    : command === "capture" || command === "retire"
      ? ["root", "out", ...(options["npm-cli"] ? ["npm-cli"] : [])]
      : command === "verify"
        ? ["file", "key"]
        : command === "verify-retirement"
          ? ["file", "key", "receipt"]
          : command === "resume-import" ||
              command === "resume-candidate" ||
              command === "resume-dispatch" ||
              command === "resume-verified" ||
              command === "recapture-frozen" ||
              command === "resume-frozen"
            ? [
                "file",
                "key",
                "receipt",
                "destination",
                "npm-cli",
                "repository",
                "run-id",
                ...([
                  "resume-candidate",
                  "resume-dispatch",
                  "resume-verified",
                ].includes(command)
                  ? ["workflow-commit"]
                  : []),
                ...(["resume-frozen", "recapture-frozen"].includes(command)
                  ? ["source-commit"]
                  : []),
                ...(command === "recapture-frozen" ? ["out"] : []),
              ]
            : command === "capture-gmail"
              ? [
                  "file",
                  "key",
                  "receipt",
                  "destination",
                  "npm-cli",
                  "batch-id",
                  ...(options["corrections-file"] ? ["corrections-file"] : []),
                ]
              : command === "prepare-runtime" ||
                  command === "verify-prepared-runtime" ||
                  command === "inspect-gmail"
                ? ["file", "key", "receipt", "destination", "npm-cli"]
                : command === "stage" || command === "inspect"
                  ? ["file", "key", "destination"]
                  : selectedLoadCommand
                    ? [
                        "file",
                        "key",
                        "receipt",
                        "destination",
                        "npm-cli",
                        "selector-file",
                        ...(nextSelectedLoadCommands.includes(command)
                          ? [
                              "next-selector-file",
                              ...(command === "inspect-next-selected-load"
                                ? []
                                : ["admission-file"]),
                              ...(thirdSelectedLoadCommands.includes(command)
                                ? ["third-selector-file"]
                                : []),
                              ...([
                                "prepare-third-selected-load",
                                "install-third-selected-load",
                                ...thirdSelectedLoadStartCommands,
                              ].includes(command)
                                ? ["third-admission-file"]
                                : []),
                              ...(thirdSelectedLoadStartCommands.includes(
                                command
                              )
                                ? ["third-execution-baseline-file"]
                                : []),
                              ...([
                                "inspect-third-selected-load-acquired-retry",
                                "prepare-third-selected-load-retry-successor",
                                "resume-third-selected-load-retry-successor",
                                "prepare-third-selected-load-resume",
                                "resume-third-selected-load",
                              ].includes(command)
                                ? ["third-resume-intent-file"]
                                : []),
                              ...([
                                "prepare-third-selected-load-retry-successor",
                                "resume-third-selected-load-retry-successor",
                              ].includes(command)
                                ? ["third-retry-successor-file"]
                                : []),
                              ...([
                                "inspect-third-selected-load-backup-interruption",
                                "prepare-third-selected-load-backup-continuation",
                                "resume-third-selected-load-backup-continuation",
                                "inspect-third-selected-load-backup-continuation-acquired",
                                "prepare-third-selected-load-backup-next-fence",
                                "resume-third-selected-load-backup-next-fence",
                              ].includes(command)
                                ? options["third-retry-successor-file"]
                                  ? [
                                      "third-resume-intent-file",
                                      "third-retry-successor-file",
                                    ]
                                  : options["third-resume-intent-file"]
                                    ? ["third-resume-intent-file"]
                                    : []
                                : []),
                              ...([
                                "prepare-third-selected-load-backup-continuation",
                                "resume-third-selected-load-backup-continuation",
                                "inspect-third-selected-load-backup-continuation-acquired",
                                "prepare-third-selected-load-backup-next-fence",
                                "resume-third-selected-load-backup-next-fence",
                              ].includes(command)
                                ? ["third-backup-continuation-file"]
                                : []),
                              ...(command ===
                                "prepare-third-selected-load-backup-next-fence" ||
                              command ===
                                "resume-third-selected-load-backup-next-fence"
                                ? ["third-backup-next-fence-file"]
                                : []),
                              ...(command ===
                                "prepare-third-selected-load-rollback" ||
                              command ===
                                "resume-third-selected-load-rollback" ||
                              command ===
                                "inspect-third-selected-load-rollback-acquired"
                                ? ["third-rollback-intent-file"]
                                : []),
                              ...(command ===
                                "prepare-third-selected-load-committed-rollback-continuation" ||
                              command ===
                                "resume-third-selected-load-committed-rollback-continuation"
                                ? [
                                    "third-rollback-intent-file",
                                    "third-committed-rollback-continuation-file",
                                    ...(options[
                                      "third-rollback-next-fence-file"
                                    ]
                                      ? ["third-rollback-next-fence-file"]
                                      : []),
                                  ]
                                : []),
                              ...(command ===
                              "inspect-third-selected-load-rollback-committed"
                                ? [
                                    "third-rollback-intent-file",
                                    ...(options[
                                      "third-rollback-next-fence-file"
                                    ]
                                      ? ["third-rollback-next-fence-file"]
                                      : []),
                                  ]
                                : []),
                              ...(command ===
                                "prepare-third-selected-load-rollback-next-fence" ||
                              command ===
                                "resume-third-selected-load-rollback-next-fence"
                                ? [
                                    "third-rollback-intent-file",
                                    "third-rollback-next-fence-file",
                                  ]
                                : []),
                              ...(command ===
                              "inspect-composed-gmail-obligations"
                                ? ["cutoff"]
                                : []),
                            ]
                          : []),
                      ]
                    : [];
  if (
    !expected.length ||
    JSON.stringify(Object.keys(options).sort()) !==
      JSON.stringify(expected.sort())
  )
    throw Error("INVALID_RECOVERY_ARGUMENTS");
  let checkpoint, inspection;
  if (command === "retire") {
    ({ checkpoint } = await retireAndCaptureOperatorRecovery({
      root: resolve(options.root),
      out: resolve(options.out),
      ...(options["npm-cli"] ? { npmCli: resolve(options["npm-cli"]) } : {}),
    }));
  } else if (command === "capture") {
    const output = resolve(options.out);
    resolvePrivateCandidateDirectory(dirname(output));
    if (existsSync(output)) throw Error("RECOVERY_DESTINATION_EXISTS");
    const location = projectLedgerLocation(resolve(options.root));
    if (location.backend !== "sqlite") throw Error("SHARED_SQLITE_REQUIRED");
    const key = loadBackupKey(location.directory);
    checkpoint = await captureOperatorRecoveryCheckpoint(
      resolve(options.root),
      options["npm-cli"] ? { npmCli: resolve(options["npm-cli"]) } : undefined
    );
    const bytes = encryptOperatorRecovery(checkpoint, key);
    // Reauthenticate before durable output; never write a cleartext capsule.
    decryptOperatorRecovery(bytes, key);
    secureOperatorDirectory(dirname(output));
    const fd = openSync(output, "wx", 0o600);
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } else {
    resolvePrivateCandidateDirectory(dirname(resolve(options.key)));
    const encoded = privateInput(options.key, 1024).toString("utf8").trim(),
      key = Buffer.from(encoded, "base64");
    if (key.length !== 32 || key.toString("base64") !== encoded)
      throw Error("INVALID_RECOVERY_KEY");
    const archive = privateInput(
      options.file,
      (chainCommand ? 768 : 384) * 1024 * 1024
    );
    if (selectedLoadCommand) {
      try {
        inspection = await runSelectedLoadCommand(
          command,
          {
            archive,
            recoveryKey: key,
            retirementReceipt: privateInput(options.receipt, 16 * 1024),
            destination: resolve(options.destination),
            npmCli: resolve(options["npm-cli"]),
          },
          options
        );
      } finally {
        key.fill(0);
      }
    } else if (chainCommand) {
      const {
        prepareOperatorRecoveryResultChain,
        resumeOperatorRecoveryResultChainCandidate,
      } = await import("../dist/lib/ingestion/recovery-chain-admission.js");
      const input = {
        chain: archive,
        recoveryKey: key,
        destination: resolve(options.destination),
        npmCli: resolve(options["npm-cli"]),
      };
      inspection =
        command === "prepare-chain"
          ? await prepareOperatorRecoveryResultChain(input)
          : await resumeOperatorRecoveryResultChainCandidate({
              ...input,
              repositoryRoot: resolve(options.repository),
              workflowCommit: options["workflow-commit"],
              githubToken: process.env.GITHUB_TOKEN,
              ...(process.env.GITHUB_TOKEN
                ? { credentials: { token: process.env.GITHUB_TOKEN } }
                : {}),
            });
    } else if (
      command === "resume-import" ||
      command === "resume-candidate" ||
      command === "resume-dispatch" ||
      command === "resume-verified" ||
      command === "recapture-frozen" ||
      command === "resume-frozen" ||
      command === "prepare-runtime" ||
      command === "verify-prepared-runtime" ||
      command === "capture-gmail" ||
      command === "inspect-gmail"
    ) {
      const input = {
        archive,
        recoveryKey: key,
        retirementReceipt: privateInput(options.receipt, 16 * 1024),
        destination: resolve(options.destination),
        npmCli: resolve(options["npm-cli"]),
      };
      inspection =
        command === "capture-gmail"
          ? await (
              await import("../dist/lib/ingestion/recovery-gmail-capture.js")
            ).resumeOperatorRecoveryGmailBatch({
              ...input,
              batchId: options["batch-id"],
              ...(options["corrections-file"]
                ? {
                    correctionOfByMessageId: JSON.parse(
                      new TextDecoder("utf-8", { fatal: true }).decode(
                        privateInput(options["corrections-file"], 64 * 1024)
                      )
                    ),
                  }
                : {}),
            })
          : command === "recapture-frozen"
            ? await recaptureOperatorRecoveryFrozenResult({
                ...input,
                repositoryRoot: resolve(options.repository),
                runId: options["run-id"],
                sourceCommit: options["source-commit"],
                out: resolve(options.out),
                ...(process.env.GITHUB_TOKEN
                  ? { credentials: { token: process.env.GITHUB_TOKEN } }
                  : {}),
              })
            : command === "resume-verified"
              ? await resumeOperatorRecoveryVerified({
                  ...input,
                  repositoryRoot: resolve(options.repository),
                  runId: options["run-id"],
                  workflowCommit: options["workflow-commit"],
                  ...(process.env.GITHUB_TOKEN
                    ? { credentials: { token: process.env.GITHUB_TOKEN } }
                    : {}),
                })
              : command === "resume-frozen"
                ? await resumeOperatorRecoveryFrozen({
                    ...input,
                    repositoryRoot: resolve(options.repository),
                    runId: options["run-id"],
                    sourceCommit: options["source-commit"],
                    ...(process.env.GITHUB_TOKEN
                      ? { credentials: { token: process.env.GITHUB_TOKEN } }
                      : {}),
                  })
                : command === "resume-candidate" ||
                    command === "resume-dispatch"
                  ? await (
                      command === "resume-dispatch"
                        ? resumeOperatorRecoveryDispatch
                        : resumeOperatorRecoveryCandidate
                    )({
                      ...input,
                      repositoryRoot: resolve(options.repository),
                      runId: options["run-id"],
                      workflowCommit: options["workflow-commit"],
                      githubToken: process.env.GITHUB_TOKEN,
                    })
                  : command === "resume-import"
                    ? await resumeOperatorRecoveryImport({
                        ...input,
                        repositoryRoot: resolve(options.repository),
                        runId: options["run-id"],
                      })
                    : command === "prepare-runtime"
                      ? await prepareOperatorRecoveryRuntime(input)
                      : command === "inspect-gmail"
                        ? (
                            await import("../dist/lib/ingestion/recovery-gmail-inspector.js")
                          ).inspectOperatorRecoveryGmailBatches(input)
                        : verifyPreparedOperatorRuntime(input);
    } else if (command === "verify-retirement") {
      ({ checkpoint } = verifyOperatorRetirementEvidence({
        archive,
        recoveryKey: key,
        retirementReceipt: privateInput(options.receipt, 16 * 1024),
      }));
    } else if (command === "inspect") {
      inspection = inspectOperatorRecoveryLocations({
        archive,
        recoveryKey: key,
        stagingRoot: resolve(options.destination),
      }).report;
    } else {
      checkpoint = decryptOperatorRecovery(archive, key);
    }
    if (command === "stage")
      await stageOperatorRecovery(
        checkpoint,
        resolve(options.destination),
        key
      );
  }
  if (inspection) console.log(JSON.stringify({ command, ...inspection }));
  else
    console.log(
      JSON.stringify({
        command,
        status:
          command === "stage"
            ? "staged"
            : command === "retire"
              ? "retired"
              : "verified",
        activationAllowed: false,
        ledgerRevision: checkpoint.ledgerRevision,
        fileCount: checkpoint.files.length,
      })
    );
} catch (error) {
  console.error(
    JSON.stringify({
      error:
        error instanceof Error && /^[A-Z_]{1,64}$/.test(error.message)
          ? error.message
          : "OPERATOR_RECOVERY_STOPPED",
      ...(error instanceof Error &&
      error.message === selectedLoadRefusalCode &&
      error.cause instanceof Error &&
      selectedLoadRefusalDetail(error.cause.message)
        ? { detail: error.cause.message }
        : {}),
      action:
        "Inspect private evidence; preserve the original store and key. Staging never authorizes activation.",
    })
  );
  process.exitCode = 1;
}
