import {
  inspectThirdSelectedLoadCompletion,
  readThirdSelectedLoadCompletionEvidence,
} from "./recovery-gmail-selected-load-third-completion.js";
import { inspectInstalledThirdSelectedLoadExecutionBaseline } from "./recovery-gmail-selected-load-third-start.js";
import {
  decodeThirdSelectedLoadStartFrame,
  encodeThirdSelectedLoadStartFrame,
  maxThirdSelectedLoadStartFrameBytes,
  type RecoveryGmailThirdSelectedLoadStartFrameInput,
} from "./recovery-gmail-selected-load-third-start-framing.js";
import { inspectInstalledRecoveryGmailThirdSelectedLoadAdmission } from "./recovery-gmail-selected-load-third-admission.js";
import {
  decodeRecoveryGmailThirdSelectedLoadFrame,
  encodeRecoveryGmailThirdSelectedLoadFrame,
  MAX_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_FRAME_BYTES,
  type RecoveryGmailThirdSelectedLoadFrameInput,
} from "./recovery-gmail-selected-load-third-framing.js";
import { inspectRecoveryInstalledFile } from "./encrypted-backup.js";
import { selectedLoadAdmissionTailPaths } from "./recovery-gmail-selected-load-admission-tail.js";
import { readNextSelectedLoadAdmissionForInstallation } from "./recovery-gmail-selected-load-next-admission.js";
import {
  decodeRecoveryGmailNextSelectedLoadFrame,
  encodeRecoveryGmailNextSelectedLoadFrame,
  MAX_RECOVERY_GMAIL_NEXT_SELECTED_LOAD_FRAME_BYTES,
  type RecoveryGmailNextSelectedLoadFrameInput,
} from "./recovery-gmail-selected-load-next-framing.js";
import { inspectNextSelectedLoadInterruption } from "./recovery-gmail-selected-load-next-gap.js";
import { inspectNextSelectedLoadCompletion } from "./recovery-gmail-selected-load-next-replay.js";
import { sha256 } from "./steve-preflight.js";
import {
  decodeThirdSelectedLoadBackupContinuationFrame,
  encodeThirdSelectedLoadBackupContinuationFrame,
  maxThirdSelectedLoadBackupContinuationFrameBytes,
  type RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput,
} from "./recovery-gmail-selected-load-third-backup-continuation-framing.js";
import {
  decodeThirdSelectedLoadBackupNextFenceFrame,
  encodeThirdSelectedLoadBackupNextFenceFrame,
  maxThirdSelectedLoadBackupNextFenceFrameBytes,
  type RecoveryGmailThirdSelectedLoadBackupNextFenceFrameInput,
} from "./recovery-gmail-selected-load-third-backup-next-fence-framing.js";
import { readThirdSelectedLoadCommittedRollbackEvidence } from "./recovery-gmail-selected-load-third-rollback-committed.js";
import { assertThirdSelectedLoadBackupContinuationCurrent } from "./recovery-gmail-selected-load-third-backup-continuation.js";
import { withRecoveryWindowsJobRunner } from "./recovery-windows-job-runner.js";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyOperatorRetirementEvidence } from "./operator-recovery.js";
import { canonicalJson, ledgerDigest } from "./sqlite-store.js";
import {
  readSelectedLoadInterruptionEvidence,
  type SelectedLoadInterruptionEvidence,
} from "./recovery-gmail-selected-load-interruption-inspection.js";
import {
  decodeRecoveryGmailSelectedLoadFrame,
  encodeRecoveryGmailSelectedLoadFrame,
  MAX_RECOVERY_GMAIL_SELECTED_LOAD_FRAME_BYTES,
} from "./recovery-gmail-selected-load-framing.js";
import {
  inspectInstalledRecoveryGmailSelectedLoadEvidence,
  RECOVERY_GMAIL_SELECTED_LOAD_INSTALLATION_INTERRUPTION_POINTS,
  type RecoveryGmailSelectedLoadInstallationInput,
  type RecoveryGmailSelectedLoadInstallationInterruption,
} from "./recovery-gmail-selected-load-installation.js";

import {
  readThirdSelectedLoadAcquiredRetryEvidence,
  readThirdSelectedLoadBackupInterruptionEvidence,
  readThirdSelectedLoadBackupNextFenceExecutionEvidence,
  readThirdSelectedLoadInterruptionEvidence,
  readThirdSelectedLoadRollbackEvidence,
  readThirdSelectedLoadRollbackNextFenceExecutionEvidence,
} from "./recovery-gmail-selected-load-third-gap.js";
import { assertThirdSelectedLoadRollbackCurrent } from "./recovery-gmail-selected-load-third-rollback-tail.js";
import {
  decodeThirdSelectedLoadResumeFrame,
  encodeThirdSelectedLoadResumeFrame,
  maxThirdSelectedLoadResumeFrameBytes,
  type RecoveryGmailThirdSelectedLoadResumeFrameInput,
} from "./recovery-gmail-selected-load-third-resume-framing.js";
import {
  thirdSelectedLoadResumeGap,
  verifyThirdSelectedLoadResumeIntent,
} from "./recovery-gmail-selected-load-third-resume-intent.js";
import {
  decodeThirdSelectedLoadSuccessorFrame,
  encodeThirdSelectedLoadSuccessorFrame,
  maxThirdSelectedLoadSuccessorFrameBytes,
  type RecoveryGmailThirdSelectedLoadSuccessorFrameInput,
} from "./recovery-gmail-selected-load-third-successor-framing.js";
import {
  assertThirdSelectedLoadRetrySuccessorCurrent,
  verifyThirdSelectedLoadRetrySuccessor,
} from "./recovery-gmail-selected-load-third-retry-successor.js";

const errorCode = "RECOVERY_GMAIL_SELECTED_LOAD_EXECUTION_FAILED";
type Report = ReturnType<
  typeof inspectInstalledRecoveryGmailSelectedLoadEvidence
>;
type Operation = "install" | "execute" | "resume";
type CompletionReport = {
  status: "selected-load-complete" | "selected-load-resumed";
  activationAllowed: false;
  captureAllowed: false;
  loadAllowed: false;
  runId: string;
  ledgerRevision: string;
  generation: number;
  resultSha256: string;
  admissionSha256: string;
};

