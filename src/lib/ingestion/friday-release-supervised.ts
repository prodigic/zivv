import { dirname, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { runRecoveryWorkerProcess } from "./recovery-worker-process.js";
import { withRecoveryWindowsJobRunner } from "./recovery-windows-job-runner.js";
import {
  continueFridayRelease,
  parseFridayReleaseConfig,
  type FridayReleaseReport,
} from "./friday-release-continuation.js";

const inputLimit = 20 * 1024;
function invalid(): never {
  throw Error("FRIDAY_RELEASE_WORKER_INPUT_INVALID");
}
function decode(bytes: Buffer) {
  try {
    if (!bytes.length || bytes.length > inputLimit) return invalid();
    const value = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    );
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).sort().join(",") !== "config,root" ||
      typeof value.root !== "string" ||
      value.root.length > 4096 ||
      !isAbsolute(value.root)
    )
      return invalid();
    return {
      root: value.root as string,
      config: parseFridayReleaseConfig(
        Buffer.from(JSON.stringify(value.config))
      ),
    };
  } catch {
    return invalid();
  }
}

/** Bounded native protocol; configuration has no credentials or executable hooks. */
export async function readFridayReleaseWorkerInput(
  stream: AsyncIterable<Uint8Array>
) {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const raw of stream) {
      size += raw.byteLength;
      if (size > inputLimit) return invalid();
      chunks.push(Buffer.from(raw));
    }
    if (!size) return invalid();
    return Buffer.concat(chunks, size);
  } finally {
    for (const chunk of chunks) chunk.fill(0);
  }
}

/** Fixed child entry shares the maintained continuation, not a separate pipeline. */
export async function runFridayReleaseWorker(bytes: Buffer) {
  const input = decode(bytes);
  return continueFridayRelease(input.root, input.config);
}

function readReport(bytes: Buffer, editionId: string): FridayReleaseReport {
  try {
    if (!bytes.length || bytes.length > 4096) throw Error();
    const report = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    );
    const allowed = [
      "editionId",
      "status",
      "stage",
      "runId",
      "candidateId",
      "reason",
      "draftsSha256",
      "backupScope",
      "recoveryGap",
      "archiveAttention",
      "draftsAttention",
    ];
    if (
      !report ||
      typeof report !== "object" ||
      Array.isArray(report) ||
      Object.keys(report).some((name) => !allowed.includes(name)) ||
      report.editionId !== editionId ||
      !["pending", "prepared", "completed", "attention-required"].includes(
        report.status
      ) ||
      ![
        "load",
        "archive",
        "candidate",
        "drafts",
        "publication",
        "backup",
      ].includes(report.stage)
    )
      throw Error();
    for (const field of ["runId", "candidateId", "draftsSha256"])
      if (
        report[field] !== undefined &&
        (typeof report[field] !== "string" ||
          !/^[a-f0-9]{64}$/.test(report[field]))
      )
        throw Error();
    for (const field of ["reason", "recoveryGap", "archiveAttention"])
      if (
        report[field] !== undefined &&
        (typeof report[field] !== "string" ||
          !/^[A-Z][A-Z0-9_]{2,95}$/.test(report[field]))
      )
        throw Error();
    if (
      report.draftsAttention !== undefined &&
      (report.draftsAttention !== "FRIDAY_DRAFT_BROWSER_UNAVAILABLE" ||
        report.draftsSha256 !== undefined ||
        report.status === "prepared")
    )
      throw Error();
    if (
      report.backupScope !== undefined &&
      !["operator-capsule", "catalog-weekly"].includes(report.backupScope)
    )
      throw Error();
    if (
      report.status === "completed" &&
      (report.stage !== "backup" ||
        !report.candidateId ||
        !report.runId ||
        (!report.draftsSha256 && !report.draftsAttention) ||
        !report.backupScope)
    )
      throw Error();
    return report as FridayReleaseReport;
  } catch {
    throw Error("FRIDAY_RELEASE_WORKER_REPORT_UNVERIFIED");
  }
}

/** Own and reap the complete native worker tree; never pass ambient Node/Git hooks. */
export async function continueFridayReleaseInWindowsJob(
  root: string,
  configBytes: Buffer,
  deadlineMs: number
) {
  if (
    !Number.isSafeInteger(deadlineMs) ||
    deadlineMs < 1 ||
    deadlineMs > 600000
  )
    throw Error("FRIDAY_RELEASE_WORKER_BUDGET_INVALID");
  const config = parseFridayReleaseConfig(configBytes);
  const frame = Buffer.from(JSON.stringify({ root, config }));
  decode(frame);
  const worker = fileURLToPath(
    new URL("../../../scripts/friday-release-worker.js", import.meta.url)
  );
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
    "ZIVV_LEDGER_HOME",
    "ZIVV_CONTROLLED_PUBLISHING",
    "ZIVV_MANUAL_PUBLISHER_JOINED",
    "GITHUB_TOKEN",
  ])
    if (process.env[name] !== undefined) env[name] = process.env[name];
  try {
    const result = await withRecoveryWindowsJobRunner((jobRunner) =>
      runRecoveryWorkerProcess({
        cwd: dirname(dirname(worker)),
        env,
        nodeArgs: [worker],
        input: frame,
        deadlineMs,
        jobRunner,
      })
    );
    if (result.status === "setup-refused")
      throw Error("FRIDAY_RELEASE_WORKER_SETUP_REFUSED");
    if (result.status === "stopped")
      throw Error("FRIDAY_RELEASE_WORKER_STOPPED");
    if (result.status === "termination-unconfirmed")
      throw Error("FRIDAY_RELEASE_WORKER_TERMINATION_UNCONFIRMED");
    if (result.status !== "exited" || result.code !== 0 || result.signal)
      throw Error("FRIDAY_RELEASE_WORKER_FAILED");
    return readReport(result.stdout, config.editionId);
  } finally {
    frame.fill(0);
  }
}