function completedReport(
  evidence: SelectedLoadInterruptionEvidence,
  operation: "execute" | "resume"
): CompletionReport {
  if (
    evidence.report.status !== "completed" ||
    evidence.report.lease.status !== "released" ||
    !evidence.completedResultSha256
  )
    throw Error("RECOVERY_GMAIL_SELECTED_LOAD_COMPLETION_NOT_VERIFIED");
  return {
    status:
      operation === "execute"
        ? "selected-load-complete"
        : "selected-load-resumed",
    activationAllowed: false,
    captureAllowed: false,
    loadAllowed: false,
    runId: evidence.report.runId,
    ledgerRevision: ledgerDigest(evidence.observedCatalog.ledger),
    generation: evidence.observedCatalog.generation,
    resultSha256: evidence.completedResultSha256,
    admissionSha256: evidence.admissionSha256,
  };
}

function failure(error: unknown): Error {
  const detail =
    error instanceof Error &&
    error.message === errorCode &&
    error.cause instanceof Error
      ? error.cause
      : error;
  const code =
    detail instanceof Error && /^[A-Z0-9_]{1,80}$/.test(detail.message)
      ? detail.message
      : errorCode;
  return new Error(errorCode, { cause: new Error(code) });
}
/** Run only the authenticated retained installation entry; child output is never authority. */
export function resumeOperatorRecoveryGmailSelectedLoadEvidence(
  input: RecoveryGmailSelectedLoadInstallationInput
): Promise<Report> {
  return launch(input, "install");
}
/** Fixed interruption points only. No alternate executor, callback or process arguments. */
export function resumeOperatorRecoveryGmailSelectedLoadEvidenceForTest(
  input: RecoveryGmailSelectedLoadInstallationInput,
  point: RecoveryGmailSelectedLoadInstallationInterruption
): Promise<Report> {
  if (
    !RECOVERY_GMAIL_SELECTED_LOAD_INSTALLATION_INTERRUPTION_POINTS.includes(
      point
    )
  )
    return Promise.reject(
      failure(Error("INVALID_RECOVERY_GMAIL_SELECTED_LOAD_INTERRUPTION"))
    );
  return launch(input, "install", point);
}
/** Execute only the installed first selected load in the authenticated retained worker. */
export function executeOperatorRecoveryGmailSelectedLoad(
  input: RecoveryGmailSelectedLoadInstallationInput
): Promise<CompletionReport> {
  return launch(input, "execute");
}

/** Reconcile only this first load, reusing a completed durable result when available. */
export function resumeOperatorRecoveryGmailSelectedLoad(
  input: RecoveryGmailSelectedLoadInstallationInput
): Promise<CompletionReport> {
  return launch(input, "resume");
}

function launch(
  input: RecoveryGmailSelectedLoadInstallationInput,
  operation: "install",
  point?: RecoveryGmailSelectedLoadInstallationInterruption
): Promise<Report>;
function launch(
  input: RecoveryGmailSelectedLoadInstallationInput,
  operation: "execute" | "resume"
): Promise<CompletionReport>;
async function launch(
  supplied: RecoveryGmailSelectedLoadInstallationInput,
  operation: Operation,
  point?: RecoveryGmailSelectedLoadInstallationInterruption
): Promise<Report | CompletionReport> {
  let wire: Buffer | undefined;
  let input:
    | ReturnType<typeof decodeRecoveryGmailSelectedLoadFrame>
    | undefined;
  try {
    wire = encodeRecoveryGmailSelectedLoadFrame(supplied);
    input = decodeRecoveryGmailSelectedLoadFrame(wire);
    const coordinator =
      operation === "install"
        ? {
            file: "recovery-gmail-selected-load-installation.js",
            versionName: "recoveryGmailSelectedLoadInstallationVersion",
            version: 2,
            method: point
              ? "installRecoveryGmailSelectedLoadEvidenceForTest"
              : "installRecoveryGmailSelectedLoadEvidence",
          }
        : {
            file: "recovery-gmail-selected-load-executor.js",
            versionName: "recoveryGmailSelectedLoadExecutorVersion",
            version: 1,
            method:
              operation === "execute"
                ? "executeRecoveredGmailSelectedLoad"
                : "resumeRecoveredGmailSelectedLoad",
          };
    verifyRetainedSelectedLoadCapabilities(input, [
      [coordinator.file, coordinator.versionName + " = " + coordinator.version],
      [
        "recovery-gmail-selected-load-framing.js",
        "recoveryGmailSelectedLoadFramingVersion = 1",
      ],
    ]);

    if (operation === "install") {
      try {
        return inspectInstalledRecoveryGmailSelectedLoadEvidence(input);
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== "RECOVERY_GMAIL_SELECTED_LOAD_NOT_INSTALLED"
        )
          throw error;
      }
    } else if (operation === "execute") {
      inspectInstalledRecoveryGmailSelectedLoadEvidence(input);
    } else {
      const before = readSelectedLoadInterruptionEvidence(input);
      if (before.report.lease.status === "active")
        throw Error("RECOVERY_GMAIL_SELECTED_LOAD_LEASE_ACTIVE");
      if (before.report.status === "completed")
        return completedReport(before, operation);
    }

    const root = resolve(input.destination);
    const entry = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", coordinator.file)
    ).href;
    const framing = pathToFileURL(
      join(
        root,
        "checkout/dist/lib/ingestion/recovery-gmail-selected-load-framing.js"
      )
    ).href;
    const script = `
      let input; let frame; const chunks=[];
      try {
        const coordinator = await import(${JSON.stringify(entry)});
        const framing = await import(${JSON.stringify(framing)});
        if (coordinator[${JSON.stringify(coordinator.versionName)}] !== ${coordinator.version} || framing.recoveryGmailSelectedLoadFramingVersion !== 1) throw Error('RECOVERY_GMAIL_SELECTED_LOAD_UNSUPPORTED_RUNTIME');
        let size=0;
        for await(const chunk of process.stdin) { if ((size+=chunk.length)>${MAX_RECOVERY_GMAIL_SELECTED_LOAD_FRAME_BYTES}) throw Error('INVALID_RECOVERY_GMAIL_SELECTED_LOAD_FRAME'); chunks.push(chunk); }
        frame=Buffer.concat(chunks,size); input=framing.decodeRecoveryGmailSelectedLoadFrame(frame);
        for(const chunk of chunks) chunk.fill(0);
        const report=await coordinator[${JSON.stringify(coordinator.method)}](input${point ? "," + JSON.stringify(point) : ""});
        console.log(JSON.stringify(report));
      } catch(error) {
        console.error(JSON.stringify({loadError:error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : '${errorCode}'})); process.exitCode=1;
      } finally { input?.recoveryKey.fill(0); frame?.fill(0); for (const chunk of chunks) chunk.fill(0); }
    `;
    const report = await invokeRetainedSelectedLoadWorker(root, script, wire);
    if (operation === "install") {
      const completed =
        inspectInstalledRecoveryGmailSelectedLoadEvidence(input);
      if (canonicalJson(report) !== canonicalJson(completed))
        throw Error(errorCode);
      return completed;
    }
    const completed = completedReport(
      readSelectedLoadInterruptionEvidence(input),
      operation
    );
    if (!report || typeof report !== "object" || Array.isArray(report))
      throw Error(errorCode);
    const { accepted, ...reported } = report as Record<string, unknown>;
    if (
      typeof accepted !== "number" ||
      !Number.isSafeInteger(accepted) ||
      accepted < 0 ||
      canonicalJson(reported) !== canonicalJson(completed)
    )
      throw Error(errorCode);
    return completed;
  } catch (error) {
    throw failure(error);
  } finally {
    input?.recoveryKey.fill(0);
    wire?.fill(0);
  }
}

function invokeRetainedSelectedLoadWorker(
  root: string,
  script: string,
  wire: Buffer
): Promise<unknown> {
  const env: NodeJS.ProcessEnv = {};
  for (const name of [
    "PATH",
    "Path",
    "SystemRoot",
    "SYSTEMROOT",
    "WINDIR",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
  ])
    if (process.env[name] !== undefined) env[name] = process.env[name];
  env.ZIVV_LEDGER_HOME = join(root, "operator");
  const nodeArgs = [
    "--import",
    pathToFileURL(join(root, "bootstrap/module-boundary.mjs")).href,
    "--input-type=module",
    "--eval",
    script,
  ];
  const cwd = join(root, "checkout");
  const deadline = 240_000;
  const run = (jobRunner?: string) =>
    new Promise<unknown>((accept, reject) => {
      const child = spawn(
        jobRunner ?? process.execPath,
        jobRunner
          ? [
              String(process.pid),
              String(deadline),
              process.execPath,
              cwd,
              ...nodeArgs,
            ]
          : nodeArgs,
        {
          cwd,
          env,
          windowsHide: true,
          shell: false,
          stdio: ["pipe", "pipe", "pipe"],
          detached: Boolean(jobRunner) || process.platform !== "win32",
        }
      );
      const output: Buffer[] = [];
      const diagnostic: Buffer[] = [];
      let size = 0;
      let settled = false;
      let overLimit = false;
      let ioFailed = false;
      let stopRequested = false;
      let termination: ReturnType<typeof setTimeout> | undefined;
      let exited:
        | { code: number | null; signal: NodeJS.Signals | null }
        | undefined;
      const unconfirmed =
        "RECOVERY_GMAIL_SELECTED_LOAD_TERMINATION_UNCONFIRMED";

      function finish() {
        if (
          settled ||
          !exited ||
          !(child.stdout.readableEnded || child.stdout.destroyed) ||
          !(child.stderr.readableEnded || child.stderr.destroyed) ||
          !(child.stdin.writableFinished || child.stdin.destroyed)
        )
          return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(termination);

        if (jobRunner) {
          // Native 223 proves that the worker did not start, even if stdin got EPIPE.
          if (!exited.signal && exited.code === 223) {
            reject(failure(Error("RECOVERY_WINDOWS_JOB_RUNNER_SETUP_REFUSED")));
            return;
          }
          if (
            stopRequested ||
            exited.signal ||
            (exited.code !== 0 &&
              exited.code !== 220 &&
              exited.code !== 221 &&
              exited.code !== 222)
          ) {
            reject(failure(Error(unconfirmed)));
            return;
          }
          if (exited.code === 221 || exited.code === 222) {
            reject(failure(Error("RECOVERY_WINDOWS_JOB_RUNNER_STOPPED")));
            return;
          }
        }
        if (
          stopRequested ||
          overLimit ||
          ioFailed ||
          !child.stdin.writableFinished
        ) {
          reject(failure(Error(errorCode)));
          return;
        }
        if (exited.code !== 0 || exited.signal) {
          const text = Buffer.concat(diagnostic).toString("utf8");
          const code = /\{"loadError":"([A-Z0-9_]{1,80})"/.exec(text)?.[1];
          reject(failure(Error(code ?? errorCode)));
          return;
        }
        try {
          accept(
            JSON.parse(
              new TextDecoder("utf-8", { fatal: true }).decode(
                Buffer.concat(output)
              )
            ) as unknown
          );
        } catch {
          reject(failure(Error(errorCode)));
        }
      }

      function stop() {
        if (settled || stopRequested) return;
        stopRequested = true;
        clearTimeout(timer);
        try {
          if (!jobRunner && process.platform !== "win32" && child.pid)
            process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
        child.stdin.destroy();
        termination = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(failure(Error(unconfirmed)));
        }, 10_000);
        finish();
      }

      function collect(chunks: Buffer[], chunk: Buffer) {
        if (overLimit) return;
        size += chunk.length;
        if (size <= 64 * 1024) {
          chunks.push(chunk);
          return;
        }
        overLimit = true;
        // Keep draining bounded memory until the native deadline proves the
        // tree is empty. Forcibly exiting the helper would lose that proof.
        if (!jobRunner) stop();
      }

      function streamFailed() {
        ioFailed = true;
        if (!jobRunner) stop();
        finish();
      }

      child.stdout.on("data", (chunk: Buffer) => collect(output, chunk));
      child.stderr.on("data", (chunk: Buffer) => collect(diagnostic, chunk));
      child.stdout.on("end", finish);
      child.stderr.on("end", finish);
      child.stdin.on("finish", finish);
      child.stdout.on("error", streamFailed);
      child.stderr.on("error", streamFailed);
      child.stdin.on("error", streamFailed);
      child.stdout.on("close", finish);
      child.stderr.on("close", finish);
      child.stdin.on("close", finish);
      child.on("exit", (code, signal) => {
        exited = { code, signal };
        finish();
      });
      child.on("error", () => {
        if (!child.pid) {
          settled = true;
          clearTimeout(timer);
          clearTimeout(termination);
          reject(failure(Error(errorCode)));
        } else stop();
      });
      child.on("close", finish);
      const timer = setTimeout(stop, deadline + (jobRunner ? 20_000 : 0));
      child.stdin.end(wire);
    });
  return process.platform === "win32"
    ? withRecoveryWindowsJobRunner(run)
    : run();
}

function verifyRetainedSelectedLoadCapabilities(
  input: RecoveryGmailSelectedLoadInstallationInput,
  capabilities: readonly (readonly [string, string])[]
): void {
  const { checkpoint } = verifyOperatorRetirementEvidence(input);
  for (const [path, marker] of capabilities)
    if (
      !checkpoint.files.some(
        (file) =>
          file.area === "checkout" &&
          file.path === "dist/lib/ingestion/" + path &&
          file.bytes &&
          Buffer.from(file.bytes, "base64").toString("utf8").includes(marker)
      )
    )
      throw Error("RECOVERY_GMAIL_SELECTED_LOAD_UNSUPPORTED_RUNTIME");
}

function observeInstalledNextLoad({
  prior,
  next,
  admission,
}: RecoveryGmailNextSelectedLoadFrameInput) {
  const { record, tail } = readNextSelectedLoadAdmissionForInstallation(
    prior,
    next,
    admission
  );
  const { target, stage } = selectedLoadAdmissionTailPaths(
    prior.destination,
    tail.runId
  );
  const observed = inspectRecoveryInstalledFile(target, stage, 64 * 1024);
  if (!observed.target || observed.candidate) return undefined;
  if (!observed.target.bytes.equals(admission))
    throw Error("RECOVERY_GMAIL_NEXT_SELECTED_LOAD_ADMISSION_MISMATCH");
  return {
    status: "next-load-admission-installed" as const,
    runId: record.runId,
    admissionSha256: sha256(admission),
    priorLoadFamilySha256: record.priorLoadFamilySha256,
    loadAllowed: false as const,
    captureAllowed: false as const,
    activationAllowed: false as const,
  };
}

function observeNextLoadCompletion({
  prior,
  next,
  admission,
}: RecoveryGmailNextSelectedLoadFrameInput) {
  const { lease, ...report } = inspectNextSelectedLoadCompletion(
    prior,
    next,
    admission
  );
  if (lease.status === "active")
    throw Error("RECOVERY_GMAIL_SELECTED_LOAD_LEASE_ACTIVE");
  if (report.status !== "selected-load-complete" || lease.status !== "released")
    return undefined;
  return { ...report, status: "selected-load-complete" as const };
}

/** Run the exact distinct successor with its original signed admission. */
export async function runOperatorRecoveryGmailNextSelectedLoad(
  operation: Operation,
  supplied: RecoveryGmailNextSelectedLoadFrameInput
) {
  let wire: Buffer | undefined;
  let input: RecoveryGmailNextSelectedLoadFrameInput | undefined;
  try {
    const methods = {
      install: "installRecoveredGmailNextSelectedLoadAdmission",
      execute: "executeRecoveredGmailNextSelectedLoad",
      resume: "resumeRecoveredGmailNextSelectedLoad",
    } as const;
    if (!Object.hasOwn(methods, operation)) throw Error(errorCode);
    wire = encodeRecoveryGmailNextSelectedLoadFrame(supplied);
    input = decodeRecoveryGmailNextSelectedLoadFrame(wire);
    const { prior, next, admission } = input;
    const executorPath = "recovery-gmail-selected-load-executor.js";
    const framingPath = "recovery-gmail-selected-load-next-framing.js";
    verifyRetainedSelectedLoadCapabilities(prior, [
      [executorPath, "recoveryGmailSelectedLoadExecutorVersion = 1"],
      [framingPath, "recoveryGmailNextSelectedLoadFramingVersion = 1"],
    ]);

    if (operation === "resume") {
      let complete;
      try {
        complete = observeNextLoadCompletion(input);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "RECOVERY_GMAIL_SELECTED_LOAD_LEASE_ACTIVE"
        )
          throw error;
        const gap = inspectNextSelectedLoadInterruption(prior, next, admission);
        if (gap.lease.status === "active")
          throw Error("RECOVERY_GMAIL_SELECTED_LOAD_LEASE_ACTIVE");
      }
      if (complete) return complete;
    } else {
      const installed = observeInstalledNextLoad(input);
      if (operation === "install" && installed) return installed;
      if (operation === "execute" && !installed)
        throw Error("RECOVERY_GMAIL_NEXT_SELECTED_LOAD_NOT_INSTALLED");
    }

    const root = resolve(prior.destination);
    const entry = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", executorPath)
    ).href;
    const framing = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", framingPath)
    ).href;
    const script = `
      let input; let frame; const chunks=[];
      try {
        const executor = await import(${JSON.stringify(entry)});
        const framing = await import(${JSON.stringify(framing)});
        if (executor.recoveryGmailSelectedLoadExecutorVersion !== 1 || framing.recoveryGmailNextSelectedLoadFramingVersion !== 1) throw Error('RECOVERY_GMAIL_SELECTED_LOAD_UNSUPPORTED_RUNTIME');
        let size=0;
        for await(const chunk of process.stdin) { if ((size+=chunk.length)>${MAX_RECOVERY_GMAIL_NEXT_SELECTED_LOAD_FRAME_BYTES}) throw Error('INVALID_RECOVERY_GMAIL_NEXT_SELECTED_LOAD_FRAME'); chunks.push(chunk); }
        frame=Buffer.concat(chunks,size); input=framing.decodeRecoveryGmailNextSelectedLoadFrame(frame);
        for(const chunk of chunks) chunk.fill(0);
        const report=await executor[${JSON.stringify(methods[operation])}](input.prior,input.next,input.admission);
        console.log(JSON.stringify(report));
      } catch(error) {
        console.error(JSON.stringify({loadError:error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : '${errorCode}'})); process.exitCode=1;
      } finally { input?.prior.recoveryKey.fill(0); input?.admission.fill(0); frame?.fill(0); for (const chunk of chunks) chunk.fill(0); }
    `;
    const report = await invokeRetainedSelectedLoadWorker(root, script, wire);
    const verified =
      operation === "install"
        ? observeInstalledNextLoad(input)
        : observeNextLoadCompletion(input);
    if (!verified || canonicalJson(report) !== canonicalJson(verified))
      throw Error("RECOVERY_GMAIL_NEXT_SELECTED_LOAD_REPORT_MISMATCH");
    return verified;
  } catch (error) {
    throw failure(error);
  } finally {
    input?.prior.recoveryKey.fill(0);
    input?.admission.fill(0);
    wire?.fill(0);
  }
}

function observeInstalledThirdLoad(
  input: RecoveryGmailThirdSelectedLoadFrameInput
) {
  const {
    status: _observed,
    presence,
    ...evidence
  } = inspectInstalledRecoveryGmailThirdSelectedLoadAdmission(
    input.family,
    input.third,
    input.admission
  );
  if (presence !== "installed") return undefined;
  return { status: "third-load-admission-installed" as const, ...evidence };
}

/** Use the retained worker to install one signed third-admission file only. */
export async function runOperatorRecoveryGmailThirdSelectedLoadInstallation(
  supplied: RecoveryGmailThirdSelectedLoadFrameInput
) {
  let wire: Buffer | undefined;
  let input: RecoveryGmailThirdSelectedLoadFrameInput | undefined;
  try {
    wire = encodeRecoveryGmailThirdSelectedLoadFrame(supplied);
    input = decodeRecoveryGmailThirdSelectedLoadFrame(wire);
    const { prior } = input.family;
    const executorPath = "recovery-gmail-selected-load-executor.js";
    const framingPath = "recovery-gmail-selected-load-third-framing.js";
    verifyRetainedSelectedLoadCapabilities(prior, [
      [executorPath, "recoveryGmailThirdSelectedLoadInstallerVersion = 1"],
      [framingPath, "recoveryGmailThirdSelectedLoadFramingVersion = 1"],
    ]);
    const previous = observeInstalledThirdLoad(input);
    if (previous) return previous;

    const root = resolve(prior.destination);
    const entry = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", executorPath)
    ).href;
    const framing = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", framingPath)
    ).href;
    const script = `
      let input; let frame; const chunks = [];
      try {
        const executor = await import(${JSON.stringify(entry)});
        const framing = await import(${JSON.stringify(framing)});
        if (executor.recoveryGmailThirdSelectedLoadInstallerVersion !== 1 || framing.recoveryGmailThirdSelectedLoadFramingVersion !== 1) throw Error('RECOVERY_GMAIL_SELECTED_LOAD_UNSUPPORTED_RUNTIME');
        let size = 0;
        for await (const chunk of process.stdin) { if ((size += chunk.length) > ${MAX_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_FRAME_BYTES}) throw Error('INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_FRAME'); chunks.push(chunk); }
        frame = Buffer.concat(chunks, size);
        input = framing.decodeRecoveryGmailThirdSelectedLoadFrame(frame);
        for (const chunk of chunks) chunk.fill(0);
        console.log(JSON.stringify(await executor.installRecoveredGmailThirdSelectedLoadAdmission(input)));
      } catch (error) {
        console.error(JSON.stringify({loadError:error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : '${errorCode}'}));
        process.exitCode = 1;
      } finally {
        input?.family.prior.recoveryKey.fill(0);
        input?.family.admission.fill(0);
        input?.admission.fill(0);
        frame?.fill(0);
        for (const chunk of chunks) chunk.fill(0);
      }
    `;
    const report = await invokeRetainedSelectedLoadWorker(root, script, wire);
    const verified = observeInstalledThirdLoad(input);
    if (!verified || canonicalJson(report) !== canonicalJson(verified))
      throw Error("RECOVERY_GMAIL_THIRD_SELECTED_LOAD_REPORT_MISMATCH");
    return verified;
  } catch (error) {
    throw failure(error);
  } finally {
    input?.family.prior.recoveryKey.fill(0);
    input?.family.admission.fill(0);
    input?.admission.fill(0);
    wire?.fill(0);
  }
}

async function runOperatorThirdSelectedLoad(
  supplied: RecoveryGmailThirdSelectedLoadStartFrameInput,
  operation: "execute" | "recover-completion"
) {
  let wire: Buffer | undefined;
  let input: RecoveryGmailThirdSelectedLoadStartFrameInput | undefined;
  try {
    wire = encodeThirdSelectedLoadStartFrame(supplied);
    input = decodeThirdSelectedLoadStartFrame(wire);
    const { prior } = input.input.family;
    const executorPath = "recovery-gmail-selected-load-executor.js";
    const framingPath = "recovery-gmail-selected-load-third-start-framing.js";
    const recovery = operation === "recover-completion";
    const [version, command] = recovery
      ? ([
          "recoveryGmailThirdSelectedLoadCompletionRepairVersion",
          "recoverThirdSelectedLoadCompletion",
        ] as const)
      : ([
          "recoveryGmailThirdSelectedLoadExecutorVersion",
          "executeRecoveredGmailThirdSelectedLoad",
        ] as const);
    verifyRetainedSelectedLoadCapabilities(prior, [
      [executorPath, version + " = 1"],
      [framingPath, "recoveryGmailThirdStartFramingVersion = 1"],
    ]);
    let workerVersion: string = version;
    try {
      return inspectThirdSelectedLoadCompletion(
        input.input,
        input.executionBaseline
      );
    } catch {
      if (recovery) {
        const { report, completionPending } =
          readThirdSelectedLoadCompletionEvidence(
            input.input,
            input.executionBaseline
          );
        if (report.lease.status === "active")
          throw Error("RECOVERY_GMAIL_SELECTED_LOAD_LEASE_ACTIVE");
        if (report.status !== "completion-pending" || !completionPending)
          throw Error("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_COMPLETION");
        if (completionPending.intent.state !== "settled") {
          const required =
            "recoveryGmailThirdSelectedLoadCompletionIntentRepairVersion";
          verifyRetainedSelectedLoadCapabilities(prior, [
            [executorPath, required + " = 1"],
          ]);
          workerVersion = required;
        }
      } else {
        const start = inspectInstalledThirdSelectedLoadExecutionBaseline(
          input.input,
          input.executionBaseline
        );
        if (start.presence !== "installed")
          throw Error("RECOVERY_GMAIL_THIRD_START_NOT_INSTALLED");
      }
    }

    const root = resolve(prior.destination);
    const entry = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", executorPath)
    ).href;
    const framing = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", framingPath)
    ).href;
    const script = `
      let input; let frame; const chunks = [];
      try {
        const executor = await import(${JSON.stringify(entry)});
        const framing = await import(${JSON.stringify(framing)});
        if (executor[${JSON.stringify(workerVersion)}] !== 1 || framing.recoveryGmailThirdStartFramingVersion !== 1) throw Error('RECOVERY_GMAIL_SELECTED_LOAD_UNSUPPORTED_RUNTIME');
        let size = 0;
        for await (const chunk of process.stdin) { if ((size += chunk.length) > ${maxThirdSelectedLoadStartFrameBytes}) throw Error('INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START_FRAME'); chunks.push(chunk); }
        frame = Buffer.concat(chunks, size);
        input = framing.decodeThirdSelectedLoadStartFrame(frame);
        for (const chunk of chunks) chunk.fill(0);
        const result = ${JSON.stringify(recovery)}
          ? await executor[${JSON.stringify(command)}](input)
          : await executor[${JSON.stringify(command)}](input.input, input.executionBaseline);
        console.log(JSON.stringify(result));
      } catch (error) {
        console.error(JSON.stringify({loadError:error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : '${errorCode}'}));
        process.exitCode = 1;
      } finally {
        input?.input.family.prior.recoveryKey.fill(0);
        input?.input.family.admission.fill(0);
        input?.input.admission.fill(0);
        input?.executionBaseline.fill(0);
        frame?.fill(0);
        for (const chunk of chunks) chunk.fill(0);
      }
    `;
    const report = await invokeRetainedSelectedLoadWorker(root, script, wire);
    const verified = inspectThirdSelectedLoadCompletion(
      input.input,
      input.executionBaseline
    );
    if (canonicalJson(report) !== canonicalJson(verified))
      throw Error("RECOVERY_GMAIL_THIRD_EXECUTION_REPORT_MISMATCH");
    return verified;
  } catch (error) {
    throw failure(error);
  } finally {
    input?.input.family.prior.recoveryKey.fill(0);
    input?.input.family.admission.fill(0);
    input?.input.admission.fill(0);
    input?.executionBaseline.fill(0);
    wire?.fill(0);
  }
}

/** Execute once from an exact installed start or verify its released result. */
export function runOperatorRecoveryGmailThirdSelectedLoadExecution(
  input: RecoveryGmailThirdSelectedLoadStartFrameInput
) {
  return runOperatorThirdSelectedLoad(input, "execute");
}

/** Start the attested worker only for a proved, expired completion prefix. */
export function runOperatorRecoveryGmailThirdSelectedLoadCompletionRepair(
  input: RecoveryGmailThirdSelectedLoadStartFrameInput
) {
  return runOperatorThirdSelectedLoad(input, "recover-completion");
}

async function runOperatorThirdSelectedLoadRetry(
  request:
    | {
        kind: "resume" | "rollback";
        input: RecoveryGmailThirdSelectedLoadResumeFrameInput;
      }
    | {
        kind: "successor" | "rollback-next-fence";
        input: RecoveryGmailThirdSelectedLoadSuccessorFrameInput;
      }
    | {
        kind: "backup-continuation";
        input: RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput;
      }
    | {
        kind: "committed-rollback-continuation";
        input: RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput;
      }
    | {
        kind: "backup-next-fence";
        input: RecoveryGmailThirdSelectedLoadBackupNextFenceFrameInput;
      }
) {
  let wire: Buffer | undefined;
  let input:
    | Omit<
        RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput,
        "continuation"
      >
    | undefined;
  let successorBytes: Buffer | undefined;
  let continuationBytes: Buffer | undefined;
  let nextFenceBytes: Buffer | undefined;
  try {
    if (request.kind === "backup-next-fence") {
      wire = encodeThirdSelectedLoadBackupNextFenceFrame(request.input);
      const decoded = decodeThirdSelectedLoadBackupNextFenceFrame(wire);
      input = decoded;
      successorBytes = decoded.successor;
      continuationBytes = decoded.continuation;
      nextFenceBytes = decoded.nextFence;
    } else if (
      request.kind === "backup-continuation" ||
      request.kind === "committed-rollback-continuation"
    ) {
      wire = encodeThirdSelectedLoadBackupContinuationFrame(request.input);
      const decoded = decodeThirdSelectedLoadBackupContinuationFrame(wire);
      input = decoded;
      successorBytes = decoded.successor;
      continuationBytes = decoded.continuation;
    } else if (
      request.kind === "successor" ||
      request.kind === "rollback-next-fence"
    ) {
      wire = encodeThirdSelectedLoadSuccessorFrame(request.input);
      const decoded = decodeThirdSelectedLoadSuccessorFrame(wire);
      input = decoded;
      successorBytes = decoded.successor;
    } else {
      wire = encodeThirdSelectedLoadResumeFrame(request.input);
      input = decodeThirdSelectedLoadResumeFrame(wire);
    }
    const owned = input;
    const { prior } = owned.input.family;
    const executorPath = "recovery-gmail-selected-load-executor.js";
    const committedRollback =
      request.kind === "committed-rollback-continuation";
    const rollbackNext = request.kind === "rollback-next-fence";
    const rollback =
      committedRollback || request.kind === "rollback" || rollbackNext;
    if (
      (rollback && !owned.resumeIntent) ||
      (rollbackNext && !successorBytes) ||
      (committedRollback && !continuationBytes)
    )
      throw Error(errorCode);
    const operation = rollbackNext
      ? {
          framingPath:
            "recovery-gmail-selected-load-third-successor-framing.js",
          framingVersion: "recoveryGmailThirdSuccessorFramingVersion",
          executorVersion:
            "recoveryGmailThirdSelectedLoadRollbackNextFenceVersion",
          decode: "decodeThirdSelectedLoadSuccessorFrame",
          execute: "resumeRecoveredGmailThirdSelectedLoadRollbackNextFence",
          maxBytes: maxThirdSelectedLoadSuccessorFrameBytes,
        }
      : rollback && !committedRollback
        ? {
            framingPath: "recovery-gmail-selected-load-third-resume-framing.js",
            framingVersion: "recoveryGmailThirdResumeFramingVersion",
            executorVersion: "recoveryGmailThirdSelectedLoadRollbackVersion",
            decode: "decodeThirdSelectedLoadResumeFrame",
            execute: "resumeRecoveredGmailThirdSelectedLoadRollback",
            maxBytes: maxThirdSelectedLoadResumeFrameBytes,
          }
        : request.kind === "backup-next-fence"
          ? {
              framingPath:
                "recovery-gmail-selected-load-third-backup-next-fence-framing.js",
              framingVersion: "recoveryGmailThirdBackupNextFenceFramingVersion",
              executorVersion:
                "recoveryGmailThirdSelectedLoadBackupNextFenceVersion",
              decode: "decodeThirdSelectedLoadBackupNextFenceFrame",
              execute: "resumeRecoveredGmailThirdSelectedLoadBackupNextFence",
              maxBytes: maxThirdSelectedLoadBackupNextFenceFrameBytes,
            }
          : request.kind === "backup-continuation" || committedRollback
            ? {
                framingPath:
                  "recovery-gmail-selected-load-third-backup-continuation-framing.js",
                framingVersion:
                  "recoveryGmailThirdBackupContinuationFramingVersion",
                executorVersion: committedRollback
                  ? "recoveryGmailThirdSelectedLoadCommittedRollbackContinuationVersion"
                  : "recoveryGmailThirdSelectedLoadBackupContinuationVersion",
                decode: "decodeThirdSelectedLoadBackupContinuationFrame",
                execute: committedRollback
                  ? "resumeRecoveredGmailThirdSelectedLoadCommittedRollbackContinuation"
                  : "resumeRecoveredGmailThirdSelectedLoadBackupContinuation",
                maxBytes: maxThirdSelectedLoadBackupContinuationFrameBytes,
              }
            : request.kind === "successor"
              ? {
                  framingPath:
                    "recovery-gmail-selected-load-third-successor-framing.js",
                  framingVersion: "recoveryGmailThirdSuccessorFramingVersion",
                  executorVersion:
                    "recoveryGmailThirdSelectedLoadSuccessorVersion",
                  decode: "decodeThirdSelectedLoadSuccessorFrame",
                  execute: "resumeRecoveredGmailThirdSelectedLoadSuccessor",
                  maxBytes: maxThirdSelectedLoadSuccessorFrameBytes,
                }
              : {
                  framingPath:
                    "recovery-gmail-selected-load-third-resume-framing.js",
                  framingVersion: "recoveryGmailThirdResumeFramingVersion",
                  executorVersion:
                    "recoveryGmailThirdSelectedLoadResumeVersion",
                  decode: "decodeThirdSelectedLoadResumeFrame",
                  execute: "resumeRecoveredGmailThirdSelectedLoadResume",
                  maxBytes: maxThirdSelectedLoadResumeFrameBytes,
                };
    verifyRetainedSelectedLoadCapabilities(prior, [
      [executorPath, operation.executorVersion + " = 1"],
      [operation.framingPath, operation.framingVersion + " = 1"],
    ]);
    const successor =
      !rollback && successorBytes && owned.resumeIntent
        ? verifyThirdSelectedLoadRetrySuccessor(
            successorBytes,
            owned.resumeIntent,
            prior.recoveryKey
          )
        : undefined;
    const intent =
      !rollback && owned.resumeIntent
        ? verifyThirdSelectedLoadResumeIntent(
            owned.resumeIntent,
            prior.recoveryKey
          )
        : undefined;
    const verifyCompletion = () =>
      inspectThirdSelectedLoadCompletion(
        owned.input,
        owned.executionBaseline,
        rollback ? undefined : owned.resumeIntent,
        rollback ? undefined : successorBytes,
        committedRollback ? undefined : continuationBytes,
        nextFenceBytes,
        rollback ? owned.resumeIntent : undefined,
        rollbackNext || committedRollback ? successorBytes : undefined,
        committedRollback ? continuationBytes : undefined
      );
    try {
      return verifyCompletion();
    } catch {
      if (committedRollback && owned.resumeIntent && continuationBytes) {
        readThirdSelectedLoadCommittedRollbackEvidence(
          owned.input,
          owned.executionBaseline,
          owned.resumeIntent,
          successorBytes,
          continuationBytes
        );
      } else if (rollbackNext && owned.resumeIntent && successorBytes) {
        readThirdSelectedLoadRollbackNextFenceExecutionEvidence(
          owned.input,
          owned.executionBaseline,
          owned.resumeIntent,
          successorBytes
        );
      } else if (rollback) {
        const { rollbackTail } = readThirdSelectedLoadRollbackEvidence(
          owned.input,
          owned.executionBaseline,
          owned.resumeIntent
        );
        if (!rollbackTail) throw Error(errorCode);
        assertThirdSelectedLoadRollbackCurrent(rollbackTail.intent, Date.now());
      } else if (nextFenceBytes && continuationBytes) {
        readThirdSelectedLoadBackupNextFenceExecutionEvidence(
          owned.input,
          owned.executionBaseline,
          continuationBytes,
          nextFenceBytes,
          owned.resumeIntent,
          successorBytes
        );
      } else if (continuationBytes) {
        const evidence = readThirdSelectedLoadBackupInterruptionEvidence(
          owned.input,
          owned.executionBaseline,
          owned.resumeIntent,
          successorBytes,
          continuationBytes
        );
        if (!evidence.continuationTail) throw Error(errorCode);
        assertThirdSelectedLoadBackupContinuationCurrent(
          evidence.continuationTail.record,
          evidence.backupContinuation,
          Date.now()
        );
      } else if (successor && successorBytes && owned.resumeIntent) {
        const { acquiredRetry } = readThirdSelectedLoadAcquiredRetryEvidence(
          owned.input,
          owned.executionBaseline,
          owned.resumeIntent,
          successorBytes
        );
        if (acquiredRetry.lease.status === "active")
          throw Error("THIRD_SELECTED_LOAD_RETRY_LEASE_NOT_EXPIRED");
        assertThirdSelectedLoadRetrySuccessorCurrent(
          successor,
          acquiredRetry,
          Date.now()
        );
      } else {
        const { gap, lease } = readThirdSelectedLoadInterruptionEvidence(
          owned.input,
          owned.executionBaseline,
          owned.resumeIntent
        );
        const now = Date.now();
        if (!intent || lease.status !== "expired")
          throw Error("THIRD_SELECTED_LOAD_LEASE_NOT_EXPIRED");
        if (
          now < intent.startedAtEpochMs ||
          now >= intent.deadlineEpochMs ||
          canonicalJson(thirdSelectedLoadResumeGap(intent)) !==
            canonicalJson(gap)
        )
          throw Error("INVALID_THIRD_SELECTED_LOAD_RESUME_INTENT");
      }
    }

    const root = resolve(prior.destination);
    const entry = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", executorPath)
    ).href;
    const framing = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", operation.framingPath)
    ).href;
    const script = `
      let input; let frame; const chunks = [];
      try {
        const executor = await import(${JSON.stringify(entry)});
        const framing = await import(${JSON.stringify(framing)});
        if (executor[${JSON.stringify(operation.executorVersion)}] !== 1 || framing[${JSON.stringify(operation.framingVersion)}] !== 1) throw Error('RECOVERY_GMAIL_SELECTED_LOAD_UNSUPPORTED_RUNTIME');
        let size = 0;
        for await (const chunk of process.stdin) { if ((size += chunk.length) > ${operation.maxBytes}) throw Error('INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_RESUME_FRAME'); chunks.push(chunk); }
        frame = Buffer.concat(chunks, size);
        input = framing[${JSON.stringify(operation.decode)}](frame);
        for (const chunk of chunks) chunk.fill(0);
        console.log(JSON.stringify(await executor[${JSON.stringify(operation.execute)}](input)));
      } catch (error) {
        console.error(JSON.stringify({loadError:error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : '${errorCode}'}));
        process.exitCode = 1;
      } finally {
        input?.input.family.prior.recoveryKey.fill(0);
        input?.input.family.admission.fill(0);
        input?.input.admission.fill(0);
        input?.executionBaseline.fill(0);
        input?.resumeIntent?.fill(0);
        input?.successor?.fill(0);
        input?.continuation?.fill(0);
        input?.nextFence?.fill(0);
        frame?.fill(0);
        for (const chunk of chunks) chunk.fill(0);
      }
    `;
    const report = await invokeRetainedSelectedLoadWorker(root, script, wire);
    const verified = verifyCompletion();
    if (canonicalJson(report) !== canonicalJson(verified))
      throw Error("RECOVERY_GMAIL_THIRD_RESUME_REPORT_MISMATCH");
    return verified;
  } catch (error) {
    throw failure(error);
  } finally {
    input?.input.family.prior.recoveryKey.fill(0);
    input?.input.family.admission.fill(0);
    input?.input.admission.fill(0);
    input?.executionBaseline.fill(0);
    input?.resumeIntent?.fill(0);
    successorBytes?.fill(0);
    continuationBytes?.fill(0);
    nextFenceBytes?.fill(0);
    wire?.fill(0);
  }
}

/** Apply the authenticated rollback or reprove its already released result. */
export function runOperatorRecoveryGmailThirdSelectedLoadRollback(
  input: RecoveryGmailThirdSelectedLoadResumeFrameInput
) {
  return runOperatorThirdSelectedLoadRetry({ kind: "rollback", input });
}

/** Apply one signed successor or verify its exactly released rollback result. */
export function runOperatorRecoveryGmailThirdSelectedLoadRollbackNextFence(
  input: RecoveryGmailThirdSelectedLoadSuccessorFrameInput
) {
  return runOperatorThirdSelectedLoadRetry({
    kind: "rollback-next-fence",
    input,
  });
}

/** Finish the authenticated third interruption or return its settled result. */
export function runOperatorRecoveryGmailThirdSelectedLoadResume(
  input: RecoveryGmailThirdSelectedLoadResumeFrameInput
) {
  return runOperatorThirdSelectedLoadRetry({ kind: "resume", input });
}

/** Recheck the signed successor before launching the exact retained worker. */
export function runOperatorRecoveryGmailThirdSelectedLoadSuccessor(
  input: RecoveryGmailThirdSelectedLoadSuccessorFrameInput
) {
  return runOperatorThirdSelectedLoadRetry({ kind: "successor", input });
}

/** Continue a committed third load and verify the released result on readback. */
export function runOperatorRecoveryGmailThirdSelectedLoadBackupContinuation(
  input: RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput
) {
  return runOperatorThirdSelectedLoadRetry({
    kind: "backup-continuation",
    input,
  });
}

/** Complete a previously committed rollback or verify its released result. */
export function runOperatorRecoveryGmailThirdSelectedLoadCommittedRollbackContinuation(
  input: RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput
) {
  return runOperatorThirdSelectedLoadRetry({
    kind: "committed-rollback-continuation",
    input,
  });
}

/** Apply the signed next fence or verify its already released completion. */
export function runOperatorRecoveryGmailThirdSelectedLoadBackupNextFence(
  input: RecoveryGmailThirdSelectedLoadBackupNextFenceFrameInput
) {
  return runOperatorThirdSelectedLoadRetry({
    kind: "backup-next-fence",
    input,
  });
}

function observeInstalledThirdStart({
  input,
  executionBaseline,
}: RecoveryGmailThirdSelectedLoadStartFrameInput) {
  const {
    status: _observed,
    presence,
    ...report
  } = inspectInstalledThirdSelectedLoadExecutionBaseline(
    input,
    executionBaseline
  );
  if (presence !== "installed") return undefined;
  return { status: "third-load-start-installed" as const, ...report };
}

/** Use the retained worker to install only an authenticated third start baseline. */
export async function runOperatorRecoveryGmailThirdStartInstallation(
  supplied: RecoveryGmailThirdSelectedLoadStartFrameInput
) {
  let wire: Buffer | undefined;
  let input: RecoveryGmailThirdSelectedLoadStartFrameInput | undefined;
  try {
    wire = encodeThirdSelectedLoadStartFrame(supplied);
    input = decodeThirdSelectedLoadStartFrame(wire);
    const { prior } = input.input.family;
    const executorPath = "recovery-gmail-selected-load-executor.js";
    const framingPath = "recovery-gmail-selected-load-third-start-framing.js";
    verifyRetainedSelectedLoadCapabilities(prior, [
      [executorPath, "recoveryGmailThirdStartInstallerVersion = 1"],
      [framingPath, "recoveryGmailThirdStartFramingVersion = 1"],
    ]);
    const previous = observeInstalledThirdStart(input);
    if (previous) return previous;

    const root = resolve(prior.destination);
    const entry = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", executorPath)
    ).href;
    const framing = pathToFileURL(
      join(root, "checkout/dist/lib/ingestion", framingPath)
    ).href;
    const script = `
      let input; let frame; const chunks = [];
      try {
        const executor = await import(${JSON.stringify(entry)});
        const framing = await import(${JSON.stringify(framing)});
        if (executor.recoveryGmailThirdStartInstallerVersion !== 1 || framing.recoveryGmailThirdStartFramingVersion !== 1) throw Error('RECOVERY_GMAIL_SELECTED_LOAD_UNSUPPORTED_RUNTIME');
        let size = 0;
        for await (const chunk of process.stdin) { if ((size += chunk.length) > ${maxThirdSelectedLoadStartFrameBytes}) throw Error('INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START_FRAME'); chunks.push(chunk); }
        frame = Buffer.concat(chunks, size);
        input = framing.decodeThirdSelectedLoadStartFrame(frame);
        for (const chunk of chunks) chunk.fill(0);
        console.log(JSON.stringify(await executor.installRecoveredGmailThirdSelectedLoadStart(input)));
      } catch (error) {
        console.error(JSON.stringify({loadError:error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : '${errorCode}'}));
        process.exitCode = 1;
      } finally {
        input?.input.family.prior.recoveryKey.fill(0);
        input?.input.family.admission.fill(0);
        input?.input.admission.fill(0);
        input?.executionBaseline.fill(0);
        frame?.fill(0);
        for (const chunk of chunks) chunk.fill(0);
      }
    `;
    const report = await invokeRetainedSelectedLoadWorker(root, script, wire);
    const verified = observeInstalledThirdStart(input);
    if (!verified || canonicalJson(report) !== canonicalJson(verified))
      throw Error("RECOVERY_GMAIL_THIRD_START_REPORT_MISMATCH");
    return verified;
  } catch (error) {
    throw failure(error);
  } finally {
    input?.input.family.prior.recoveryKey.fill(0);
    input?.input.family.admission.fill(0);
    input?.input.admission.fill(0);
    input?.executionBaseline.fill(0);
    wire?.fill(0);
  }
}
