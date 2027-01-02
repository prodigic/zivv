import { selectedLoadCliDiagnostic } from "./fixtures/native-child-diagnostic.js";
import { verifyThirdSelectedLoadCommittedRollbackContinuation } from "../../lib/ingestion/recovery-gmail-selected-load-third-committed-rollback-continuation.js";
import { spawn, spawnSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { CURRENT_STEVE_IMPORTER } from "../../lib/ingestion/steve-import-review.js";
import { decryptLedgerSnapshot } from "../../lib/ingestion/encrypted-backup.js";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  renameSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import {
  canonicalJson,
  ledgerDigest,
  readCanonicalSqliteLedgerReadOnly,
} from "../../lib/ingestion/sqlite-store.js";
import {
  readWeeklyJournalRecoverySnapshotReadOnly,
  validateWeeklyJournalRecoverySnapshot,
} from "../../lib/ingestion/weekly-run-journal.js";
import { createRecoveryGmailCaptureRuntimeFixture } from "./fixtures/recovery-gmail-capture-runtime-fixture.js";
import { inspectThirdRecoveryGmailSelectedLoad } from "../../lib/ingestion/recovery-gmail-selected-load-third-inspection.js";
import {
  createRecoveryGmailThirdSelectedLoadAdmission,
  authenticateRecoveryGmailThirdSelectedLoadAdmission,
  inspectInstalledRecoveryGmailThirdSelectedLoadAdmission,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-admission.js";
import {
  runOperatorRecoveryGmailThirdSelectedLoadInstallation,
  runOperatorRecoveryGmailThirdSelectedLoadExecution,
  runOperatorRecoveryGmailThirdStartInstallation,
} from "../../lib/ingestion/recovery-gmail-selected-load-launcher.js";
import { inspectThirdSelectedLoadCompletion } from "../../lib/ingestion/recovery-gmail-selected-load-third-completion.js";
import {
  verifyThirdSelectedLoadResumeIntent,
  verifyThirdSelectedLoadRollbackIntent,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js";
import { verifyThirdSelectedLoadRetrySuccessor } from "../../lib/ingestion/recovery-gmail-selected-load-third-retry-successor.js";
import { verifyThirdSelectedLoadRollbackNextFence } from "../../lib/ingestion/recovery-gmail-selected-load-third-rollback-next-fence.js";
import { verifyThirdSelectedLoadBackupNextFence } from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-next-fence.js";
import { verifyThirdSelectedLoadBackupContinuation } from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-continuation.js";
import {
  readSettledSelectedLoadHistory,
  selectedLoadBackupPath,
} from "../../lib/ingestion/recovery-gmail-selected-load-historical-predecessor.js";
import { readSelectedLoadEntry } from "../../lib/ingestion/recovery-gmail-selected-load-physical-reader.js";
import { readNextSelectedLoadCompletionEvidence } from "../../lib/ingestion/recovery-gmail-selected-load-next-replay.js";
import {
  prepareThirdSelectedLoadExecutionBaseline,
  inspectInstalledThirdSelectedLoadExecutionBaseline,
  readThirdSelectedLoadPlanFromHistory,
  authenticateThirdSelectedLoadExecutionBaseline,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-start.js";
import { readThirdSelectedLoadPredecessorHistory } from "../../lib/ingestion/recovery-gmail-selected-load-third-history.js";
import { encodeRecoveryGmailThirdSelectedLoadFrame } from "../../lib/ingestion/recovery-gmail-selected-load-third-framing.js";
import { encodeThirdSelectedLoadStartFrame } from "../../lib/ingestion/recovery-gmail-selected-load-third-start-framing.js";
import { encodeThirdSelectedLoadResumeFrame } from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-framing.js";
import { encodeThirdSelectedLoadBackupContinuationFrame } from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-continuation-framing.js";
import { encodeThirdSelectedLoadSuccessorFrame } from "../../lib/ingestion/recovery-gmail-selected-load-third-successor-framing.js";
import { openPreparedRuntimeForAdmission } from "../../lib/ingestion/recovery-runtime.js";
import { signSelectedThirdLoadExecutionBaseline } from "../../lib/ingestion/recovery-gmail-execution-baseline.js";

vi.setConfig({ testTimeout: 1_200_000 });

it("prepares, installs, loads and replays one distinct retained receipt through the operator CLI", () =>
  rehearseThirdSelectedLoad("complete"));

it("recovers a third postcommit interruption through both staged retry crashes", () =>
  rehearseThirdSelectedLoad("staged-retry"));

it("executes the signed successor of an expired third retry", () =>
  rehearseThirdSelectedLoad("acquired-retry"));

it(
  "adopts an exact flushed backup, survives a second stop and replays completion",
  { timeout: 1_380_000 },
  () => rehearseThirdSelectedLoad("backup-flushed")
);

it(
  "reuses an installed backup and replays continuation completion",
  { timeout: 1_380_000 },
  () => rehearseThirdSelectedLoad("backup-installed")
);

it.skipIf(process.platform !== "win32")(
  "finishes an interrupted backup continuation through the exact next fence",
  { timeout: 1_560_000 },
  () => rehearseThirdSelectedLoad("backup-continuation-acquired")
);

it(
  "recovers a third completion prefix after its owner expires",
  { timeout: 1_380_000 },
  () => rehearseThirdSelectedLoad("completion-prefix")
);
for (const [scenario, title] of [
  ["completion-before-intent", "recovers a third completion before its intent"],
  ["completion-intent-partial", "recovers a partial third completion intent"],
] as const) {
  it(title, { timeout: 1_380_000 }, () => rehearseThirdSelectedLoad(scenario));
}
it("inspects a third load rolled back before catalog commit", () =>
  rehearseThirdSelectedLoad("third-rollback"));

it("resumes the exact third precommit rollback", { timeout: 1_380_000 }, () =>
  rehearseThirdSelectedLoad("third-rollback-writer")
);

it(
  "recovers staged third rollback intent across worker stops",
  { timeout: 1_380_000 },
  () => rehearseThirdSelectedLoad("third-rollback-staged")
);

it(
  "inspects an acquired third rollback without reusing its fence",
  { timeout: 1_380_000 },
  () => rehearseThirdSelectedLoad("third-rollback-acquired")
);

it(
  "prepares the exact successor of an acquired third rollback",
  { timeout: 1_560_000 },
  () => rehearseThirdSelectedLoad("third-rollback-acquired-next-fence")
);

it(
  "executes the next fence of an acquired third rollback",
  { timeout: 1_560_000 },
  () => rehearseThirdSelectedLoad("third-rollback-acquired-next-fence-writer")
);

it(
  "inspects a committed third rollback interruption",
  { timeout: 1_380_000 },
  () => rehearseThirdSelectedLoad("third-rollback-committed")
);

it(
  "prepares a continuation for a committed third rollback",
  { timeout: 1_560_000 },
  () => rehearseThirdSelectedLoad("third-rollback-committed-continuation")
);

it(
  "finishes a committed third rollback without a second import",
  { timeout: 1_560_000 },
  () =>
    rehearseThirdSelectedLoad("third-rollback-committed-continuation-writer")
);

it(
  "finishes a committed third rollback after its signed successor",
  { timeout: 1_680_000 },
  () => rehearseThirdSelectedLoad("third-rollback-committed-successor")
);

async function stopThirdSelectedLoadTestChild(
  root: string,
  script: string,
  marker: string,
  frame: Buffer,
  allowGuardedRelease = false
) {
  const bootstrap = pathToFileURL(
    join(root, "bootstrap/module-boundary.mjs")
  ).href;
  const child = spawn(
    process.execPath,
    ["--import", bootstrap, "--input-type=module", "--eval", script],
    {
      cwd: join(root, "checkout"),
      env: { ...process.env, ZIVV_LEDGER_HOME: join(root, "operator") },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    }
  );
  let stdout = "",
    stderr = "",
    markerSeen = false,
    killed = false,
    timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, 180_000);
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
    if (!markerSeen && stdout.split(/\r?\n/).includes(marker)) {
      markerSeen = true;
      if (!allowGuardedRelease) killed = child.kill("SIGKILL");
    }
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(0, 2048);
  });
  const ended = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolveExit, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolveExit({ code, signal }));
  });
  child.stdin.on("error", () => {});
  child.stdin.end(frame);
  let exit: { code: number | null; signal: NodeJS.Signals | null };
  try {
    exit = await ended;
  } finally {
    clearTimeout(timer);
  }
  if (!markerSeen || killed === allowGuardedRelease || timedOut)
    console.error("THIRD_LOAD_CHILD_DIAGNOSTIC", marker, stderr);
  expect(timedOut).toBe(false);
  expect(markerSeen).toBe(true);
  expect(killed).toBe(!allowGuardedRelease);
  if (allowGuardedRelease) expect(exit.code).toBe(1);
  expect(exit.signal).not.toBe("SIGABRT");
  expect(exit.code).not.toBe(134);
  expect(exit.code).not.toBe(3);
  expect(exit.code === null || exit.code !== 0).toBe(true);
}

async function rehearseThirdSelectedLoad(
  scenario:
    | "complete"
    | "staged-retry"
    | "acquired-retry"
    | "backup-flushed"
    | "backup-installed"
    | "backup-continuation-acquired"
    | "completion-prefix"
    | "completion-before-intent"
    | "completion-intent-partial"
    | "third-rollback"
    | "third-rollback-writer"
    | "third-rollback-staged"
    | "third-rollback-acquired"
    | "third-rollback-acquired-next-fence"
    | "third-rollback-acquired-next-fence-writer"
    | "third-rollback-committed"
    | "third-rollback-committed-continuation"
    | "third-rollback-committed-continuation-writer"
    | "third-rollback-committed-successor"
) {
  const timingEnabled = process.env.ZIVV_PROFILE_SELECTED_LOAD === "1";
  const fixtureStarted = performance.now();
  const fixture = await createRecoveryGmailCaptureRuntimeFixture({
    loadableSource: true,
    additionalReadyEdition: true,
    thirdReadyEdition: true,
  });

  if (timingEnabled)
    console.error(
      "ZIVV_TEST_TIMING",
      JSON.stringify({
        schemaVersion: 1,
        area: "third-selected-load",
        scenario,
        phase: "common-fixture",
        elapsedMs: Math.round(performance.now() - fixtureStarted),
      })
    );
  let preserve = true;
  try {
    const root = fixture.input.destination;
    const ready = fixture.nextReady!;
    expect(ready).toBeDefined();
    const third = fixture.thirdReady!;
    expect(third).toBeDefined();
    const first = fixture.sourceReceipts.find(
      ({ receipt }) => receipt.messageId === "a1"
    )!.receipt;
    const firstSelector = {
      batchId: ready.originalBatchId,
      messageId: first.messageId,
      rawSha256: first.rawSha256,
      receiptId: first.receiptId,
    };
    const nextSelector = {
      batchId: ready.nextBatchId,
      messageId: ready.receipt.messageId,
      rawSha256: ready.receipt.rawSha256,
      receiptId: ready.receipt.receiptId,
    };
    expect(nextSelector.receiptId).not.toBe(firstSelector.receiptId);
    const firstFile = join(fixture.base, "first-selector.json");
    const nextFile = join(fixture.base, "next-selector.json");
    const admissionFile = join(fixture.base, "next-admission.json");
    writeFileSync(firstFile, canonicalJson(firstSelector) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    writeFileSync(nextFile, canonicalJson(nextSelector) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    const common = [
      "--file",
      join(fixture.base, "retired-operator.enc"),
      "--key",
      join(fixture.base, "fixture-recovery-key.base64"),
      "--receipt",
      join(fixture.base, "retired-operator.enc.retirement.json"),
      "--destination",
      root,
      "--npm-cli",
      fixture.input.npmCli,
      "--selector-file",
      firstFile,
    ];
    const nextArgs = [...common, "--next-selector-file", nextFile];
    const run = (command: string, args: string[]) => {
      const result = spawnSync(
        process.execPath,
        [resolve("scripts/operator-recovery.js"), command, ...args],
        {
          cwd: resolve("."),
          encoding: "utf8",
          windowsHide: true,
          timeout: 600_000,
          maxBuffer: 128 * 1024,
        }
      );
      expect(result.error).toBeUndefined();
      for (const value of [
        fixture.base,
        root,
        fixture.input.recoveryKey.toString("base64"),
      ])
        expect(result.stdout + result.stderr).not.toContain(value);
      return result;
    };
    let thirdStartEpochMs: number | undefined;
    const success = (command: string, args: string[]) => {
      const started = performance.now();
      const result = run(command, args);
      const elapsed = Math.round(performance.now() - started);
      if (timingEnabled)
        console.error(
          "ZIVV_TEST_TIMING",
          JSON.stringify({
            schemaVersion: 1,
            area: "third-selected-load",
            scenario,
            phase: command,
            elapsedMs: elapsed,
            exitCode: result.status,
          })
        );
      const code = selectedLoadCliDiagnostic(result.stderr);
      expect(
        result.status,
        `${command} failed after ${elapsed} ms (${code})${command === "execute-third-selected-load" && thirdStartEpochMs !== undefined ? `; signed-start age ${Date.now() - thirdStartEpochMs} ms` : ""}`
      ).toBe(0);
      const report = JSON.parse(result.stdout.trim()) as Record<
        string,
        unknown
      >;
      expect(report.command).toBe(command);
      return report;
    };
    const firstInstalled = success("install-selected-load", common);
    const firstResult = success("execute-selected-load", common);
    expect(firstResult).toMatchObject({
      status: "selected-load-complete",
      runId: firstInstalled.runId,
      generation: 2,
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
    });
    const inspected = success("inspect-next-selected-load", nextArgs);
    expect(inspected).toMatchObject({
      status: "next-selected-load-inspected",
      previousRunId: firstResult.runId,
      generation: 2,
      activationAllowed: false,
      loadAllowed: false,
    });
    expect(inspected.runId).not.toBe(firstResult.runId);

    const unsafeAdmission = join(root, "unsafe-admission.json");
    const unsafe = run("prepare-next-selected-load", [
      ...nextArgs,
      "--admission-file",
      unsafeAdmission,
    ]);
    expect(unsafe.status).toBe(1);
    expect(unsafe.stdout).toBe("");
    expect(existsSync(unsafeAdmission)).toBe(false);

    const withAdmission = [...nextArgs, "--admission-file", admissionFile];
    const prepared = success("prepare-next-selected-load", withAdmission);
    expect(prepared).toMatchObject({
      status: "next-load-admission-prepared",
      runId: inspected.runId,
    });
    const bytes = readFileSync(admissionFile);
    expect(bytes.length).toBeGreaterThan(0);
    expect(bytes.length).toBeLessThanOrEqual(65_536);
    const preparedAgain = success("prepare-next-selected-load", withAdmission);
    expect(preparedAgain).toEqual(prepared);
    expect(readFileSync(admissionFile)).toEqual(bytes);

    const premature = run("execute-next-selected-load", withAdmission);
    expect(premature.status).toBe(1);
    expect(premature.stdout).toBe("");
    const tampered = join(fixture.base, "tampered-admission.json");
    const signed = JSON.parse(bytes.toString("utf8")) as {
      signature: string;
    };
    signed.signature =
      (signed.signature.startsWith("0") ? "1" : "0") +
      signed.signature.slice(1);
    const altered = Buffer.from(canonicalJson(signed) + "\n");
    writeFileSync(tampered, altered, { flag: "wx", mode: 0o600 });
    const refused = run("install-next-selected-load", [
      ...nextArgs,
      "--admission-file",
      tampered,
    ]);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(readFileSync(admissionFile)).toEqual(bytes);

    const installed = success("install-next-selected-load", withAdmission);
    expect(installed).toMatchObject({
      status: "next-load-admission-installed",
      runId: inspected.runId,
    });
    expect(success("install-next-selected-load", withAdmission)).toEqual(
      installed
    );
    const loaded = success("execute-next-selected-load", withAdmission);
    expect(loaded).toMatchObject({
      status: "selected-load-complete",
      runId: inspected.runId,
      generation: 3,
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
      resultSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      ledgerRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    const catalogPath = join(root, "operator/ledger.sqlite");
    const journalPath = join(root, "operator/weekly-runs.sqlite");
    const catalog = readCanonicalSqliteLedgerReadOnly(catalogPath);
    const journal = readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
    const replay = success("resume-next-selected-load", withAdmission);
    expect(replay).toEqual({
      ...loaded,
      command: "resume-next-selected-load",
    });
    expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
    expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
      journal
    );
    expect(readFileSync(admissionFile)).toEqual(bytes);

    const composedArgs = [
      ...withAdmission,
      "--cutoff",
      new Date().toISOString(),
    ];
    const audit = success("inspect-composed-gmail-obligations", composedArgs);
    expect(audit).toMatchObject({
      status: "composed-gmail-obligations-inspected",
      generation: 3,
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
      freezeAllowed: false,
      blockingBatchCount: expect.any(Number),
    });
    const batches = audit.batches as Array<{
      batchId: string;
      firstSavedAtEpochMs: number;
      messages: Array<{
        messageSha256: string;
        status: string;
        receiptId?: string;
        loadRunIds?: string[];
      }>;
    }>;
    const messageHash = (id: string) =>
      createHash("sha256").update(id).digest("hex");
    const messages = batches.flatMap((batch) => batch.messages);
    expect(
      messages.filter((message) => message.status === "loaded")
    ).toHaveLength(2);
    expect(messages).toContainEqual(
      expect.objectContaining({
        messageSha256: messageHash(first.messageId),
        status: "loaded",
        receiptId: first.receiptId,
        loadRunIds: [firstResult.runId],
      })
    );
    expect(messages).toContainEqual(
      expect.objectContaining({
        messageSha256: messageHash(ready.receipt.messageId),
        status: "loaded",
        receiptId: ready.receipt.receiptId,
        loadRunIds: [loaded.runId],
      })
    );
    expect(messages).toContainEqual({
      messageSha256: messageHash("b1"),
      status: "capture-pending",
    });
    const thirdBatch = batches.find((batch) => batch.batchId === third.batchId);
    expect(thirdBatch).toBeDefined();
    expect(thirdBatch!.messages).toContainEqual(
      expect.objectContaining({
        messageSha256: messageHash("f1"),
        status: "load-pending",
        receiptId: third.receipt.receiptId,
        deliveryId: third.receipt.deliveryId,
        sourceSha256: third.receipt.sourceSha256,
        firstObservedAtEpochMs: third.receipt.firstObservedAtEpochMs,
        loadRunIds: [],
      })
    );
    expect(audit.blockingBatchCount).toBe(2);
    const earliest = Math.min(
      ...batches.map((batch) => batch.firstSavedAtEpochMs)
    );
    expect(Number.isSafeInteger(earliest)).toBe(true);
    const boundary = success("inspect-composed-gmail-obligations", [
      ...withAdmission,
      "--cutoff",
      new Date(earliest).toISOString(),
    ]);
    expect(boundary).toMatchObject({
      status: "composed-gmail-obligations-inspected",
      cutoffEpochMs: earliest,
      blockingBatchCount: 0,
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
      freezeAllowed: false,
    });
    expect(boundary.batches).toEqual(batches);

    const resultFile = join(
      root,
      "recovery-gmail-load",
      String(loaded.runId),
      "load-result.json"
    );
    const resultBytes = readFileSync(resultFile);
    const family = {
      prior: { ...fixture.input, selector: firstSelector },
      next: nextSelector,
      admission: bytes,
    };
    const thirdSelector = {
      batchId: third.batchId,
      messageId: third.receipt.messageId,
      rawSha256: third.receipt.rawSha256,
      receiptId: third.receipt.receiptId,
    };
    const completed = readNextSelectedLoadCompletionEvidence(
      family.prior,
      family.next,
      family.admission
    );
    expect(completed.report.lease.status).toBe("released");
    const digest = (value: string | Buffer) =>
      createHash("sha256").update(value).digest("hex");
    if (scenario === "complete") {
      const identity = {
        runId: completed.report.runId,
        admissionSha256: completed.report.admissionSha256,
        executionBaselineSha256:
          completed.completionIdentity!.executionBaselineSha256,
        priorFamilySha256: completed.completionIdentity!.priorFamilySha256,
        ledgerRevision: completed.report.ledgerRevision,
        generation: completed.report.generation,
      };
      // The live backup may already belong to a later generation. History must
      // reconstruct without consulting it, while reading every retained entry
      // through the stable physical reader.
      const historyEntries = completed.physicalEntries.filter(
        (entry) => entry.path !== selectedLoadBackupPath
      );
      const entryMap = new Map(
        historyEntries.map((entry) => [entry.path, entry])
      );
      const read = (path: string, limit: number) =>
        readSelectedLoadEntry(root, entryMap.get(path), limit);
      const historyInput = {
        root,
        entries: historyEntries,
        read,
        key: fixture.input.recoveryKey,
        identity,
      };
      const history = readSettledSelectedLoadHistory(historyInput);
      expect(history.catalog).toEqual(catalog);
      expect(history.journal).toEqual(journal);
      expect(history.snapshot).toEqual(
        readFileSync(join(root, selectedLoadBackupPath))
      );
      expect(history.resultSha256).toBe(completed.report.resultSha256);
      expect(history.historyManifestSha256).toBe(
        completed.completionIdentity!.historyManifestSha256
      );
      expect(history.loadAllowed).toBe(false);
      expect(() =>
        readSettledSelectedLoadHistory({
          ...historyInput,
          identity: { ...identity, ledgerRevision: "f".repeat(64) },
        })
      ).toThrow();
      const resultPath = `recovery-gmail-load/${identity.runId}/load-result.json`;
      const missingResultEntries = historyEntries.filter(
        (entry) => entry.path !== resultPath
      );
      expect(() =>
        readSettledSelectedLoadHistory({
          ...historyInput,
          entries: missingResultEntries,
        })
      ).toThrow();
      const historyPath = historyEntries.find(
        (entry) =>
          entry.kind === "file" &&
          entry.path.startsWith(
            `recovery-gmail-load/${identity.runId}/history-`
          )
      )!.path;
      expect(() =>
        readSettledSelectedLoadHistory({
          ...historyInput,
          read: (path, limit) => {
            const value = read(path, limit);
            if (path === historyPath) value[0] ^= 1;
            return value;
          },
        })
      ).toThrow();
    }
    const expectedPrefix = digest(
      canonicalJson({
        domain: "zivv-recovery-gmail-selected-load-prefix/v1",
        firstLoadFamilySha256: completed.completionIdentity!.priorFamilySha256,
        second: {
          runId: completed.report.runId,
          admissionSha256: completed.report.admissionSha256,
          executionBaselineSha256:
            completed.completionIdentity!.executionBaselineSha256,
          historyManifestSha256:
            completed.completionIdentity!.historyManifestSha256,
          resultSha256: completed.report.resultSha256,
        },
        catalogSha256: completed.report.ledgerRevision,
        generation: completed.report.generation,
        journalSha256: digest(completed.observedJournal),
        inventorySha256: digest(canonicalJson(completed.physicalEntries)),
      })
    );
    const thirdInspection = inspectThirdRecoveryGmailSelectedLoad(
      family,
      thirdSelector
    );
    expect(thirdInspection).toMatchObject({
      status: "third-selected-load-inspected",
      previousRunId: loaded.runId,
      generation: 3,
      catalogSha256: loaded.ledgerRevision,
      journalSha256: digest(journal),
      completedPrefixSha256: expectedPrefix,
      physicalValidationRequired: true,
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
      freezeAllowed: false,
    });
    for (const hash of [
      thirdInspection.completedPrefixSha256,
      thirdInspection.inventorySha256,
      thirdInspection.anchorBaselineSha256,
      thirdInspection.selectionSha256,
      thirdInspection.captureFamilySha256,
      thirdInspection.runId,
      thirdInspection.reportSha256,
    ])
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(thirdInspection.importRunId).toMatch(
      new RegExp(`^${CURRENT_STEVE_IMPORTER}-[a-f0-9]{64}$`)
    );
    expect(thirdInspection.runId).not.toBe(firstResult.runId);
    expect(thirdInspection.runId).not.toBe(loaded.runId);
    expect(
      inspectThirdRecoveryGmailSelectedLoad(family, thirdSelector)
    ).toEqual(thirdInspection);
    expect(() =>
      inspectThirdRecoveryGmailSelectedLoad(family, firstSelector)
    ).toThrow("INVALID_THIRD_RECOVERY_GMAIL_SELECTED_LOAD_INSPECTION");
    expect(() =>
      inspectThirdRecoveryGmailSelectedLoad(family, nextSelector)
    ).toThrow("INVALID_THIRD_RECOVERY_GMAIL_SELECTED_LOAD_INSPECTION");
    expect(() =>
      inspectThirdRecoveryGmailSelectedLoad(family, {
        ...thirdSelector,
        receiptId: "f".repeat(64),
      })
    ).toThrow("INVALID_THIRD_RECOVERY_GMAIL_SELECTED_LOAD_INSPECTION");
    expect(() =>
      inspectThirdRecoveryGmailSelectedLoad(
        { ...family, admission: altered },
        thirdSelector
      )
    ).toThrow("INVALID_THIRD_RECOVERY_GMAIL_SELECTED_LOAD_INSPECTION");
    if (scenario === "complete") {
      const thirdSelectorFile = join(fixture.base, "third-selector.json");
      const thirdAdmissionFile = join(fixture.base, "third-admission.json");
      writeFileSync(thirdSelectorFile, canonicalJson(thirdSelector) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      const thirdArgs = [
        ...withAdmission,
        "--third-selector-file",
        thirdSelectorFile,
      ];
      expect(success("inspect-third-selected-load", thirdArgs)).toEqual({
        ...thirdInspection,
        command: "inspect-third-selected-load",
      });
      const unsafeThirdAdmission = join(root, "unsafe-third-admission.json");
      for (const output of [unsafeThirdAdmission, admissionFile]) {
        const refusal = run("prepare-third-selected-load", [
          ...thirdArgs,
          "--third-admission-file",
          output,
        ]);
        expect(refusal.status).toBe(1);
        expect(refusal.stdout).toBe("");
        expect(readFileSync(admissionFile)).toEqual(bytes);
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          journal
        );
      }
      expect(existsSync(unsafeThirdAdmission)).toBe(false);
      const unexpected = run("inspect-third-selected-load", [
        ...thirdArgs,
        "--third-admission-file",
        thirdAdmissionFile,
      ]);
      expect(unexpected.status).toBe(1);
      expect(unexpected.stdout).toBe("");
      expect(existsSync(thirdAdmissionFile)).toBe(false);
      const thirdPrepareArgs = [
        ...thirdArgs,
        "--third-admission-file",
        thirdAdmissionFile,
      ];
      const thirdPrepared = success(
        "prepare-third-selected-load",
        thirdPrepareArgs
      );
      const cliAdmission = readFileSync(thirdAdmissionFile);
      const cliBody = authenticateRecoveryGmailThirdSelectedLoadAdmission(
        family,
        thirdSelector,
        cliAdmission
      );
      expect(thirdPrepared).toEqual({
        command: "prepare-third-selected-load",
        status: "third-load-admission-prepared",
        runId: thirdInspection.runId,
        completedPrefixSha256: thirdInspection.completedPrefixSha256,
        admissionSha256: digest(cliAdmission),
        activationAllowed: false,
        captureAllowed: false,
        loadAllowed: false,
        freezeAllowed: false,
      });
      expect(cliBody.runId).toBe(thirdInspection.runId);
      expect(success("prepare-third-selected-load", thirdPrepareArgs)).toEqual(
        thirdPrepared
      );
      expect(readFileSync(thirdAdmissionFile)).toEqual(cliAdmission);
      expect(readFileSync(admissionFile)).toEqual(bytes);
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
      expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
        journal
      );
    }
    const admittedAt = Date.now();
    const thirdAdmission = createRecoveryGmailThirdSelectedLoadAdmission(
      family,
      thirdSelector,
      admittedAt
    );
    const decodedAdmission = JSON.parse(
      thirdAdmission.toString("utf8")
    ) as Record<string, unknown>;
    const { signature, ...signedBody } = decodedAdmission;
    expect(thirdAdmission).toEqual(
      Buffer.from(canonicalJson(decodedAdmission) + "\n")
    );
    expect(signature).toBe(
      createHmac("sha256", family.prior.recoveryKey)
        .update("zivv-recovery-gmail-selected-load-admission/v3\0")
        .update(canonicalJson(signedBody))
        .digest("hex")
    );
    expect(signedBody).toMatchObject({
      kind: "zivv-recovery-gmail-selected-load-admission",
      version: 3,
      stopAfter: "load",
      admittedAtEpochMs: admittedAt,
      completedPrefixSha256: thirdInspection.completedPrefixSha256,
      previousRunId: loaded.runId,
      runId: thirdInspection.runId,
      generation: 3,
      archiveSha256: digest(family.prior.archive),
      retirementReceiptSha256: digest(family.prior.retirementReceipt),
      secondAdmissionSha256: digest(bytes),
      firstSelector,
      secondSelector: nextSelector,
      selector: thirdSelector,
      source: {
        editionId: third.receipt.editionId,
        deliveryId: third.receipt.deliveryId,
        rawSha256: third.receipt.sourceSha256,
        importObservedAtEpochMs: third.receipt.firstObservedAtEpochMs,
      },
      physicalValidationRequired: true,
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
      freezeAllowed: false,
    });
    expect(
      authenticateRecoveryGmailThirdSelectedLoadAdmission(
        family,
        thirdSelector,
        thirdAdmission
      )
    ).toEqual(signedBody);
    const retry = createRecoveryGmailThirdSelectedLoadAdmission(
      family,
      thirdSelector,
      admittedAt,
      thirdAdmission
    );
    expect(retry).toEqual(thirdAdmission);
    expect(retry).not.toBe(thirdAdmission);
    expect(Date.now()).toBeGreaterThan(admittedAt);
    const invalidThirdAdmission =
      "INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_ADMISSION";
    const tooEarly = Math.max(0, thirdInspection.earliestAdmissionEpochMs - 1);
    expect(tooEarly).toBeLessThan(thirdInspection.earliestAdmissionEpochMs);
    expect(() =>
      createRecoveryGmailThirdSelectedLoadAdmission(
        family,
        thirdSelector,
        tooEarly
      )
    ).toThrow(invalidThirdAdmission);
    expect(() =>
      createRecoveryGmailThirdSelectedLoadAdmission(
        family,
        thirdSelector,
        Date.now() + 60_000
      )
    ).toThrow(invalidThirdAdmission);
    expect(() =>
      createRecoveryGmailThirdSelectedLoadAdmission(
        family,
        thirdSelector,
        admittedAt + 1,
        thirdAdmission
      )
    ).toThrow(invalidThirdAdmission);
    expect(() =>
      authenticateRecoveryGmailThirdSelectedLoadAdmission(
        {
          ...family,
          prior: { ...family.prior, recoveryKey: Buffer.alloc(32, 99) },
        },
        thirdSelector,
        thirdAdmission
      )
    ).toThrow(invalidThirdAdmission);
    expect(() =>
      authenticateRecoveryGmailThirdSelectedLoadAdmission(
        family,
        firstSelector,
        thirdAdmission
      )
    ).toThrow(invalidThirdAdmission);
    expect(() =>
      authenticateRecoveryGmailThirdSelectedLoadAdmission(
        { ...family, admission: altered },
        thirdSelector,
        thirdAdmission
      )
    ).toThrow(invalidThirdAdmission);
    const badSignature = {
      ...decodedAdmission,
      signature: "0".repeat(64) === signature ? "1".repeat(64) : "0".repeat(64),
    };
    for (const corrupt of [
      Buffer.from(canonicalJson(badSignature) + "\n"),
      Buffer.from(
        canonicalJson({
          ...decodedAdmission,
          signature: String(signature) + "\n",
        }) + "\n"
      ),
      Buffer.from("\ufeff" + thirdAdmission.toString("utf8")),
      Buffer.concat([thirdAdmission, Buffer.from("\n")]),
      Buffer.from(JSON.stringify(decodedAdmission, null, 2) + "\n"),
    ])
      expect(() =>
        authenticateRecoveryGmailThirdSelectedLoadAdmission(
          family,
          thirdSelector,
          corrupt
        )
      ).toThrow(invalidThirdAdmission);

    const thirdDirectory = join(
      root,
      "recovery-gmail-load",
      thirdInspection.runId
    );
    expect(existsSync(thirdDirectory)).toBe(false);
    const backupPath = join(
      root,
      "checkout/data/ingestion/backups/ledger.snapshot.enc"
    );
    const backupBytes = readFileSync(backupPath);
    const observeTail = () =>
      inspectInstalledRecoveryGmailThirdSelectedLoadAdmission(
        family,
        thirdSelector,
        thirdAdmission
      );
    const expectedTail = {
      status: "third-load-admission-observed",
      runId: thirdInspection.runId,
      admissionSha256: digest(thirdAdmission),
      completedPrefixSha256: thirdInspection.completedPrefixSha256,
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
      freezeAllowed: false,
    };
    expect(observeTail()).toEqual({ ...expectedTail, presence: "absent" });
    const stageDir = join(thirdDirectory, "stages");
    const admissionStageDir = join(stageDir, "admission");
    const installedAdmission = join(thirdDirectory, "admission.json");
    const extra = join(thirdDirectory, "extra");
    mkdirSync(thirdDirectory);
    try {
      expect(observeTail()).toEqual({ ...expectedTail, presence: "staging" });
      expect(() =>
        readNextSelectedLoadCompletionEvidence(
          family.prior,
          family.next,
          family.admission
        )
      ).toThrow();
      mkdirSync(stageDir);
      mkdirSync(admissionStageDir);
      writeFileSync(installedAdmission, thirdAdmission, {
        flag: "wx",
        mode: 0o600,
      });
      expect(observeTail()).toEqual({
        ...expectedTail,
        presence: "installed",
      });
      expect(() =>
        readNextSelectedLoadCompletionEvidence(
          family.prior,
          family.next,
          family.admission
        )
      ).toThrow();
      writeFileSync(extra, "unexpected", { flag: "wx" });
      try {
        expect(observeTail).toThrow();
      } finally {
        unlinkSync(extra);
      }
      writeFileSync(
        installedAdmission,
        Buffer.concat([thirdAdmission, Buffer.from("\n")])
      );
      expect(observeTail).toThrow();
      writeFileSync(installedAdmission, thirdAdmission);
      expect(() =>
        inspectInstalledRecoveryGmailThirdSelectedLoadAdmission(
          family,
          thirdSelector,
          Buffer.from(canonicalJson(badSignature) + "\n")
        )
      ).toThrow();
      expect(observeTail()).toEqual({
        ...expectedTail,
        presence: "installed",
      });
    } finally {
      if (existsSync(extra)) unlinkSync(extra);
      if (existsSync(installedAdmission)) unlinkSync(installedAdmission);
      if (existsSync(admissionStageDir)) rmdirSync(admissionStageDir);
      if (existsSync(stageDir)) rmdirSync(stageDir);
      rmdirSync(thirdDirectory);
    }
    expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
    expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
      journal
    );
    expect(readFileSync(backupPath)).toEqual(backupBytes);
    const foreignDirectory = join(root, "recovery-gmail-load", "f".repeat(64));
    expect(existsSync(foreignDirectory)).toBe(false);
    mkdirSync(foreignDirectory);
    try {
      expect(observeTail).toThrow();
      expect(() =>
        inspectThirdRecoveryGmailSelectedLoad(family, thirdSelector)
      ).toThrow("INVALID_THIRD_RECOVERY_GMAIL_SELECTED_LOAD_INSPECTION");
      expect(() =>
        authenticateRecoveryGmailThirdSelectedLoadAdmission(
          family,
          thirdSelector,
          thirdAdmission
        )
      ).toThrow(invalidThirdAdmission);
    } finally {
      rmdirSync(foreignDirectory);
    }
    expect(
      inspectThirdRecoveryGmailSelectedLoad(family, thirdSelector)
    ).toEqual(thirdInspection);
    expect(existsSync(thirdDirectory)).toBe(false);
    expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
    expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
      journal
    );
    expect(readFileSync(resultFile)).toEqual(resultBytes);
    expect(readFileSync(admissionFile)).toEqual(bytes);
    const badAudit = run("inspect-composed-gmail-obligations", [
      ...nextArgs,
      "--admission-file",
      tampered,
      "--cutoff",
      new Date().toISOString(),
    ]);
    expect(badAudit.status).toBe(1);
    expect(badAudit.stdout).toBe("");
    expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
    expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
      journal
    );
    expect(readFileSync(resultFile)).toEqual(resultBytes);
    expect(readFileSync(admissionFile)).toEqual(bytes);
    const installerBackupPath = join(
      root,
      "checkout/data/ingestion/backups/ledger.snapshot.enc"
    );
    const backupBeforeThirdInstall = readFileSync(installerBackupPath);
    const changedBody = {
      ...signedBody,
      completedPrefixSha256: "0".repeat(64),
    };
    const alteredSignedAdmission = Buffer.from(
      canonicalJson({
        ...changedBody,
        signature: createHmac("sha256", family.prior.recoveryKey)
          .update("zivv-recovery-gmail-selected-load-admission/v3\0")
          .update(canonicalJson(changedBody))
          .digest("hex"),
      }) + "\n"
    );
    await expect(
      runOperatorRecoveryGmailThirdSelectedLoadInstallation({
        family,
        third: thirdSelector,
        admission: alteredSignedAdmission,
      })
    ).rejects.toThrow();
    expect(existsSync(thirdDirectory)).toBe(false);
    const installInput = {
      family,
      third: thirdSelector,
      admission: thirdAdmission,
    };
    const startedAt = Date.now();
    expect(() =>
      prepareThirdSelectedLoadExecutionBaseline(installInput, startedAt)
    ).toThrow("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START");
    const preparedReceiptPath = join(root, "prepared-runtime.json");
    const originalPreparation = readFileSync(preparedReceiptPath);
    try {
      writeFileSync(
        preparedReceiptPath,
        Buffer.concat([originalPreparation, Buffer.from("\n")])
      );
      await expect(
        runOperatorRecoveryGmailThirdSelectedLoadInstallation(installInput)
      ).rejects.toThrow();
      expect(existsSync(thirdDirectory)).toBe(false);
    } finally {
      writeFileSync(preparedReceiptPath, originalPreparation);
    }
    const thirdSelectorFile = join(fixture.base, "third-selector-install.json");
    const thirdAdmissionFile = join(
      fixture.base,
      "third-admission-install.json"
    );
    writeFileSync(thirdSelectorFile, canonicalJson(thirdSelector) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    writeFileSync(thirdAdmissionFile, thirdAdmission, {
      flag: "wx",
      mode: 0o600,
    });
    const { command: _installedCommand, ...installedThird } = success(
      "install-third-selected-load",
      [
        ...withAdmission,
        "--third-selector-file",
        thirdSelectorFile,
        "--third-admission-file",
        thirdAdmissionFile,
      ]
    );
    expect(installedThird).toEqual({
      status: "third-load-admission-installed",
      runId: thirdInspection.runId,
      admissionSha256: digest(thirdAdmission),
      completedPrefixSha256: thirdInspection.completedPrefixSha256,
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
      freezeAllowed: false,
    });
    expect(
      await runOperatorRecoveryGmailThirdSelectedLoadInstallation(installInput)
    ).toEqual(installedThird);
    const startBytes = prepareThirdSelectedLoadExecutionBaseline(
      installInput,
      startedAt
    );
    const startEvidence = authenticateThirdSelectedLoadExecutionBaseline(
      installInput,
      startBytes
    );
    expect(startEvidence).toMatchObject({
      runId: thirdInspection.runId,
      generation: 3,
      startedAtEpochMs: startedAt,
      admissionSha256: digest(thirdAdmission),
      completedPrefixSha256: thirdInspection.completedPrefixSha256,
      preparedReceiptSha256: digest(originalPreparation),
      catalogSha256: thirdInspection.catalogSha256,
      journalSha256: thirdInspection.journalSha256,
      predecessorInventorySha256: thirdInspection.inventorySha256,
    });
    expect(startEvidence.physicalSnapshotSha256).toBe(
      digest(canonicalJson(startEvidence.entries))
    );
    const tailPrefix = `recovery-gmail-load/${thirdInspection.runId}`;
    const predecessorEntries = startEvidence.entries.filter(
      ({ path }) => path !== tailPrefix && !path.startsWith(tailPrefix + "/")
    );
    expect(digest(canonicalJson(predecessorEntries))).toBe(
      startEvidence.predecessorInventorySha256
    );
    expect(
      startEvidence.entries.filter(
        ({ path }) => path === tailPrefix || path.startsWith(tailPrefix + "/")
      )
    ).toEqual([
      { path: tailPrefix, kind: "directory" },
      {
        path: tailPrefix + "/admission.json",
        kind: "file",
        size: thirdAdmission.length,
        sha256: digest(thirdAdmission),
      },
      { path: tailPrefix + "/stages", kind: "directory" },
      { path: tailPrefix + "/stages/admission", kind: "directory" },
    ]);
    expect(
      prepareThirdSelectedLoadExecutionBaseline(installInput, startedAt)
    ).toEqual(startBytes);
    const alteredCatalogBaseline = signSelectedThirdLoadExecutionBaseline(
      {
        ...startEvidence,
        catalogSha256:
          startEvidence.catalogSha256 === "0".repeat(64)
            ? "1".repeat(64)
            : "0".repeat(64),
      },
      family.prior.recoveryKey
    );
    expect(() =>
      authenticateThirdSelectedLoadExecutionBaseline(
        installInput,
        alteredCatalogBaseline
      )
    ).toThrow("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START");
    const thirdTarget = join(thirdDirectory, "admission.json");
    const candidate = join(
      thirdDirectory,
      "stages",
      "admission",
      "admission.json." + process.pid + ".aaaaaaaaaaaaaaaa.tmp"
    );
    const initialIdentity = lstatSync(thirdTarget);
    // The fixture models the durable candidate before and after the final link.
    renameSync(thirdTarget, candidate);
    expect(
      await runOperatorRecoveryGmailThirdSelectedLoadInstallation(installInput)
    ).toEqual(installedThird);
    expect(existsSync(candidate)).toBe(false);
    expect(lstatSync(thirdTarget).ino).toBe(initialIdentity.ino);
    expect(
      prepareThirdSelectedLoadExecutionBaseline(installInput, startedAt)
    ).toEqual(startBytes);
    expect(
      authenticateThirdSelectedLoadExecutionBaseline(installInput, startBytes)
    ).toEqual(startEvidence);
    linkSync(thirdTarget, candidate);
    expect(lstatSync(thirdTarget).nlink).toBe(2);
    expect(
      await runOperatorRecoveryGmailThirdSelectedLoadInstallation(installInput)
    ).toEqual(installedThird);
    expect(existsSync(candidate)).toBe(false);
    expect(lstatSync(thirdTarget).nlink).toBe(1);
    expect(lstatSync(thirdTarget).ino).toBe(initialIdentity.ino);
    expect(
      prepareThirdSelectedLoadExecutionBaseline(installInput, startedAt)
    ).toEqual(startBytes);
    expect(
      authenticateThirdSelectedLoadExecutionBaseline(installInput, startBytes)
    ).toEqual(startEvidence);
    expect(
      success("install-third-selected-load", [
        ...withAdmission,
        "--third-selector-file",
        thirdSelectorFile,
        "--third-admission-file",
        thirdAdmissionFile,
      ])
    ).toEqual({ ...installedThird, command: "install-third-selected-load" });
    expect(readFileSync(join(thirdDirectory, "admission.json"))).toEqual(
      thirdAdmission
    );
    expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(false);
    expect(existsSync(join(thirdDirectory, "execution-baseline.json"))).toBe(
      false
    );
    expect(() =>
      readNextSelectedLoadCompletionEvidence(
        family.prior,
        family.next,
        family.admission
      )
    ).toThrow();
    const baselinePath = join(thirdDirectory, "execution-baseline.json");
    const baselineStage = baselinePath + "-stage";
    const baselineCandidate = join(
      baselineStage,
      "execution-baseline.json." + process.pid + ".bbbbbbbbbbbbbbbb.tmp"
    );
    const observe = () =>
      inspectInstalledThirdSelectedLoadExecutionBaseline(
        installInput,
        startBytes
      );
    expect(observe()).toEqual({
      status: "third-load-start-observed",
      presence: "absent",
      runId: thirdInspection.runId,
      executionBaselineSha256: digest(startBytes),
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
      freezeAllowed: false,
    });
    mkdirSync(baselineStage);
    expect(observe().presence).toBe("staging");
    writeFileSync(baselineCandidate, startBytes);
    expect(observe().presence).toBe("staging");
    linkSync(baselineCandidate, baselinePath);
    expect(observe().presence).toBe("staging");
    expect(lstatSync(baselinePath).nlink).toBe(2);
    expect(readFileSync(baselineCandidate)).toEqual(startBytes);
    unlinkSync(baselineCandidate);
    expect(observe().presence).toBe("installed");
    const replacementBackup = Buffer.from(
      "Synthetic later encrypted-backup stand-in"
    );
    writeFileSync(installerBackupPath, replacementBackup);
    try {
      const witness = readThirdSelectedLoadPredecessorHistory(
        installInput,
        startBytes
      );
      expect(witness.liveDeltaRequired).toBe(true);
      expect(witness.completedPrefixSha256).toBe(
        thirdInspection.completedPrefixSha256
      );
      expect(witness.history.catalog).toEqual(catalog);
      expect(witness.history.journal).toEqual(journal);
      expect(witness.history.snapshot).toEqual(backupBeforeThirdInstall);
      expect(witness.history.resultSha256).toBe(digest(resultBytes));
      expect(witness.history.loadAllowed).toBe(false);
      const recovered = readThirdSelectedLoadPlanFromHistory(
        installInput,
        startBytes
      );
      expect(recovered).toMatchObject({
        historicalOnly: true,
        liveDeltaRequired: true,
      });
      expect(recovered.baseline).toEqual(startEvidence);
      expect(recovered.record).toMatchObject({
        runId: thirdInspection.runId,
        importRunId: thirdInspection.importRunId,
        completedPrefixSha256: thirdInspection.completedPrefixSha256,
        reportSha256: thirdInspection.reportSha256,
        loadAllowed: false,
        freezeAllowed: false,
      });
      expect(recovered.effective.plan.receipt.reportSha256).toBe(
        thirdInspection.reportSha256
      );
      expect(digest(recovered.effective.raw)).toBe(
        recovered.effective.proof.source.rawSha256
      );
      expect(recovered.effective.catalog).toEqual(catalog);
      expect(recovered.effective.journal).toEqual(journal);
      expect(() =>
        readThirdSelectedLoadPlanFromHistory(
          { ...installInput, third: family.next },
          startBytes
        )
      ).toThrow("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START");
      expect(readFileSync(installerBackupPath)).toEqual(replacementBackup);
      expect(observe).toThrow(
        "INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START"
      );
      expect(() =>
        readThirdSelectedLoadPredecessorHistory(
          installInput,
          alteredCatalogBaseline
        )
      ).toThrow("INVALID_RECOVERY_GMAIL_THIRD_PREDECESSOR_HISTORY");
      const fixedAdmissionStage = join(thirdDirectory, "stages", "admission");
      rmdirSync(fixedAdmissionStage);
      try {
        expect(() =>
          readThirdSelectedLoadPredecessorHistory(installInput, startBytes)
        ).toThrow("INVALID_RECOVERY_GMAIL_THIRD_PREDECESSOR_HISTORY");
      } finally {
        mkdirSync(fixedAdmissionStage);
      }
      const unexpectedSibling = join(dirname(resultFile), "unexpected");
      writeFileSync(unexpectedSibling, "keep predecessor evidence");
      try {
        expect(() =>
          readThirdSelectedLoadPredecessorHistory(installInput, startBytes)
        ).toThrow("INVALID_RECOVERY_GMAIL_THIRD_PREDECESSOR_HISTORY");
        expect(readFileSync(unexpectedSibling, "utf8")).toBe(
          "keep predecessor evidence"
        );
      } finally {
        unlinkSync(unexpectedSibling);
      }
    } finally {
      writeFileSync(installerBackupPath, backupBeforeThirdInstall);
    }
    expect(() =>
      authenticateThirdSelectedLoadExecutionBaseline(installInput, startBytes)
    ).toThrow();
    expect(() =>
      inspectInstalledRecoveryGmailThirdSelectedLoadAdmission(
        family,
        thirdSelector,
        thirdAdmission
      )
    ).toThrow();
    const unexpected = join(baselineStage, "unrelated");
    writeFileSync(unexpected, "keep");
    expect(observe).toThrow("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START");
    expect(readFileSync(unexpected, "utf8")).toBe("keep");
    unlinkSync(unexpected);
    writeFileSync(baselinePath, alteredCatalogBaseline);
    expect(observe).toThrow("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START");
    expect(() =>
      inspectInstalledThirdSelectedLoadExecutionBaseline(
        installInput,
        alteredCatalogBaseline
      )
    ).toThrow("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_START");
    expect(readFileSync(baselinePath)).toEqual(alteredCatalogBaseline);
    unlinkSync(baselinePath);
    rmdirSync(baselineStage);
    expect(observe().presence).toBe("absent");
    if (scenario === "complete") {
      const installStart = {
        input: installInput,
        executionBaseline: startBytes,
      };
      const installedStart = {
        status: "third-load-start-installed",
        runId: thirdInspection.runId,
        executionBaselineSha256: digest(startBytes),
        activationAllowed: false,
        captureAllowed: false,
        loadAllowed: false,
        freezeAllowed: false,
      };
      const startFile = join(fixture.base, "third-start-detached.json");
      const startArgs = [
        ...withAdmission,
        "--third-selector-file",
        thirdSelectorFile,
        "--third-admission-file",
        thirdAdmissionFile,
        "--third-execution-baseline-file",
        startFile,
      ];
      const detached = success("prepare-third-selected-load-start", startArgs);
      expect(detached).toMatchObject({
        status: "third-load-start-prepared",
        runId: thirdInspection.runId,
        loadAllowed: false,
      });
      expect(success("prepare-third-selected-load-start", startArgs)).toEqual(
        detached
      );
      expect(observe().presence).toBe("absent");
      const exactStartFile = join(fixture.base, "third-start-exact.json");
      writeFileSync(exactStartFile, startBytes);
      const exactStartArgs = [...startArgs.slice(0, -1), exactStartFile];
      expect(
        success("install-third-selected-load-start", exactStartArgs)
      ).toEqual({
        ...installedStart,
        command: "install-third-selected-load-start",
      });
      expect(observe().presence).toBe("installed");
      expect(
        await runOperatorRecoveryGmailThirdStartInstallation(installStart)
      ).toEqual(installedStart);
      const identity = lstatSync(baselinePath);
      renameSync(baselinePath, baselineCandidate);
      expect(observe().presence).toBe("staging");
      expect(
        await runOperatorRecoveryGmailThirdStartInstallation(installStart)
      ).toEqual(installedStart);
      expect(lstatSync(baselinePath).ino).toBe(identity.ino);
      expect(existsSync(baselineCandidate)).toBe(false);
      linkSync(baselinePath, baselineCandidate);
      expect(lstatSync(baselinePath).nlink).toBe(2);
      expect(
        await runOperatorRecoveryGmailThirdStartInstallation(installStart)
      ).toEqual(installedStart);
      expect(lstatSync(baselinePath).nlink).toBe(1);
      expect(lstatSync(baselinePath).ino).toBe(identity.ino);
      await expect(
        runOperatorRecoveryGmailThirdStartInstallation({
          input: installInput,
          executionBaseline: alteredCatalogBaseline,
        })
      ).rejects.toThrow();
      expect(readFileSync(baselinePath)).toEqual(startBytes);
      expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(false);
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
      expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
        journal
      );
      expect(readFileSync(installerBackupPath)).toEqual(
        backupBeforeThirdInstall
      );
      expect(readFileSync(resultFile)).toEqual(resultBytes);
      expect(readFileSync(admissionFile)).toEqual(bytes);

      // Restore only this test fixture to exercise the ordinary fresh start below.
      unlinkSync(baselinePath);
      rmdirSync(baselineStage);
    }
    thirdStartEpochMs = Date.now();
    const freshStart = prepareThirdSelectedLoadExecutionBaseline(
      installInput,
      thirdStartEpochMs
    );
    const execution = { input: installInput, executionBaseline: freshStart };
    const detachedStartPath = join(fixture.base, "third-execute-baseline.json");
    writeFileSync(detachedStartPath, freshStart);
    const startArgs = [
      ...withAdmission,
      "--third-selector-file",
      thirdSelectorFile,
      "--third-admission-file",
      thirdAdmissionFile,
      "--third-execution-baseline-file",
      detachedStartPath,
    ];
    expect(
      success("install-third-selected-load-start", startArgs)
    ).toMatchObject({
      status: "third-load-start-installed",
      runId: thirdInspection.runId,
      executionBaselineSha256: digest(freshStart),
      loadAllowed: false,
    });
    expect(() =>
      inspectThirdSelectedLoadCompletion(installInput, freshStart)
    ).toThrow("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_COMPLETION");
    if (
      scenario === "third-rollback" ||
      scenario === "third-rollback-writer" ||
      scenario === "third-rollback-staged" ||
      scenario === "third-rollback-acquired" ||
      scenario === "third-rollback-acquired-next-fence" ||
      scenario === "third-rollback-acquired-next-fence-writer" ||
      scenario === "third-rollback-committed" ||
      scenario === "third-rollback-committed-continuation" ||
      scenario === "third-rollback-committed-continuation-writer" ||
      scenario === "third-rollback-committed-successor"
    ) {
      const module = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-executor.js"
        )
      ).href;
      const framing = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-start-framing.js"
        )
      ).href;
      const inventory = () =>
        openPreparedRuntimeForAdmission(
          fixture.input
        ).inventoryGmailSelectedLoadExecution();
      const priorEntries = inventory().filter(({ path }) =>
        [String(firstResult.runId), String(loaded.runId)].some((runId) =>
          path.startsWith(`recovery-gmail-load/${runId}/`)
        )
      );
      expect(priorEntries.length).toBeGreaterThan(0);
      const priorSnapshot = readFileSync(installerBackupPath);
      const priorSnapshotIdentity = lstatSync(installerBackupPath);
      const script = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(framing)});const chunks=[];for await(const c of process.stdin)chunks.push(c);const input=f.decodeThirdSelectedLoadStartFrame(Buffer.concat(chunks));await e.executeRecoveredGmailThirdSelectedLoadForTest(input.input,input.executionBaseline,"catalog-before-commit");}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
      await stopThirdSelectedLoadTestChild(
        root,
        script,
        "SELECTED_LOAD_TEST_CATALOG_BEFORE_COMMIT",
        encodeThirdSelectedLoadStartFrame(execution)
      );
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
      expect(catalog.generation).toBe(3);
      expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
      const journalAfterKill =
        readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
      const journalState =
        validateWeeklyJournalRecoverySnapshot(journalAfterKill);
      const owner = journalState.ownership.find(
        ({ scope }) => scope === "prodigic/zivv/production"
      );
      expect(owner).toBeDefined();
      expect(
        journalState.stageArtifacts.some(
          ({ runId, stage }) =>
            runId === thirdInspection.runId && stage === "load"
        )
      ).toBe(false);
      expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(false);
      const afterKill = inventory();
      expect(
        afterKill.filter(({ path }) =>
          [String(firstResult.runId), String(loaded.runId)].some((runId) =>
            path.startsWith(`recovery-gmail-load/${runId}/`)
          )
        )
      ).toEqual(priorEntries);
      const inspect = "inspect-third-selected-load-rollback";
      const observed = success(inspect, startArgs);
      expect(observed).toMatchObject({
        status: "third-load-rolled-back",
        generation: 3,
        runId: thirdInspection.runId,
        lease: { status: "active", expiresAtEpochMs: owner!.expiresAtEpochMs },
        activationAllowed: false,
        captureAllowed: false,
        loadAllowed: false,
        freezeAllowed: false,
      });
      const { lease: _lease, ...stableObserved } = observed;
      expect(success(inspect, startArgs)).toMatchObject({
        ...stableObserved,
        lease: { expiresAtEpochMs: owner!.expiresAtEpochMs },
      });
      const committedInspection = run(
        "inspect-third-selected-load-interruption",
        startArgs
      );
      expect(committedInspection.status).toBe(1);
      expect(committedInspection.stdout).toBe("");
      const unexpected = join(thirdDirectory, "unexpected.json");
      const unexpectedBytes = Buffer.from("unrelated retained file");
      writeFileSync(unexpected, unexpectedBytes, { flag: "wx" });
      try {
        const drifted = inventory();
        const refused = run(inspect, startArgs);
        expect(refused.status).toBe(1);
        expect(refused.stdout).toBe("");
        expect(readFileSync(unexpected)).toEqual(unexpectedBytes);
        expect(inventory()).toEqual(drifted);
      } finally {
        unlinkSync(unexpected);
      }
      expect(inventory()).toEqual(afterKill);
      const prepareRollback = "prepare-third-selected-load-rollback";
      const rollbackPath = join(fixture.base, "third-rollback-intent.json");
      const rollbackArgs = [
        ...startArgs,
        "--third-rollback-intent-file",
        rollbackPath,
      ];
      const active = run(prepareRollback, rollbackArgs);
      expect(active.status).toBe(1);
      expect(active.stdout).toBe("");
      expect(active.stderr).toContain(
        "THIRD_SELECTED_LOAD_ROLLBACK_LEASE_NOT_EXPIRED"
      );
      expect(existsSync(rollbackPath)).toBe(false);
      const expiry = owner!.expiresAtEpochMs;
      const waitLimit = performance.now() + 185_000;
      while (Date.now() <= expiry) {
        if (performance.now() > waitLimit)
          throw Error("THIRD_ROLLBACK_LEASE_EXPIRY_TIMEOUT");
        await new Promise((complete) =>
          setTimeout(
            complete,
            Math.min(1000, Math.max(1, expiry - Date.now() + 1))
          )
        );
      }
      const prepared = success(prepareRollback, rollbackArgs);
      const bytes = readFileSync(rollbackPath);
      const record = verifyThirdSelectedLoadRollbackIntent(
        bytes,
        family.prior.recoveryKey
      );
      expect(record).toMatchObject({
        generation: 3,
        runId: thirdInspection.runId,
        journalSha256: digest(journalAfterKill),
        inventorySha256: digest(canonicalJson(afterKill)),
        backupSha256: digest(priorSnapshot),
        previousOwner: owner,
        fence: owner!.fence + 1,
      });
      expect(record.startedAtEpochMs).toBeGreaterThan(expiry);
      expect(prepared).toEqual({
        command: prepareRollback,
        status: "third-load-rollback-prepared",
        runId: thirdInspection.runId,
        generation: 3,
        rollbackIntentSha256: digest(bytes),
        previousFence: owner!.fence,
        nextFence: owner!.fence + 1,
        activationAllowed: false,
        captureAllowed: false,
        loadAllowed: false,
        freezeAllowed: false,
      });
      expect(success(prepareRollback, rollbackArgs)).toEqual(prepared);
      expect(readFileSync(rollbackPath)).toEqual(bytes);
      const tamperedPath = join(
        fixture.base,
        "third-rollback-intent-tampered.json"
      );
      const tampered = Buffer.concat([bytes, Buffer.from("\n")]);
      writeFileSync(tamperedPath, tampered, { flag: "wx" });
      const refusal = run(prepareRollback, [
        ...rollbackArgs.slice(0, -1),
        tamperedPath,
      ]);
      expect(refusal.status).toBe(1);
      expect(refusal.stdout).toBe("");
      expect(readFileSync(tamperedPath)).toEqual(tampered);
      expect(inventory()).toEqual(afterKill);
      expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
        journalAfterKill
      );
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
      expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
      expect(lstatSync(installerBackupPath)).toMatchObject({
        dev: priorSnapshotIdentity.dev,
        ino: priorSnapshotIdentity.ino,
        nlink: 1,
      });
      const verifyCommitted = async (nextLineage?: {
        path: string;
        bytes: Buffer;
        record: ReturnType<typeof verifyThirdSelectedLoadRollbackNextFence>;
      }) => {
        const latest = nextLineage?.record ?? record;
        const committedArgs = nextLineage
          ? [
              ...rollbackArgs,
              "--third-rollback-next-fence-file",
              nextLineage.path,
            ]
          : rollbackArgs;
        const committedCatalog = readCanonicalSqliteLedgerReadOnly(catalogPath);
        expect(committedCatalog.generation).toBe(4);
        expect(committedCatalog.ledger.runs).toHaveLength(
          catalog.ledger.runs.length + 1
        );
        for (const previous of catalog.ledger.runs)
          expect(
            committedCatalog.ledger.runs.find(
              ({ runId }) => runId === previous.runId
            )
          ).toEqual(previous);
        expect(
          committedCatalog.ledger.runs.filter(
            ({ runId }) => runId === thirdInspection.importRunId
          )
        ).toHaveLength(1);
        const committedJournal =
          readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
        const committedState =
          validateWeeklyJournalRecoverySnapshot(committedJournal);
        const committedOwner = committedState.ownership.find(
          ({ scope }) => scope === owner!.scope
        );
        expect(committedOwner).toMatchObject({
          owner: latest.owner,
          fence: latest.fence,
        });
        expect(committedOwner!.expiresAtEpochMs).toBeGreaterThan(Date.now());
        expect(committedOwner!.expiresAtEpochMs).toBeLessThanOrEqual(
          latest.deadlineEpochMs
        );
        expect(
          committedState.stageArtifacts.some(
            ({ runId, stage }) =>
              runId === thirdInspection.runId && stage === "load"
          )
        ).toBe(false);
        const row = committedState.runState.find(
          ({ id }) => id === thirdInspection.runId
        );
        expect(row).toBeDefined();
        expect(
          (
            JSON.parse(row!.payload) as {
              stages: { stage: string; status: string }[];
            }
          ).stages.find(({ stage }) => stage === "load")?.status
        ).toBe("running");
        const target = join(thirdDirectory, "rollback-intent.json");
        expect(readFileSync(target)).toEqual(bytes);
        expect(readdirSync(target + "-stage")).toEqual([]);
        expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
        expect(existsSync(join(thirdDirectory, "completion-intent.json"))).toBe(
          false
        );
        expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
          false
        );
        const committedInventory = inventory();
        const prefixPath =
          "recovery-gmail-load/" + thirdInspection.runId + "/history-";
        expect(
          committedInventory.some(({ path }) => path.startsWith(prefixPath))
        ).toBe(false);
        const inspectCommitted =
          "inspect-third-selected-load-rollback-committed";
        const badInspection = run(inspectCommitted, [
          ...rollbackArgs.slice(0, -1),
          tamperedPath,
        ]);
        expect(badInspection.status).toBe(1);
        expect(badInspection.stdout).toBe("");
        if (nextLineage) {
          const missingLineage = run(inspectCommitted, rollbackArgs);
          expect(missingLineage.status).toBe(1);
          expect(missingLineage.stdout).toBe("");
        }
        const observedCommitted = success(inspectCommitted, committedArgs);
        expect(observedCommitted).toMatchObject({
          status: "third-load-rollback-committed-interrupted",
          runId: thirdInspection.runId,
          generation: 4,
          rollbackSha256: digest(bytes),
          ...(nextLineage
            ? { nextFenceSha256: digest(nextLineage.bytes) }
            : {}),
          fence: latest.fence,
          observedJournalSha256: digest(committedJournal),
          observedInventorySha256: digest(canonicalJson(committedInventory)),
          lease: {
            status: "active",
            expiresAtEpochMs: committedOwner!.expiresAtEpochMs,
          },
          activationAllowed: false,
          captureAllowed: false,
          loadAllowed: false,
          freezeAllowed: false,
        });
        const { lease: _committedLease, ...stableCommitted } =
          observedCommitted;
        expect(success(inspectCommitted, committedArgs)).toMatchObject({
          ...stableCommitted,
          lease: {
            status: "active",
            expiresAtEpochMs: committedOwner!.expiresAtEpochMs,
          },
        });
        const refusedWriter = run(
          "resume-third-selected-load-rollback",
          rollbackArgs
        );
        expect(refusedWriter.status).toBe(1);
        expect(refusedWriter.stdout).toBe("");
        expect(inventory()).toEqual(committedInventory);
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          committedJournal
        );
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
          committedCatalog
        );
        expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
        expect(readFileSync(target)).toEqual(bytes);
        if (
          scenario === "third-rollback-committed-continuation" ||
          scenario === "third-rollback-committed-continuation-writer" ||
          scenario === "third-rollback-committed-successor"
        ) {
          const command =
            "prepare-third-selected-load-committed-rollback-continuation";
          const continuationPath = join(
            fixture.base,
            "third-committed-rollback-continuation.json"
          );
          const continuationArgs = [
            ...committedArgs,
            "--third-committed-rollback-continuation-file",
            continuationPath,
          ];
          const early = run(command, continuationArgs);
          expect(early.status).toBe(1);
          expect(early.stdout).toBe("");
          expect(early.stderr).toContain(
            "THIRD_COMMITTED_ROLLBACK_PREDECESSOR_NOT_EXPIRED"
          );
          expect(existsSync(continuationPath)).toBe(false);
          const notBefore = Math.max(
            latest.deadlineEpochMs,
            committedOwner!.expiresAtEpochMs + 1
          );
          const waitLimit = performance.now() + 185000;
          while (Date.now() < notBefore) {
            if (performance.now() > waitLimit)
              throw Error("THIRD_COMMITTED_ROLLBACK_EXPIRY_TIMEOUT");
            await new Promise((complete) =>
              setTimeout(
                complete,
                Math.min(1000, Math.max(1, notBefore - Date.now()))
              )
            );
          }
          const preparedContinuation = success(command, continuationArgs);
          const continuationBytes = readFileSync(continuationPath);
          const continuation =
            verifyThirdSelectedLoadCommittedRollbackContinuation(
              continuationBytes,
              bytes,
              nextLineage?.bytes,
              family.prior.recoveryKey
            );
          const committedRun = committedCatalog.ledger.runs.find(
            ({ runId }) => runId === thirdInspection.importRunId
          );
          expect(committedRun?.committedAtEpochMs).toBeDefined();
          expect(continuation).toMatchObject({
            runId: thirdInspection.runId,
            rollbackSha256: digest(bytes),
            nextFenceSha256: nextLineage ? digest(nextLineage.bytes) : null,
            evidence: {
              ledgerRevision: ledgerDigest(committedCatalog.ledger),
              committedAtEpochMs: committedRun!.committedAtEpochMs,
              observedJournalSha256: digest(committedJournal),
              observedInventorySha256: digest(
                canonicalJson(committedInventory)
              ),
              previousOwner: committedOwner,
            },
            owner: latest.owner,
            fence: latest.fence + 1,
          });
          expect(continuation.startedAtEpochMs).toBeGreaterThanOrEqual(
            notBefore
          );
          expect(preparedContinuation).toEqual({
            command,
            status: "third-load-committed-rollback-continuation-prepared",
            runId: thirdInspection.runId,
            generation: 4,
            rollbackSha256: digest(bytes),
            nextFenceSha256: nextLineage ? digest(nextLineage.bytes) : null,
            continuationSha256: digest(continuationBytes),
            previousFence: latest.fence,
            nextFence: latest.fence + 1,
            activationAllowed: false,
            captureAllowed: false,
            loadAllowed: false,
            freezeAllowed: false,
          });
          expect(success(command, continuationArgs)).toEqual(
            preparedContinuation
          );
          expect(readFileSync(continuationPath)).toEqual(continuationBytes);
          expect(inventory()).toEqual(committedInventory);
          expect(
            readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
          ).toEqual(committedJournal);
          expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
            committedCatalog
          );
          expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
          expect(readFileSync(target)).toEqual(bytes);
          expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
            false
          );
          if (
            scenario === "third-rollback-committed-continuation-writer" ||
            scenario === "third-rollback-committed-successor"
          ) {
            const resume =
              "resume-third-selected-load-committed-rollback-continuation";
            const badPath = join(
              fixture.base,
              "third-committed-rollback-continuation-tampered.json"
            );
            const badBytes = Buffer.concat([
              continuationBytes,
              Buffer.from("\n"),
            ]);
            writeFileSync(badPath, badBytes, { flag: "wx" });
            const catalogIdentity = lstatSync(catalogPath);
            const beforeMainSha256 = digest(readFileSync(catalogPath));
            const refused = run(resume, [
              ...continuationArgs.slice(0, -1),
              badPath,
            ]);
            expect(refused.status).toBe(1);
            expect(refused.stdout).toBe("");
            expect(readFileSync(badPath)).toEqual(badBytes);
            expect(inventory()).toEqual(committedInventory);
            expect(
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
            ).toEqual(committedJournal);
            expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
              committedCatalog
            );
            expect(digest(readFileSync(catalogPath))).toBe(beforeMainSha256);
            expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
            if (nextLineage) {
              const missingLineage = run(resume, [
                ...rollbackArgs,
                "--third-committed-rollback-continuation-file",
                continuationPath,
              ]);
              expect(missingLineage.status).toBe(1);
              expect(missingLineage.stdout).toBe("");
              expect(inventory()).toEqual(committedInventory);
              expect(
                readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
              ).toEqual(committedJournal);
              expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
                committedCatalog
              );
            }
            const completed = success(resume, continuationArgs);
            expect(completed).toMatchObject({
              status: "selected-load-complete",
              runId: thirdInspection.runId,
              generation: 4,
              activationAllowed: false,
              captureAllowed: false,
              loadAllowed: false,
            });
            expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
              committedCatalog
            );
            // The resume transaction can checkpoint the original commit's WAL to the main file.
            expect(lstatSync(catalogPath)).toMatchObject({
              dev: catalogIdentity.dev,
              ino: catalogIdentity.ino,
              nlink: 1,
            });
            const settledMainSha256 = digest(readFileSync(catalogPath));
            expect(
              committedCatalog.ledger.runs.filter(
                ({ runId }) => runId === thirdInspection.importRunId
              )
            ).toHaveLength(1);
            expect(
              committedCatalog.ledger.runs.find(
                ({ runId }) => runId === thirdInspection.importRunId
              )?.committedAtEpochMs
            ).toBe(committedRun!.committedAtEpochMs);
            const snapshot = readFileSync(installerBackupPath);
            expect(
              decryptLedgerSnapshot(snapshot, family.prior.recoveryKey)
            ).toEqual(committedCatalog.ledger);
            const finalJournal =
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
            const finalState =
              validateWeeklyJournalRecoverySnapshot(finalJournal);
            expect(
              finalState.ownership.find(
                ({ scope }) => scope === committedOwner!.scope
              )
            ).toEqual({
              ...committedOwner,
              owner: continuation.owner,
              fence: continuation.fence,
              expiresAtEpochMs: 0,
            });
            expect(
              finalState.stageArtifacts.filter(
                ({ runId, stage }) =>
                  runId === thirdInspection.runId && stage === "load"
              )
            ).toHaveLength(1);
            const retainedContinuation = join(
              thirdDirectory,
              "committed-rollback-continuation.json"
            );
            expect(readFileSync(target)).toEqual(bytes);
            expect(readdirSync(target + "-stage")).toEqual([]);
            expect(readFileSync(retainedContinuation)).toEqual(
              continuationBytes
            );
            expect(readdirSync(retainedContinuation + "-stage")).toEqual([]);
            if (nextLineage) {
              const retainedNext = join(
                thirdDirectory,
                "rollback-next-fence.json"
              );
              expect(readFileSync(retainedNext)).toEqual(nextLineage.bytes);
              expect(readdirSync(retainedNext + "-stage")).toEqual([]);
            }
            const finalInventory = inventory();
            expect(success(resume, continuationArgs)).toEqual(completed);
            expect(success("execute-third-selected-load", startArgs)).toEqual({
              ...completed,
              command: "execute-third-selected-load",
            });
            expect(inventory()).toEqual(finalInventory);
            expect(
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
            ).toEqual(finalJournal);
            expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
              committedCatalog
            );
            expect(digest(readFileSync(catalogPath))).toBe(settledMainSha256);
            expect(readFileSync(installerBackupPath)).toEqual(snapshot);
            expect(readFileSync(target)).toEqual(bytes);
            expect(readFileSync(retainedContinuation)).toEqual(
              continuationBytes
            );
          }
        }
      };
      if (
        scenario === "third-rollback-committed" ||
        scenario === "third-rollback-committed-continuation" ||
        scenario === "third-rollback-committed-continuation-writer"
      ) {
        const retryFraming = pathToFileURL(
          join(
            root,
            "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-resume-framing.js"
          )
        ).href;
        const probe = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(retryFraming)});const chunks=[];for await(const c of process.stdin)chunks.push(c);await e.resumeRecoveredGmailThirdSelectedLoadRollbackForTest(f.decodeThirdSelectedLoadResumeFrame(Buffer.concat(chunks)),"rollback-catalog-committed");}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
        await stopThirdSelectedLoadTestChild(
          root,
          probe,
          "SELECTED_LOAD_TEST_ROLLBACK_CATALOG_COMMITTED",
          encodeThirdSelectedLoadResumeFrame({
            input: installInput,
            executionBaseline: freshStart,
            resumeIntent: bytes,
          })
        );
        await verifyCommitted();
        preserve = false;
        return;
      }
      if (
        scenario === "third-rollback-acquired" ||
        scenario === "third-rollback-acquired-next-fence" ||
        scenario === "third-rollback-acquired-next-fence-writer" ||
        scenario === "third-rollback-committed-successor"
      ) {
        const retryFraming = pathToFileURL(
          join(
            root,
            "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-resume-framing.js"
          )
        ).href;
        const reportPath = join(
          root,
          "checkout/data/ingestion/reports",
          `${digest(thirdInspection.importRunId)}.json`
        );
        const reportBytes = readFileSync(reportPath);
        const probe = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(retryFraming)});const chunks=[];for await(const c of process.stdin)chunks.push(c);await e.resumeRecoveredGmailThirdSelectedLoadRollbackForTest(f.decodeThirdSelectedLoadResumeFrame(Buffer.concat(chunks)),"lease-acquired");}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
        await stopThirdSelectedLoadTestChild(
          root,
          probe,
          "SELECTED_LOAD_TEST_LEASE_ACQUIRED",
          encodeThirdSelectedLoadResumeFrame({
            input: installInput,
            executionBaseline: freshStart,
            resumeIntent: bytes,
          })
        );
        const target = join(thirdDirectory, "rollback-intent.json");
        expect(readFileSync(target)).toEqual(bytes);
        expect(readdirSync(target + "-stage")).toEqual([]);
        const acquiredJournal =
          readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
        const acquiredState =
          validateWeeklyJournalRecoverySnapshot(acquiredJournal);
        expect({
          ...acquiredState,
          digest: journalState.digest,
          ownership: journalState.ownership,
        }).toEqual(journalState);
        expect(acquiredState.stageArtifacts).toEqual(
          journalState.stageArtifacts
        );
        expect(
          acquiredState.ownership.filter(({ scope }) => scope !== owner!.scope)
        ).toEqual(
          journalState.ownership.filter(({ scope }) => scope !== owner!.scope)
        );
        const acquiredOwner = acquiredState.ownership.find(
          ({ scope }) => scope === owner!.scope
        );
        expect(acquiredOwner).toMatchObject({
          scope: owner!.scope,
          owner: record.owner,
          fence: record.fence,
        });
        expect(acquiredOwner!.expiresAtEpochMs).toBeGreaterThan(Date.now());
        expect(acquiredOwner!.expiresAtEpochMs).toBeLessThanOrEqual(
          record.deadlineEpochMs
        );
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
        expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
        expect(readFileSync(reportPath)).toEqual(reportBytes);
        const acquiredInventory = inventory();
        const inspectAcquired = "inspect-third-selected-load-rollback-acquired";
        const inspected = success(inspectAcquired, rollbackArgs);
        expect(inspected).toMatchObject({
          status: "third-load-rollback-acquired",
          runId: thirdInspection.runId,
          generation: 3,
          rollbackSha256: digest(bytes),
          rollbackFence: record.fence,
          observedJournalSha256: digest(acquiredJournal),
          observedInventorySha256: digest(canonicalJson(acquiredInventory)),
          lease: {
            status: "active",
            expiresAtEpochMs: acquiredOwner!.expiresAtEpochMs,
          },
          activationAllowed: false,
          captureAllowed: false,
          loadAllowed: false,
          freezeAllowed: false,
        });
        const { lease: _acquiredLease, ...stableAcquired } = inspected;
        expect(success(inspectAcquired, rollbackArgs)).toMatchObject({
          ...stableAcquired,
          lease: {
            status: "active",
            expiresAtEpochMs: acquiredOwner!.expiresAtEpochMs,
          },
        });
        const reused = run("resume-third-selected-load-rollback", rollbackArgs);
        expect(reused.status).toBe(1);
        expect(reused.stdout).toBe("");
        expect(inventory()).toEqual(acquiredInventory);
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          acquiredJournal
        );
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
        expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
        expect(readFileSync(reportPath)).toEqual(reportBytes);
        expect(readFileSync(target)).toEqual(bytes);
        expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
          false
        );
        if (
          scenario === "third-rollback-acquired-next-fence" ||
          scenario === "third-rollback-acquired-next-fence-writer" ||
          scenario === "third-rollback-committed-successor"
        ) {
          const prepareNext = "prepare-third-selected-load-rollback-next-fence";
          const nextPath = join(fixture.base, "third-rollback-next-fence.json");
          const nextArgs = [
            ...rollbackArgs,
            "--third-rollback-next-fence-file",
            nextPath,
          ];
          const refused = run(prepareNext, nextArgs);
          expect(refused.status).toBe(1);
          expect(refused.stdout).toBe("");
          expect(refused.stderr).toContain(
            "THIRD_SELECTED_LOAD_ROLLBACK_PREDECESSOR_NOT_EXPIRED"
          );
          expect(existsSync(nextPath)).toBe(false);
          const notBefore = Math.max(
            record.deadlineEpochMs,
            acquiredOwner!.expiresAtEpochMs + 1
          );
          const expiryWait = performance.now() + 185000;
          while (Date.now() < notBefore) {
            if (performance.now() > expiryWait)
              throw Error("THIRD_ROLLBACK_NEXT_FENCE_EXPIRY_TIMEOUT");
            await new Promise((complete) =>
              setTimeout(
                complete,
                Math.min(1000, Math.max(1, notBefore - Date.now()))
              )
            );
          }
          const preparedNext = success(prepareNext, nextArgs);
          const nextBytes = readFileSync(nextPath);
          const next = verifyThirdSelectedLoadRollbackNextFence(
            nextBytes,
            bytes,
            family.prior.recoveryKey
          );
          expect(next).toMatchObject({
            runId: thirdInspection.runId,
            rollbackSha256: digest(bytes),
            evidence: {
              observedJournalSha256: digest(acquiredJournal),
              observedInventorySha256: digest(canonicalJson(acquiredInventory)),
              previousOwner: acquiredOwner,
            },
            owner: record.owner,
            fence: record.fence + 1,
          });
          expect(next.startedAtEpochMs).toBeGreaterThanOrEqual(notBefore);
          expect(preparedNext).toEqual({
            command: prepareNext,
            status: "third-load-rollback-next-fence-prepared",
            runId: thirdInspection.runId,
            generation: 3,
            rollbackSha256: digest(bytes),
            nextFenceSha256: digest(nextBytes),
            previousFence: record.fence,
            nextFence: record.fence + 1,
            activationAllowed: false,
            captureAllowed: false,
            loadAllowed: false,
            freezeAllowed: false,
          });
          expect(success(prepareNext, nextArgs)).toEqual(preparedNext);
          expect(readFileSync(nextPath)).toEqual(nextBytes);
          expect(inventory()).toEqual(acquiredInventory);
          expect(
            readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
          ).toEqual(acquiredJournal);
          expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
            catalog
          );
          expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
          expect(readFileSync(reportPath)).toEqual(reportBytes);
          if (scenario === "third-rollback-committed-successor") {
            const successorFraming = pathToFileURL(
              join(
                root,
                "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-successor-framing.js"
              )
            ).href;
            const probe = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(successorFraming)});const chunks=[];for await(const c of process.stdin)chunks.push(c);await e.resumeRecoveredGmailThirdSelectedLoadRollbackNextFenceForTest(f.decodeThirdSelectedLoadSuccessorFrame(Buffer.concat(chunks)));}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
            await stopThirdSelectedLoadTestChild(
              root,
              probe,
              "SELECTED_LOAD_TEST_ROLLBACK_CATALOG_COMMITTED",
              encodeThirdSelectedLoadSuccessorFrame({
                input: installInput,
                executionBaseline: freshStart,
                resumeIntent: bytes,
                successor: nextBytes,
              })
            );
            await verifyCommitted({
              path: nextPath,
              bytes: nextBytes,
              record: next,
            });
          }
          if (scenario === "third-rollback-acquired-next-fence-writer") {
            const resumeNext = "resume-third-selected-load-rollback-next-fence";
            const badNextPath = join(
              fixture.base,
              "third-rollback-next-fence-tampered.json"
            );
            const badNext = Buffer.concat([nextBytes, Buffer.from("\n")]);
            writeFileSync(badNextPath, badNext, { flag: "wx" });
            const refusedNext = run(resumeNext, [
              ...nextArgs.slice(0, -1),
              badNextPath,
            ]);
            expect(refusedNext.status).toBe(1);
            expect(refusedNext.stdout).toBe("");
            expect(readFileSync(badNextPath)).toEqual(badNext);
            expect(inventory()).toEqual(acquiredInventory);
            expect(
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
            ).toEqual(acquiredJournal);
            expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
              catalog
            );
            expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
            expect(readFileSync(reportPath)).toEqual(reportBytes);
            const completed = success(resumeNext, nextArgs);
            expect(completed).toMatchObject({
              status: "selected-load-complete",
              runId: thirdInspection.runId,
              generation: 4,
              activationAllowed: false,
              captureAllowed: false,
              loadAllowed: false,
            });
            const finalCatalog = readCanonicalSqliteLedgerReadOnly(catalogPath);
            expect(finalCatalog.generation).toBe(4);
            expect(finalCatalog.ledger.runs).toHaveLength(
              catalog.ledger.runs.length + 1
            );
            for (const previous of catalog.ledger.runs)
              expect(
                finalCatalog.ledger.runs.find(
                  ({ runId }) => runId === previous.runId
                )
              ).toEqual(previous);
            expect(
              finalCatalog.ledger.runs.filter(
                ({ runId }) => runId === thirdInspection.importRunId
              )
            ).toHaveLength(1);
            const finalJournal =
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
            const finalState =
              validateWeeklyJournalRecoverySnapshot(finalJournal);
            expect(finalState.ownership).toHaveLength(
              journalState.ownership.length
            );
            expect(
              finalState.ownership.find(({ scope }) => scope === owner!.scope)
            ).toEqual({
              ...acquiredOwner,
              owner: next.owner,
              fence: next.fence,
              expiresAtEpochMs: 0,
            });
            expect(
              finalState.ownership.filter(({ scope }) => scope !== owner!.scope)
            ).toEqual(
              journalState.ownership.filter(
                ({ scope }) => scope !== owner!.scope
              )
            );
            expect(
              finalState.stageArtifacts.filter(
                ({ runId, stage }) =>
                  runId === thirdInspection.runId && stage === "load"
              )
            ).toHaveLength(1);
            const snapshot = readFileSync(installerBackupPath);
            expect(snapshot).not.toEqual(priorSnapshot);
            expect(
              decryptLedgerSnapshot(snapshot, family.prior.recoveryKey)
            ).toEqual(finalCatalog.ledger);
            const installedNext = join(
              thirdDirectory,
              "rollback-next-fence.json"
            );
            expect(readFileSync(target)).toEqual(bytes);
            expect(readdirSync(target + "-stage")).toEqual([]);
            expect(readFileSync(installedNext)).toEqual(nextBytes);
            expect(readdirSync(installedNext + "-stage")).toEqual([]);
            const finalInventory = inventory();
            expect(success(resumeNext, nextArgs)).toEqual(completed);
            expect(success("execute-third-selected-load", startArgs)).toEqual({
              ...completed,
              command: "execute-third-selected-load",
            });
            expect(inventory()).toEqual(finalInventory);
            expect(
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
            ).toEqual(finalJournal);
            expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
              finalCatalog
            );
            expect(readFileSync(installerBackupPath)).toEqual(snapshot);
            expect(readFileSync(target)).toEqual(bytes);
            expect(readFileSync(installedNext)).toEqual(nextBytes);
          }
        }
        preserve = false;
        return;
      }
      if (
        scenario === "third-rollback-writer" ||
        scenario === "third-rollback-staged"
      ) {
        const resume = "resume-third-selected-load-rollback";
        const badResume = run(resume, [
          ...rollbackArgs.slice(0, -1),
          tamperedPath,
        ]);
        expect(badResume.status).toBe(1);
        expect(badResume.stdout).toBe("");
        expect(inventory()).toEqual(afterKill);
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          journalAfterKill
        );
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
        expect(readFileSync(installerBackupPath)).toEqual(priorSnapshot);
        let stagedIdentity: { dev: number; ino: number } | undefined;
        if (scenario === "third-rollback-staged") {
          const retryFraming = pathToFileURL(
            join(
              root,
              "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-resume-framing.js"
            )
          ).href;
          const target = join(thirdDirectory, "rollback-intent.json");
          const stage = target + "-stage";
          for (const [point, marker] of [
            ["successor-flushed", "SELECTED_LOAD_TEST_SUCCESSOR_FLUSHED"],
            ["successor-linked", "SELECTED_LOAD_TEST_SUCCESSOR_LINKED"],
          ] as const) {
            const probe = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(retryFraming)});const chunks=[];for await(const c of process.stdin)chunks.push(c);await e.resumeRecoveredGmailThirdSelectedLoadRollbackForTest(f.decodeThirdSelectedLoadResumeFrame(Buffer.concat(chunks)),${JSON.stringify(point)});}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
            await stopThirdSelectedLoadTestChild(
              root,
              probe,
              marker,
              encodeThirdSelectedLoadResumeFrame({
                input: installInput,
                executionBaseline: freshStart,
                resumeIntent: bytes,
              })
            );
            const names = readdirSync(stage);
            expect(names).toHaveLength(1);
            expect(names[0]).toMatch(
              /^rollback-intent\.json(?:\.\d+\.[a-f0-9]{16}\.tmp){1,2}$/
            );
            const candidate = join(stage, names[0]!);
            expect(readFileSync(candidate)).toEqual(bytes);
            const candidateStat = lstatSync(candidate);
            if (point === "successor-flushed") {
              expect(existsSync(target)).toBe(false);
              expect(candidateStat.nlink).toBe(1);
              stagedIdentity = {
                dev: candidateStat.dev,
                ino: candidateStat.ino,
              };
            } else {
              expect(candidateStat).toMatchObject({
                ...stagedIdentity,
                nlink: 2,
              });
              expect(lstatSync(target)).toMatchObject({
                ...stagedIdentity,
                nlink: 2,
              });
              expect(readFileSync(target)).toEqual(bytes);
            }
            const observedJournal =
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
            expect(observedJournal).toEqual(journalAfterKill);
            expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
              catalog
            );
            expect(
              validateWeeklyJournalRecoverySnapshot(
                observedJournal
              ).stageArtifacts.some(
                ({ runId, stage }) =>
                  runId === thirdInspection.runId && stage === "load"
              )
            ).toBe(false);
            expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
              false
            );
          }
        }
        const completed = success(resume, rollbackArgs);
        expect(completed).toMatchObject({
          status: "selected-load-complete",
          runId: thirdInspection.runId,
          generation: 4,
          loadAllowed: false,
          captureAllowed: false,
          activationAllowed: false,
        });
        const finalCatalog = readCanonicalSqliteLedgerReadOnly(catalogPath);
        expect(finalCatalog.generation).toBe(4);
        expect(finalCatalog.ledger.runs).toHaveLength(
          catalog.ledger.runs.length + 1
        );
        for (const previous of catalog.ledger.runs)
          expect(
            finalCatalog.ledger.runs.find(
              ({ runId }) => runId === previous.runId
            )
          ).toEqual(previous);
        expect(
          finalCatalog.ledger.runs.filter(
            ({ runId }) => runId === thirdInspection.importRunId
          )
        ).toHaveLength(1);
        const finalJournal =
          readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
        const finalState = validateWeeklyJournalRecoverySnapshot(finalJournal);
        expect(finalState.ownership).toHaveLength(
          journalState.ownership.length
        );
        expect(
          finalState.ownership.find(({ scope }) => scope === owner!.scope)
        ).toEqual({
          ...owner,
          owner: record.owner,
          fence: record.fence,
          expiresAtEpochMs: 0,
        });
        expect(
          finalState.ownership.filter(({ scope }) => scope !== owner!.scope)
        ).toEqual(
          journalState.ownership.filter(({ scope }) => scope !== owner!.scope)
        );
        expect(
          finalState.stageArtifacts.filter(
            ({ runId, stage }) =>
              runId === thirdInspection.runId && stage === "load"
          )
        ).toHaveLength(1);
        const snapshot = readFileSync(installerBackupPath);
        expect(snapshot).not.toEqual(priorSnapshot);
        expect(
          decryptLedgerSnapshot(snapshot, family.prior.recoveryKey)
        ).toEqual(finalCatalog.ledger);
        const installedRollback = join(thirdDirectory, "rollback-intent.json");
        expect(readFileSync(installedRollback)).toEqual(bytes);
        expect(readdirSync(installedRollback + "-stage")).toEqual([]);
        if (stagedIdentity)
          expect(lstatSync(installedRollback)).toMatchObject({
            ...stagedIdentity,
            nlink: 1,
          });
        const finalInventory = inventory();
        expect(
          finalInventory.filter(({ path }) =>
            [String(firstResult.runId), String(loaded.runId)].some((runId) =>
              path.startsWith(`recovery-gmail-load/${runId}/`)
            )
          )
        ).toEqual(priorEntries);
        expect(success(resume, rollbackArgs)).toEqual(completed);
        expect(success("execute-third-selected-load", startArgs)).toEqual({
          ...completed,
          command: "execute-third-selected-load",
        });
        expect(inventory()).toEqual(finalInventory);
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          finalJournal
        );
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
          finalCatalog
        );
        expect(readFileSync(installerBackupPath)).toEqual(snapshot);
        expect(readFileSync(installedRollback)).toEqual(bytes);
      }
      preserve = false;
      return;
    }
    if (
      scenario === "completion-prefix" ||
      scenario === "completion-before-intent" ||
      scenario === "completion-intent-partial"
    ) {
      const module = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-executor.js"
        )
      ).href;
      const framing = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-start-framing.js"
        )
      ).href;
      const point =
        scenario === "completion-prefix" ? "history-first-chunk" : scenario;
      const script = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(framing)});const chunks=[];for await(const c of process.stdin)chunks.push(c);const input=f.decodeThirdSelectedLoadStartFrame(Buffer.concat(chunks));await e.executeRecoveredGmailThirdSelectedLoadForTest(input.input,input.executionBaseline,${JSON.stringify(point)});}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
      await stopThirdSelectedLoadTestChild(
        root,
        script,
        scenario === "completion-prefix"
          ? "SELECTED_LOAD_TEST_HISTORY_FIRST_CHUNK"
          : scenario === "completion-before-intent"
            ? "SELECTED_LOAD_TEST_COMPLETION_BEFORE_INTENT"
            : "SELECTED_LOAD_TEST_COMPLETION_INTENT_PARTIAL",
        encodeThirdSelectedLoadStartFrame(execution)
      );
      const catalogBefore = readCanonicalSqliteLedgerReadOnly(catalogPath);
      expect(catalogBefore.generation).toBe(4);
      expect(
        catalogBefore.ledger.runs.filter(
          ({ runId }) => runId === thirdInspection.importRunId
        )
      ).toHaveLength(1);
      const journalBefore =
        readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
      const journalState = validateWeeklyJournalRecoverySnapshot(journalBefore);
      const owner = journalState.ownership.find(
        ({ scope }) => scope === "prodigic/zivv/production"
      );
      expect(owner).toBeDefined();
      expect(owner!.expiresAtEpochMs).toBeGreaterThan(Date.now());
      expect(
        journalState.stageArtifacts.filter(
          ({ runId, stage }) =>
            runId === thirdInspection.runId && stage === "load"
        )
      ).toHaveLength(1);
      const inventory = () =>
        openPreparedRuntimeForAdmission(
          fixture.input
        ).inventoryGmailSelectedLoadExecution();
      const prefix = inventory();
      const intentPath = join(thirdDirectory, "completion-intent.json");
      const intentBytes = existsSync(intentPath)
        ? readFileSync(intentPath)
        : undefined;
      const intentStage = intentPath + "-stage";
      const candidateNames = existsSync(intentStage)
        ? readdirSync(intentStage)
        : [];
      const candidatePath =
        candidateNames.length === 1
          ? join(intentStage, candidateNames[0]!)
          : undefined;
      const candidateBytes = candidatePath
        ? readFileSync(candidatePath)
        : undefined;
      const candidateIdentity = candidatePath
        ? lstatSync(candidatePath)
        : undefined;
      if (scenario === "completion-before-intent") {
        expect(intentBytes).toBeUndefined();
        expect(existsSync(intentStage)).toBe(false);
      } else if (scenario === "completion-intent-partial") {
        expect(intentBytes).toBeUndefined();
        expect(candidateNames).toHaveLength(1);
        expect(candidateBytes!.length).toBe(32);
      } else expect(intentBytes).toBeDefined();
      const chunkPath = join(thirdDirectory, "history-catalog-000.bin");
      const chunkBytes = existsSync(chunkPath)
        ? readFileSync(chunkPath)
        : undefined;
      const chunkIdentity = chunkBytes ? lstatSync(chunkPath) : undefined;
      if (scenario === "completion-prefix") expect(chunkBytes).toBeDefined();
      else expect(chunkBytes).toBeUndefined();
      const snapshotBytes = readFileSync(installerBackupPath);
      const snapshotIdentity = lstatSync(installerBackupPath);
      const reportPath = join(
        root,
        "checkout/data/ingestion/reports",
        `${digest(thirdInspection.importRunId)}.json`
      );
      const reportBytes = readFileSync(reportPath);
      expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(false);
      const inspectCommand = "inspect-third-selected-load-completion";
      const recoverCommand = "recover-third-selected-load-completion";
      expect(success(inspectCommand, startArgs)).toMatchObject({
        status: "completion-pending",
        lease: { status: "active" },
        loadAllowed: false,
      });
      const active = run(recoverCommand, startArgs);
      expect(active.status).toBe(1);
      expect(active.stdout).toBe("");
      expect(active.stderr).toContain(
        "RECOVERY_GMAIL_SELECTED_LOAD_LEASE_ACTIVE"
      );
      expect(inventory()).toEqual(prefix);
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
        catalogBefore
      );
      expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
        journalBefore
      );
      const waitUntil = performance.now() + 185000;
      while (Date.now() <= owner!.expiresAtEpochMs) {
        if (performance.now() > waitUntil)
          throw Error("THIRD_COMPLETION_LEASE_WAIT_TIMEOUT");
        await new Promise((resolveWait) =>
          setTimeout(
            resolveWait,
            Math.min(
              1000,
              Math.max(1, owner!.expiresAtEpochMs - Date.now() + 1)
            )
          )
        );
      }
      expect(success(inspectCommand, startArgs)).toMatchObject({
        status: "completion-pending",
        lease: { status: "expired", expiresAtEpochMs: owner!.expiresAtEpochMs },
        loadAllowed: false,
      });
      expect(inventory()).toEqual(prefix);
      expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
        journalBefore
      );
      const unexpected = join(thirdDirectory, "history-unexpected.bin");
      const unexpectedBytes = Buffer.from("unrelated history");
      writeFileSync(unexpected, unexpectedBytes, { flag: "wx" });
      try {
        const withUnexpected = inventory();
        const refused = run(recoverCommand, startArgs);
        expect(refused.status).toBe(1);
        expect(refused.stdout).toBe("");
        expect(inventory()).toEqual(withUnexpected);
        expect(readFileSync(unexpected)).toEqual(unexpectedBytes);
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          journalBefore
        );
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
          catalogBefore
        );
      } finally {
        unlinkSync(unexpected);
      }
      expect(inventory()).toEqual(prefix);
      if (candidatePath && candidateBytes) {
        const tampered = Buffer.from(candidateBytes);
        tampered[0] = tampered[0]! ^ 1;
        writeFileSync(candidatePath, tampered);
        try {
          const changed = inventory();
          const refused = run(recoverCommand, startArgs);
          expect(refused.status).toBe(1);
          expect(refused.stdout).toBe("");
          expect(inventory()).toEqual(changed);
          expect(readFileSync(candidatePath)).toEqual(tampered);
          expect(
            readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
          ).toEqual(journalBefore);
          expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
            catalogBefore
          );
        } finally {
          writeFileSync(candidatePath, candidateBytes);
        }
        expect(inventory()).toEqual(prefix);
      }
      const completed = success(recoverCommand, startArgs);
      expect(completed).toMatchObject({
        status: "selected-load-complete",
        runId: thirdInspection.runId,
        generation: 4,
        loadAllowed: false,
        captureAllowed: false,
        activationAllowed: false,
      });
      expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(true);
      const settledIntent = readFileSync(intentPath);
      if (intentBytes) expect(settledIntent).toEqual(intentBytes);
      if (candidateBytes) {
        expect(settledIntent.subarray(0, candidateBytes.length)).toEqual(
          candidateBytes
        );
        expect(lstatSync(intentPath).ino).toBe(candidateIdentity!.ino);
        expect(readdirSync(intentStage)).toEqual([]);
      }
      if (chunkBytes) {
        expect(readFileSync(chunkPath)).toEqual(chunkBytes);
        expect(lstatSync(chunkPath).ino).toBe(chunkIdentity!.ino);
      }
      expect(readFileSync(installerBackupPath)).toEqual(snapshotBytes);
      expect(lstatSync(installerBackupPath).ino).toBe(snapshotIdentity.ino);
      expect(readFileSync(reportPath)).toEqual(reportBytes);
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
        catalogBefore
      );
      const journalAfter =
        readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
      const released = validateWeeklyJournalRecoverySnapshot(journalAfter);
      expect(released.ownership).toHaveLength(journalState.ownership.length);
      expect(
        released.ownership.find(({ scope }) => scope === owner!.scope)
      ).toEqual({ ...owner, expiresAtEpochMs: 0 });
      expect(
        released.ownership.filter(({ scope }) => scope !== owner!.scope)
      ).toEqual(
        journalState.ownership.filter(({ scope }) => scope !== owner!.scope)
      );
      expect(
        released.stageArtifacts.filter(
          ({ runId, stage }) =>
            runId === thirdInspection.runId && stage === "load"
        )
      ).toHaveLength(1);
      const completedInventory = inventory();
      expect(success(recoverCommand, startArgs)).toEqual(completed);
      expect(success(inspectCommand, startArgs)).toMatchObject({
        status: "selected-load-complete",
        resultSha256: completed.resultSha256,
        lease: { status: "released" },
      });
      expect(success("execute-third-selected-load", startArgs)).toEqual({
        ...completed,
        command: "execute-third-selected-load",
      });
      expect(inventory()).toEqual(completedInventory);
      expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
        journalAfter
      );
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
        catalogBefore
      );
      expect(readFileSync(installerBackupPath)).toEqual(snapshotBytes);
      preserve = false;
      return;
    }
    if (scenario !== "complete") {
      const module = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-executor.js"
        )
      ).href;
      const framing = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-framing.js"
        )
      ).href;
      const script = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(framing)});const chunks=[];for await(const c of process.stdin)chunks.push(c);const input=f.decodeRecoveryGmailThirdSelectedLoadFrame(Buffer.concat(chunks));const start=(await import('node:fs')).readFileSync(${JSON.stringify(detachedStartPath)});await e.executeRecoveredGmailThirdSelectedLoadForTest(input,start);}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
      await stopThirdSelectedLoadTestChild(
        root,
        script,
        "SELECTED_LOAD_TEST_CATALOG_COMMITTED",
        encodeRecoveryGmailThirdSelectedLoadFrame(installInput)
      );

      const committed = readCanonicalSqliteLedgerReadOnly(catalogPath);
      const interruptedJournal =
        readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
      expect(committed.generation).toBe(4);
      expect(committed.ledger.runs).toHaveLength(
        catalog.ledger.runs.length + 1
      );
      for (const oldRun of catalog.ledger.runs)
        expect(
          committed.ledger.runs.find(({ runId }) => runId === oldRun.runId)
        ).toEqual(oldRun);
      expect(
        committed.ledger.runs.some(
          ({ runId }) => runId === thirdInspection.importRunId
        )
      ).toBe(true);
      expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(false);
      const inventory = () =>
        openPreparedRuntimeForAdmission(
          fixture.input
        ).inventoryGmailSelectedLoadExecution();
      const entries = inventory();
      const predecessorEntries = entries.filter(({ path }) =>
        [String(firstResult.runId), String(loaded.runId)].some((runId) =>
          path.startsWith(`recovery-gmail-load/${runId}/`)
        )
      );
      expect(predecessorEntries.length).toBeGreaterThan(0);
      const importReportPath = join(
        root,
        "checkout/data/ingestion/reports",
        `${digest(thirdInspection.importRunId)}.json`
      );
      const importReportBytes = readFileSync(importReportPath);
      const catalogBytes = readFileSync(catalogPath);
      const journalBytes = readFileSync(journalPath);
      const assertPreserved = (expectedInventory = entries) => {
        expect(readFileSync(catalogPath)).toEqual(catalogBytes);
        expect(readFileSync(journalPath)).toEqual(journalBytes);
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
          committed
        );
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          interruptedJournal
        );
        expect(inventory()).toEqual(expectedInventory);
      };
      const report = success(
        "inspect-third-selected-load-interruption",
        startArgs
      );
      expect(report).toMatchObject({
        status: "third-load-committed-interrupted",
        runId: thirdInspection.runId,
        generation: 4,
        activationAllowed: false,
        captureAllowed: false,
        loadAllowed: false,
      });
      expect(["active", "expired"]).toContain(
        (report.lease as { status: string }).status
      );
      assertPreserved();
      const badStartPath = join(fixture.base, "third-tampered-start.json");
      writeFileSync(
        badStartPath,
        Buffer.concat([freshStart, Buffer.from("\n")])
      );
      const refusal = run("inspect-third-selected-load-interruption", [
        ...startArgs.slice(0, -1),
        badStartPath,
      ]);
      expect(refusal.status).toBe(1);
      expect(refusal.stdout).toBe("");
      expect(readFileSync(badStartPath)).toEqual(
        Buffer.concat([freshStart, Buffer.from("\n")])
      );
      assertPreserved();
      const unexpectedPath = join(thirdDirectory, "unrelated.txt");
      writeFileSync(unexpectedPath, "preserve this file", { flag: "wx" });
      try {
        const withUnexpected = inventory();
        expect(
          run("inspect-third-selected-load-interruption", startArgs).status
        ).toBe(1);
        expect(readFileSync(unexpectedPath, "utf8")).toBe("preserve this file");
        expect(inventory()).toEqual(withUnexpected);
        expect(readFileSync(catalogPath)).toEqual(catalogBytes);
        expect(readFileSync(journalPath)).toEqual(journalBytes);
      } finally {
        unlinkSync(unexpectedPath);
      }
      assertPreserved();
      const resumeIntentFile = join(fixture.base, "third-resume-intent.json");
      const resumeArgs = [
        ...startArgs,
        "--third-resume-intent-file",
        resumeIntentFile,
      ];
      const lease = report.lease as {
        status: string;
        expiresAtEpochMs: number;
      };
      expect(Number.isSafeInteger(lease.expiresAtEpochMs)).toBe(true);
      expect(lease.expiresAtEpochMs - Date.now()).toBeLessThanOrEqual(180_000);
      // Leave enough time for the CLI to inspect the still-active lease.
      if (
        lease.status === "active" &&
        lease.expiresAtEpochMs - Date.now() > 5_000
      ) {
        const active = run("prepare-third-selected-load-resume", resumeArgs);
        expect(active.status).toBe(1);
        expect(active.stdout).toBe("");
        expect(active.stderr).toContain(
          "THIRD_SELECTED_LOAD_LEASE_NOT_EXPIRED"
        );
        expect(existsSync(resumeIntentFile)).toBe(false);
        assertPreserved();
      }
      const deadline = Date.now() + 185_000;
      while (Date.now() <= lease.expiresAtEpochMs) {
        if (Date.now() > deadline) throw Error("LEASE_WAIT_TIMEOUT");
        await new Promise((resolveWait) =>
          setTimeout(
            resolveWait,
            Math.min(1000, Math.max(1, lease.expiresAtEpochMs - Date.now() + 1))
          )
        );
      }
      const preparedResume = success(
        "prepare-third-selected-load-resume",
        resumeArgs
      );
      const resumeBytes = readFileSync(resumeIntentFile);
      expect(preparedResume).toEqual({
        command: "prepare-third-selected-load-resume",
        status: "third-load-resume-prepared",
        runId: thirdInspection.runId,
        generation: 4,
        resumeIntentSha256: digest(resumeBytes),
        activationAllowed: false,
        captureAllowed: false,
        loadAllowed: false,
        freezeAllowed: false,
      });
      const intent = verifyThirdSelectedLoadResumeIntent(
        resumeBytes,
        family.prior.recoveryKey
      );
      expect(intent).toMatchObject({
        runId: report.runId,
        generation: report.generation,
        admissionSha256: report.admissionSha256,
        executionBaselineSha256: report.executionBaselineSha256,
        completedPrefixSha256: report.completedPrefixSha256,
        journalSha256: report.journalSha256,
        inventorySha256: report.inventorySha256,
        ledgerRevision: report.ledgerRevision,
        backupSha256: report.backupSha256,
        backupSize: readFileSync(installerBackupPath).length,
        reportSha256: report.reportSha256,
        previousOwner: { expiresAtEpochMs: lease.expiresAtEpochMs },
      });
      expect(intent.startedAtEpochMs).toBeGreaterThan(lease.expiresAtEpochMs);
      assertPreserved();
      expect(success("prepare-third-selected-load-resume", resumeArgs)).toEqual(
        preparedResume
      );
      expect(readFileSync(resumeIntentFile)).toEqual(resumeBytes);
      assertPreserved();
      const badIntentFile = join(fixture.base, "third-tampered-resume.json");
      writeFileSync(
        badIntentFile,
        Buffer.concat([resumeBytes, Buffer.from("\n")])
      );
      const badResume = run("resume-third-selected-load", [
        ...resumeArgs.slice(0, -1),
        badIntentFile,
      ]);
      expect(badResume.status).toBe(1);
      expect(badResume.stdout).toBe("");
      assertPreserved();

      const retryTarget = join(thirdDirectory, "resume-intent.json");
      const retryStage = retryTarget + "-stage";
      const retryFraming = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-resume-framing.js"
        )
      ).href;
      const pauseRetry = async (
        pause: "intent-flushed" | "intent-linked" | "lease-acquired",
        marker: string
      ) => {
        const probe = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(retryFraming)});const chunks=[];for await(const c of process.stdin)chunks.push(c);await e.resumeRecoveredGmailThirdSelectedLoadForTest(f.decodeThirdSelectedLoadResumeFrame(Buffer.concat(chunks)),${JSON.stringify(pause)});}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
        await stopThirdSelectedLoadTestChild(
          root,
          probe,
          marker,
          encodeThirdSelectedLoadResumeFrame({
            input: installInput,
            executionBaseline: freshStart,
            resumeIntent: resumeBytes,
          })
        );
      };
      if (scenario !== "staged-retry") {
        const inspect = "inspect-third-selected-load-acquired-retry";
        const before = run(inspect, resumeArgs);
        expect(before.status).toBe(1);
        expect(before.stdout).toBe("");
        assertPreserved();
        await pauseRetry("lease-acquired", "SELECTED_LOAD_TEST_LEASE_ACQUIRED");

        // A writable SQLite guard can checkpoint already-committed pages.
        // Compare the logical revision across acquisition and the main file
        // bytes across the read-only inspection and refusal calls.
        const acquiredCatalogFileSha256 = digest(readFileSync(catalogPath));
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
          committed
        );
        const observedJournal =
          readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
        const observed = validateWeeklyJournalRecoverySnapshot(observedJournal);
        const initial =
          validateWeeklyJournalRecoverySnapshot(interruptedJournal);
        expect(observedJournal).not.toEqual(interruptedJournal);
        expect({
          ...observed,
          digest: initial.digest,
          ownership: initial.ownership,
        }).toEqual(initial);
        const otherOwners = (owners: typeof observed.ownership) =>
          owners.filter(({ scope }) => scope !== intent.previousOwner.scope);
        expect(otherOwners(observed.ownership)).toEqual(
          otherOwners(initial.ownership)
        );
        const retryOwner = observed.ownership.find(
          ({ scope }) => scope === intent.previousOwner.scope
        );
        expect(retryOwner).toMatchObject({
          owner: intent.owner,
          fence: intent.fence,
        });
        expect(retryOwner?.expiresAtEpochMs).toBeGreaterThan(
          intent.startedAtEpochMs
        );
        expect(retryOwner?.expiresAtEpochMs).toBeLessThanOrEqual(
          intent.deadlineEpochMs
        );

        expect(readFileSync(retryTarget)).toEqual(resumeBytes);
        expect(lstatSync(retryTarget).nlink).toBe(1);
        expect(readdirSync(retryStage)).toEqual([]);
        const acquiredInventory = inventory();
        const retryRelative =
          "recovery-gmail-load/" +
          thirdInspection.runId +
          "/resume-intent.json";
        expect(acquiredInventory).toHaveLength(entries.length + 2);
        expect(
          acquiredInventory.filter(
            ({ path }) =>
              path !== retryRelative && path !== retryRelative + "-stage"
          )
        ).toEqual(entries);
        const acquiredReport = success(inspect, resumeArgs);
        expect(acquiredReport).toMatchObject({
          status: "third-load-retry-acquired-interrupted",
          runId: thirdInspection.runId,
          generation: 4,
          originalJournalSha256: digest(interruptedJournal),
          observedJournalSha256: digest(observedJournal),
          observedInventorySha256: digest(canonicalJson(acquiredInventory)),
          retryIntentSha256: digest(resumeBytes),
          retryFence: intent.fence,
          lease: {
            status: "active",
            expiresAtEpochMs: retryOwner?.expiresAtEpochMs,
            loadAllowed: false,
          },
          activationAllowed: false,
          captureAllowed: false,
          loadAllowed: false,
          freezeAllowed: false,
        });
        const tampered = run(inspect, [
          ...resumeArgs.slice(0, -1),
          badIntentFile,
        ]);
        expect(tampered.status).toBe(1);
        expect(tampered.stdout).toBe("");
        const unauthorizedReplay = run(
          "resume-third-selected-load",
          resumeArgs
        );
        expect(unauthorizedReplay.status).toBe(1);
        expect(unauthorizedReplay.stdout).toBe("");

        const prepareSuccessor = "prepare-third-selected-load-retry-successor";
        const successorPath = join(fixture.base, "third-retry-successor.json");
        const successorArgs = [
          ...resumeArgs,
          "--third-retry-successor-file",
          successorPath,
        ];
        const activeLease = run(prepareSuccessor, successorArgs);
        expect(activeLease.status).toBe(1);
        expect(activeLease.stdout).toBe("");
        expect(activeLease.stderr).toContain(
          "THIRD_SELECTED_LOAD_RETRY_LEASE_NOT_EXPIRED"
        );
        expect(existsSync(successorPath)).toBe(false);
        const waitDeadline = performance.now() + 185_000;
        while (Date.now() <= intent.deadlineEpochMs) {
          if (performance.now() > waitDeadline)
            throw Error("THIRD_RETRY_EXPIRY_OBSERVATION_TIMEOUT");
          await new Promise((resolveWait) =>
            setTimeout(
              resolveWait,
              Math.min(
                1000,
                Math.max(1, intent.deadlineEpochMs - Date.now() + 1)
              )
            )
          );
        }
        expect(success(inspect, resumeArgs)).toMatchObject({
          observedJournalSha256: digest(observedJournal),
          observedInventorySha256: digest(canonicalJson(acquiredInventory)),
          lease: {
            status: "expired",
            expiresAtEpochMs: retryOwner?.expiresAtEpochMs,
          },
        });
        const preparedSuccessor = success(prepareSuccessor, successorArgs);
        const successorBytes = readFileSync(successorPath);
        const successor = verifyThirdSelectedLoadRetrySuccessor(
          successorBytes,
          resumeBytes,
          family.prior.recoveryKey
        );
        expect(successor).toMatchObject({
          runId: thirdInspection.runId,
          retryIntentSha256: digest(resumeBytes),
          observedJournalSha256: digest(observedJournal),
          observedInventorySha256: digest(canonicalJson(acquiredInventory)),
          previousOwner: retryOwner,
          owner: intent.owner,
          fence: intent.fence + 1,
        });
        expect(successor.startedAtEpochMs).toBeGreaterThanOrEqual(
          intent.deadlineEpochMs
        );
        expect(preparedSuccessor).toEqual({
          command: prepareSuccessor,
          status: "third-load-retry-successor-prepared",
          runId: thirdInspection.runId,
          generation: 4,
          successorSha256: digest(successorBytes),
          observedJournalSha256: digest(observedJournal),
          observedInventorySha256: digest(canonicalJson(acquiredInventory)),
          retryFence: intent.fence,
          successorFence: intent.fence + 1,
          activationAllowed: false,
          captureAllowed: false,
          loadAllowed: false,
          freezeAllowed: false,
        });
        expect(success(prepareSuccessor, successorArgs)).toEqual(
          preparedSuccessor
        );
        expect(readFileSync(successorPath)).toEqual(successorBytes);

        const badSuccessorPath = join(
          fixture.base,
          "third-retry-successor-tampered.json"
        );
        const badSuccessor = Buffer.concat([successorBytes, Buffer.from("\n")]);
        writeFileSync(badSuccessorPath, badSuccessor, { flag: "wx" });
        const badPrepared = run(prepareSuccessor, [
          ...successorArgs.slice(0, -1),
          badSuccessorPath,
        ]);
        expect(badPrepared.status).toBe(1);
        expect(badPrepared.stdout).toBe("");
        expect(readFileSync(badSuccessorPath)).toEqual(badSuccessor);
        expect(digest(readFileSync(catalogPath))).toBe(
          acquiredCatalogFileSha256
        );
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
          committed
        );
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          observedJournal
        );
        expect(readFileSync(importReportPath)).toEqual(importReportBytes);
        expect(readFileSync(installerBackupPath)).toEqual(
          backupBeforeThirdInstall
        );
        expect(inventory()).toEqual(acquiredInventory);
        expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
          false
        );

        if (
          scenario === "backup-flushed" ||
          scenario === "backup-installed" ||
          scenario === "backup-continuation-acquired"
        ) {
          const successorFraming = pathToFileURL(
            join(
              root,
              "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-successor-framing.js"
            )
          ).href;
          const flushed = scenario === "backup-flushed";
          const point = flushed
            ? "third-backup-flushed"
            : "third-backup-installed-release";
          const marker = flushed
            ? "SELECTED_LOAD_TEST_THIRD_BACKUP_FLUSHED"
            : "SELECTED_LOAD_TEST_THIRD_BACKUP_INSTALLED";
          const probe = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(successorFraming)});const chunks=[];for await(const c of process.stdin)chunks.push(c);await e.resumeRecoveredGmailThirdSelectedLoadSuccessorForTest(f.decodeThirdSelectedLoadSuccessorFrame(Buffer.concat(chunks)),${JSON.stringify(point)});}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
          await stopThirdSelectedLoadTestChild(
            root,
            probe,
            marker,
            encodeThirdSelectedLoadSuccessorFrame({
              input: installInput,
              executionBaseline: freshStart,
              resumeIntent: resumeBytes,
              successor: successorBytes,
            }),
            !flushed
          );

          const interruptedBackupJournal =
            readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
          const held = validateWeeklyJournalRecoverySnapshot(
            interruptedBackupJournal
          );
          expect({
            ...held,
            digest: observed.digest,
            ownership: observed.ownership,
          }).toEqual(observed);
          expect(otherOwners(held.ownership)).toEqual(
            otherOwners(observed.ownership)
          );
          const backupOwner = held.ownership.find(
            ({ scope }) => scope === successor.previousOwner.scope
          );
          expect(backupOwner).toMatchObject({
            owner: successor.owner,
            fence: successor.fence,
          });
          if (flushed)
            expect(backupOwner?.expiresAtEpochMs).toBeLessThanOrEqual(
              successor.deadlineEpochMs
            );
          else expect(backupOwner?.expiresAtEpochMs).toBe(0);

          const files = readdirSync(dirname(installerBackupPath)).filter(
            (name) => name.startsWith(basename(installerBackupPath) + ".")
          );
          expect(files).toHaveLength(flushed ? 1 : 0);
          const refreshedPath = flushed
            ? join(dirname(installerBackupPath), files[0]!)
            : installerBackupPath;
          const refreshed = readFileSync(refreshedPath);
          if (flushed)
            expect(readFileSync(installerBackupPath)).toEqual(
              backupBeforeThirdInstall
            );
          else expect(refreshed).not.toEqual(backupBeforeThirdInstall);
          expect(
            decryptLedgerSnapshot(refreshed, family.prior.recoveryKey)
          ).toEqual(committed.ledger);

          const backupInventory = inventory();
          const backupCatalogFileSha256 = digest(readFileSync(catalogPath));
          const inspectBackup =
            "inspect-third-selected-load-backup-interruption";
          const inspected = success(inspectBackup, successorArgs);
          expect(inspected).toMatchObject({
            status: "third-load-backup-refresh-interrupted",
            runId: thirdInspection.runId,
            generation: 4,
            ledgerRevision: report.ledgerRevision,
            originalJournalSha256: digest(interruptedJournal),
            observedJournalSha256: digest(interruptedBackupJournal),
            observedInventorySha256: digest(canonicalJson(backupInventory)),
            backupState: flushed ? "flushed" : "installed",
            inheritedBackupSha256: digest(backupBeforeThirdInstall),
            snapshotSha256: digest(refreshed),
            snapshotSize: refreshed.length,
            fence: successor.fence,
            lease: {
              status: flushed ? "active" : "released",
              expiresAtEpochMs: backupOwner?.expiresAtEpochMs,
              loadAllowed: false,
            },
            activationAllowed: false,
            captureAllowed: false,
            loadAllowed: false,
            freezeAllowed: false,
          });
          const tamperedInspection = run(inspectBackup, [
            ...successorArgs.slice(0, -1),
            badSuccessorPath,
          ]);
          expect(tamperedInspection.status).toBe(1);
          expect(tamperedInspection.stdout).toBe("");

          const prepareContinuation =
            "prepare-third-selected-load-backup-continuation";
          const continuationPath = join(
            fixture.base,
            "third-backup-continuation.json"
          );
          const continuationArgs = [
            ...successorArgs,
            "--third-backup-continuation-file",
            continuationPath,
          ];
          const early = run(prepareContinuation, continuationArgs);
          expect(early.status).toBe(1);
          expect(early.stdout).toBe("");
          expect(early.stderr).toContain(
            "THIRD_SELECTED_LOAD_BACKUP_LEASE_NOT_EXPIRED"
          );
          expect(existsSync(continuationPath)).toBe(false);
          const continuationWaitDeadline = performance.now() + 185_000;
          while (Date.now() <= successor.deadlineEpochMs) {
            if (performance.now() > continuationWaitDeadline)
              throw Error(
                "THIRD_BACKUP_CONTINUATION_EXPIRY_OBSERVATION_TIMEOUT"
              );
            await new Promise((resolveWait) =>
              setTimeout(
                resolveWait,
                Math.min(
                  1000,
                  Math.max(1, successor.deadlineEpochMs - Date.now() + 1)
                )
              )
            );
          }
          const prepared = success(prepareContinuation, continuationArgs);
          const continuationBytes = readFileSync(continuationPath);
          const continuation = verifyThirdSelectedLoadBackupContinuation(
            continuationBytes,
            family.prior.recoveryKey
          );
          expect(continuation).toMatchObject({
            evidence: {
              runId: thirdInspection.runId,
              resumeIntentSha256: digest(resumeBytes),
              successorSha256: digest(successorBytes),
              observedJournalSha256: digest(interruptedBackupJournal),
              observedInventorySha256: digest(canonicalJson(backupInventory)),
              backupState: flushed ? "flushed" : "installed",
              stagedBackupPath: flushed
                ? backupInventory.find(({ path }) =>
                    path.endsWith("/" + files[0]!)
                  )?.path
                : null,
              snapshotSha256: digest(refreshed),
              snapshotSize: refreshed.length,
              previousOwner: backupOwner,
              priorDeadlineEpochMs: successor.deadlineEpochMs,
            },
            owner: successor.owner,
            fence: successor.fence + 1,
          });
          expect(continuation.startedAtEpochMs).toBeGreaterThanOrEqual(
            successor.deadlineEpochMs
          );
          expect(prepared).toEqual({
            command: prepareContinuation,
            status: "third-load-backup-continuation-prepared",
            runId: thirdInspection.runId,
            generation: 4,
            continuationSha256: digest(continuationBytes),
            backupState: flushed ? "flushed" : "installed",
            snapshotSha256: digest(refreshed),
            previousFence: successor.fence,
            continuationFence: successor.fence + 1,
            activationAllowed: false,
            captureAllowed: false,
            loadAllowed: false,
            freezeAllowed: false,
          });
          expect(success(prepareContinuation, continuationArgs)).toEqual(
            prepared
          );
          expect(readFileSync(continuationPath)).toEqual(continuationBytes);

          const badContinuationPath = join(
            fixture.base,
            "third-backup-continuation-tampered.json"
          );
          const badContinuation = Buffer.concat([
            continuationBytes,
            Buffer.from("\n"),
          ]);
          writeFileSync(badContinuationPath, badContinuation, { flag: "wx" });
          const badPreparedContinuation = run(prepareContinuation, [
            ...continuationArgs.slice(0, -1),
            badContinuationPath,
          ]);
          expect(badPreparedContinuation.status).toBe(1);
          expect(badPreparedContinuation.stdout).toBe("");
          expect(readFileSync(badContinuationPath)).toEqual(badContinuation);
          expect(inventory()).toEqual(backupInventory);
          expect(
            readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
          ).toEqual(interruptedBackupJournal);
          expect(digest(readFileSync(catalogPath))).toBe(
            backupCatalogFileSha256
          );
          expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
            committed
          );
          expect(readFileSync(refreshedPath)).toEqual(refreshed);
          expect(readFileSync(importReportPath)).toEqual(importReportBytes);
          expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
            false
          );
          const executeContinuation =
            "resume-third-selected-load-backup-continuation";
          const rejected = run(executeContinuation, [
            ...continuationArgs.slice(0, -1),
            badContinuationPath,
          ]);
          expect(rejected.status).toBe(1);
          expect(rejected.stdout).toBe("");
          expect(inventory()).toEqual(backupInventory);
          expect(
            readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
          ).toEqual(interruptedBackupJournal);
          const refreshedStat = lstatSync(refreshedPath);
          const retainedContinuation = join(
            thirdDirectory,
            "backup-continuation.json"
          );
          let completionCommand = executeContinuation;
          let completionArgs = continuationArgs;
          let completionFence = continuation.fence;
          let expectedCatalogFileSha256: string | undefined;
          if (scenario === "backup-continuation-acquired") {
            const continuationFraming = pathToFileURL(
              join(
                root,
                "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-backup-continuation-framing.js"
              )
            ).href;
            const acquireProbe = `try{const e=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(continuationFraming)});const chunks=[];for await(const c of process.stdin)chunks.push(c);await e.resumeRecoveredGmailThirdSelectedLoadBackupContinuationForTest(f.decodeThirdSelectedLoadBackupContinuationFrame(Buffer.concat(chunks)),"lease-acquired");}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}`;
            await stopThirdSelectedLoadTestChild(
              root,
              acquireProbe,
              "SELECTED_LOAD_TEST_LEASE_ACQUIRED",
              encodeThirdSelectedLoadBackupContinuationFrame({
                input: installInput,
                executionBaseline: freshStart,
                resumeIntent: resumeBytes,
                successor: successorBytes,
                continuation: continuationBytes,
              })
            );
            const acquiredJournal =
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
            const acquiredState =
              validateWeeklyJournalRecoverySnapshot(acquiredJournal);
            const gapState = held;
            expect({
              ...acquiredState,
              digest: gapState.digest,
              ownership: gapState.ownership,
            }).toEqual(gapState);
            expect(otherOwners(acquiredState.ownership)).toEqual(
              otherOwners(gapState.ownership)
            );
            const acquiredOwner = acquiredState.ownership.find(
              ({ scope }) => scope === continuation.evidence.previousOwner.scope
            );
            expect(acquiredOwner).toMatchObject({
              owner: continuation.owner,
              fence: continuation.fence,
            });
            expect(acquiredOwner!.expiresAtEpochMs).toBeGreaterThan(Date.now());
            expect(acquiredOwner!.expiresAtEpochMs).toBeLessThanOrEqual(
              continuation.deadlineEpochMs
            );
            const acquiredFiles = inventory();
            const acquiredCatalogHash = digest(readFileSync(catalogPath));
            const inspect =
              "inspect-third-selected-load-backup-continuation-acquired";
            const acquiredReport = success(inspect, continuationArgs);
            expect(acquiredReport).toMatchObject({
              status: "third-load-backup-continuation-acquired",
              runId: thirdInspection.runId,
              generation: 4,
              ledgerRevision: report.ledgerRevision,
              continuationSha256: digest(continuationBytes),
              priorJournalSha256: continuation.evidence.observedJournalSha256,
              observedJournalSha256: digest(acquiredJournal),
              observedInventorySha256: digest(canonicalJson(acquiredFiles)),
              snapshotSha256: digest(refreshed),
              snapshotSize: refreshed.length,
              fence: continuation.fence,
              lease: {
                status: "active",
                expiresAtEpochMs: acquiredOwner!.expiresAtEpochMs,
                loadAllowed: false,
              },
              activationAllowed: false,
              captureAllowed: false,
              loadAllowed: false,
              freezeAllowed: false,
            });
            const { lease: _lease, ...stableReport } = acquiredReport;
            expect(success(inspect, continuationArgs)).toEqual({
              ...stableReport,
              lease: {
                status: "active",
                expiresAtEpochMs: acquiredOwner!.expiresAtEpochMs,
                observedAtEpochMs: expect.any(Number),
                loadAllowed: false,
              },
            });
            const badInspection = run(inspect, [
              ...continuationArgs.slice(0, -1),
              badContinuationPath,
            ]);
            expect(badInspection.status).toBe(1);
            expect(badInspection.stdout).toBe("");
            expect(readFileSync(badContinuationPath)).toEqual(badContinuation);
            expect(readFileSync(retainedContinuation)).toEqual(
              continuationBytes
            );
            expect(readFileSync(installerBackupPath)).toEqual(refreshed);
            expect(readFileSync(importReportPath)).toEqual(importReportBytes);
            expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
              committed
            );
            expect(digest(readFileSync(catalogPath))).toBe(acquiredCatalogHash);
            expect(
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
            ).toEqual(acquiredJournal);
            expect(inventory()).toEqual(acquiredFiles);
            expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
              false
            );
            const prepareFence =
              "prepare-third-selected-load-backup-next-fence";
            const nextFencePath = join(
              fixture.base,
              "third-backup-next-fence.json"
            );
            const nextFenceArgs = [
              ...continuationArgs,
              "--third-backup-next-fence-file",
              nextFencePath,
            ];
            const earlyFence = run(prepareFence, nextFenceArgs);
            expect(earlyFence.status).toBe(1);
            expect(earlyFence.stdout).toBe("");
            expect(earlyFence.stderr).toContain(
              "THIRD_SELECTED_LOAD_BACKUP_CONTINUATION_NOT_EXPIRED"
            );
            expect(existsSync(nextFencePath)).toBe(false);
            const finishWaiting = performance.now() + 185_000;
            while (Date.now() <= continuation.deadlineEpochMs) {
              if (performance.now() > finishWaiting)
                throw Error(
                  "THIRD_BACKUP_NEXT_FENCE_EXPIRY_OBSERVATION_TIMEOUT"
                );
              await new Promise((resolveWait) =>
                setTimeout(
                  resolveWait,
                  Math.min(
                    1000,
                    Math.max(1, continuation.deadlineEpochMs - Date.now() + 1)
                  )
                )
              );
            }
            const preparedFence = success(prepareFence, nextFenceArgs);
            const nextFenceBytes = readFileSync(nextFencePath);
            const nextFence = verifyThirdSelectedLoadBackupNextFence(
              nextFenceBytes,
              continuationBytes,
              family.prior.recoveryKey
            );
            expect(nextFence).toMatchObject({
              runId: thirdInspection.runId,
              continuationSha256: digest(continuationBytes),
              evidence: {
                observedJournalSha256: digest(acquiredJournal),
                observedInventorySha256: digest(canonicalJson(acquiredFiles)),
                previousOwner: acquiredOwner,
              },
              owner: continuation.owner,
              fence: continuation.fence + 1,
            });
            expect(nextFence.startedAtEpochMs).toBeGreaterThanOrEqual(
              continuation.deadlineEpochMs
            );
            expect(preparedFence).toEqual({
              command: prepareFence,
              status: "third-load-backup-next-fence-prepared",
              runId: thirdInspection.runId,
              generation: 4,
              continuationSha256: digest(continuationBytes),
              nextFenceSha256: digest(nextFenceBytes),
              previousFence: continuation.fence,
              nextFence: continuation.fence + 1,
              activationAllowed: false,
              captureAllowed: false,
              loadAllowed: false,
              freezeAllowed: false,
            });
            expect(success(prepareFence, nextFenceArgs)).toEqual(preparedFence);
            expect(readFileSync(nextFencePath)).toEqual(nextFenceBytes);
            expect(readFileSync(installerBackupPath)).toEqual(refreshed);
            expect(
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
            ).toEqual(acquiredJournal);
            expect(digest(readFileSync(catalogPath))).toBe(acquiredCatalogHash);
            expect(inventory()).toEqual(acquiredFiles);

            completionCommand = "resume-third-selected-load-backup-next-fence";
            completionArgs = nextFenceArgs;
            completionFence = nextFence.fence;
            expectedCatalogFileSha256 = acquiredCatalogHash;
            const badNextFencePath = join(
              fixture.base,
              "third-backup-next-fence-tampered.json"
            );
            const badNextFence = Buffer.concat([
              nextFenceBytes,
              Buffer.from("\n"),
            ]);
            writeFileSync(badNextFencePath, badNextFence, { flag: "wx" });
            const refused = run(completionCommand, [
              ...completionArgs.slice(0, -1),
              badNextFencePath,
            ]);
            expect(refused.status).toBe(1);
            expect(refused.stdout).toBe("");
            expect(readFileSync(badNextFencePath)).toEqual(badNextFence);
            expect(inventory()).toEqual(acquiredFiles);
            expect(
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
            ).toEqual(acquiredJournal);
            expect(digest(readFileSync(catalogPath))).toBe(acquiredCatalogHash);
            expect(readFileSync(installerBackupPath)).toEqual(refreshed);
            expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
              false
            );
          }
          if (flushed) {
            const continuationFraming = pathToFileURL(
              join(
                root,
                "checkout/dist/lib/ingestion/recovery-gmail-selected-load-third-backup-continuation-framing.js"
              )
            ).href;
            const adoptionProbe =
              "try{const e=await import(" +
              JSON.stringify(module) +
              "),f=await import(" +
              JSON.stringify(continuationFraming) +
              ");const chunks=[];for await(const c of process.stdin)chunks.push(c);" +
              "await e.resumeRecoveredGmailThirdSelectedLoadBackupContinuationForTest(" +
              "f.decodeThirdSelectedLoadBackupContinuationFrame(Buffer.concat(chunks)));" +
              '}catch(error){console.error(error instanceof Error?error.message:"NATIVE_ERROR");process.exitCode=1;}';
            await stopThirdSelectedLoadTestChild(
              root,
              adoptionProbe,
              "SELECTED_LOAD_TEST_THIRD_BACKUP_ADOPTED",
              encodeThirdSelectedLoadBackupContinuationFrame({
                input: installInput,
                executionBaseline: freshStart,
                resumeIntent: resumeBytes,
                successor: successorBytes,
                continuation: continuationBytes,
              })
            );
            expect(existsSync(refreshedPath)).toBe(false);
            expect(readFileSync(installerBackupPath)).toEqual(refreshed);
            expect(readFileSync(retainedContinuation)).toEqual(
              continuationBytes
            );
            expect(readdirSync(retainedContinuation + "-stage")).toEqual([]);
            expect(
              readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
            ).toEqual(interruptedBackupJournal);
            expect(existsSync(join(thirdDirectory, "load-result.json"))).toBe(
              false
            );
          }
          const completed = success(completionCommand, completionArgs);
          expect(completed).toMatchObject({
            status: "selected-load-complete",
            runId: thirdInspection.runId,
            generation: 4,
            admissionSha256: digest(thirdAdmission),
            activationAllowed: false,
            captureAllowed: false,
            loadAllowed: false,
          });
          const installed = lstatSync(installerBackupPath);
          expect({
            dev: installed.dev,
            ino: installed.ino,
            nlink: installed.nlink,
          }).toEqual({
            dev: refreshedStat.dev,
            ino: refreshedStat.ino,
            nlink: 1,
          });
          expect(readFileSync(installerBackupPath)).toEqual(refreshed);
          expect(readFileSync(retainedContinuation)).toEqual(continuationBytes);
          expect(readdirSync(retainedContinuation + "-stage")).toEqual([]);
          expect(readFileSync(importReportPath)).toEqual(importReportBytes);
          expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
            committed
          );
          const releasedBytes =
            readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
          const released = validateWeeklyJournalRecoverySnapshot(releasedBytes);
          expect(otherOwners(released.ownership)).toEqual(
            otherOwners(held.ownership)
          );
          expect(
            released.ownership.find(
              ({ scope }) => scope === continuation.evidence.previousOwner.scope
            )
          ).toEqual({
            scope: continuation.evidence.previousOwner.scope,
            owner: continuation.owner,
            fence: completionFence,
            expiresAtEpochMs: 0,
          });
          expect(
            released.stageArtifacts.filter(
              ({ runId, stage }) =>
                runId === thirdInspection.runId && stage === "load"
            )
          ).toHaveLength(1);
          const finalInventory = inventory();
          const finalCatalogSha256 = digest(readFileSync(catalogPath));
          if (expectedCatalogFileSha256) {
            expect(finalCatalogSha256).toBe(expectedCatalogFileSha256);
            const installedFence = join(
              thirdDirectory,
              "backup-next-fence.json"
            );
            expect(readFileSync(installedFence)).toEqual(
              readFileSync(completionArgs.at(-1)!)
            );
            expect(readdirSync(installedFence + "-stage")).toEqual([]);
          }
          expect(
            finalInventory.filter(({ path }) =>
              [String(firstResult.runId), String(loaded.runId)].some((runId) =>
                path.startsWith("recovery-gmail-load/" + runId + "/")
              )
            )
          ).toEqual(predecessorEntries);
          expect(success(completionCommand, completionArgs)).toEqual(completed);
          expect(success("execute-third-selected-load", startArgs)).toEqual({
            ...completed,
            command: "execute-third-selected-load",
          });
          expect(inventory()).toEqual(finalInventory);
          expect(
            readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
          ).toEqual(releasedBytes);
          expect(digest(readFileSync(catalogPath))).toBe(finalCatalogSha256);
          preserve = false;
          return;
        }

        const executeSuccessor = "resume-third-selected-load-retry-successor";
        const badExecution = run(executeSuccessor, [
          ...successorArgs.slice(0, -1),
          badSuccessorPath,
        ]);
        expect(badExecution.status).toBe(1);
        expect(badExecution.stdout).toBe("");
        expect(inventory()).toEqual(acquiredInventory);
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          observedJournal
        );
        const completed = success(executeSuccessor, successorArgs);
        expect(completed).toMatchObject({
          status: "selected-load-complete",
          runId: thirdInspection.runId,
          generation: 4,
          admissionSha256: digest(thirdAdmission),
          activationAllowed: false,
          captureAllowed: false,
          loadAllowed: false,
        });
        const installedSuccessor = join(
          thirdDirectory,
          "resume-successor-00001.json"
        );
        expect(readFileSync(installedSuccessor)).toEqual(successorBytes);
        expect(lstatSync(installedSuccessor).nlink).toBe(1);
        expect(readdirSync(installedSuccessor + "-stage")).toEqual([]);
        expect(readFileSync(retryTarget)).toEqual(resumeBytes);
        expect(readdirSync(retryStage)).toEqual([]);
        const finalJournal =
          readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
        const released = validateWeeklyJournalRecoverySnapshot(finalJournal);
        expect(otherOwners(released.ownership)).toEqual(
          otherOwners(observed.ownership)
        );
        expect(
          released.ownership.find(
            ({ scope }) => scope === intent.previousOwner.scope
          )
        ).toEqual({
          scope: intent.previousOwner.scope,
          owner: successor.owner,
          fence: successor.fence,
          expiresAtEpochMs: 0,
        });
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(
          committed
        );
        expect(readFileSync(importReportPath)).toEqual(importReportBytes);
        const restoredBackup = readFileSync(installerBackupPath);
        expect(
          decryptLedgerSnapshot(restoredBackup, family.prior.recoveryKey)
        ).toEqual(committed.ledger);
        const finalInventory = inventory();
        expect(
          finalInventory.filter(({ path }) =>
            [String(firstResult.runId), String(loaded.runId)].some((runId) =>
              path.startsWith(`recovery-gmail-load/${runId}/`)
            )
          )
        ).toEqual(predecessorEntries);
        const finalCatalogSha256 = digest(readFileSync(catalogPath));
        expect(success(executeSuccessor, successorArgs)).toEqual(completed);
        expect(success("resume-third-selected-load", resumeArgs)).toEqual({
          ...completed,
          command: "resume-third-selected-load",
        });
        expect(success("execute-third-selected-load", startArgs)).toEqual({
          ...completed,
          command: "execute-third-selected-load",
        });
        const badReplay = run(executeSuccessor, [
          ...successorArgs.slice(0, -1),
          badSuccessorPath,
        ]);
        expect(badReplay.status).toBe(1);
        expect(badReplay.stdout).toBe("");
        expect(inventory()).toEqual(finalInventory);
        expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
          finalJournal
        );
        expect(digest(readFileSync(catalogPath))).toBe(finalCatalogSha256);
        expect(readFileSync(installerBackupPath)).toEqual(restoredBackup);
        expect(readFileSync(importReportPath)).toEqual(importReportBytes);
        preserve = false;
        return;
      }

      let candidate: string | undefined;
      for (const [pause, marker] of [
        ["intent-flushed", "SELECTED_LOAD_TEST_INTENT_FLUSHED"],
        ["intent-linked", "SELECTED_LOAD_TEST_INTENT_LINKED"],
      ] as const) {
        await pauseRetry(pause, marker);
        const names = readdirSync(retryStage);
        expect(names).toHaveLength(1);
        expect(names[0]).toMatch(
          /^resume-intent\.json(?:\.\d+\.[a-f0-9]{16}\.tmp){1,2}$/
        );
        const staged = join(retryStage, names[0]!);
        expect(readFileSync(staged)).toEqual(resumeBytes);
        const stagedStat = lstatSync(staged);
        if (pause === "intent-flushed") {
          expect(existsSync(retryTarget)).toBe(false);
          expect(stagedStat.nlink).toBe(1);
          candidate = staged;
        } else {
          expect(staged).toBe(candidate);
          expect(readFileSync(retryTarget)).toEqual(resumeBytes);
          const targetStat = lstatSync(retryTarget);
          expect(stagedStat.nlink).toBe(2);
          expect(targetStat.nlink).toBe(2);
          expect(stagedStat.dev).toBe(targetStat.dev);
          expect(stagedStat.ino).toBe(targetStat.ino);
        }
        const stagedInventory = inventory();
        const retryRelative =
          "recovery-gmail-load/" +
          thirdInspection.runId +
          "/resume-intent.json";
        const stagedRelative = retryRelative + "-stage";
        const stageEntries = stagedInventory.filter(
          ({ path }) =>
            path === retryRelative ||
            path === stagedRelative ||
            path.startsWith(stagedRelative + "/")
        );
        expect(stageEntries).toHaveLength(pause === "intent-flushed" ? 2 : 3);
        expect(
          stagedInventory.filter((entry) => !stageEntries.includes(entry))
        ).toEqual(entries);
        assertPreserved(stagedInventory);
        expect(readFileSync(resumeIntentFile)).toEqual(resumeBytes);
      }

      const resumed = success("resume-third-selected-load", resumeArgs);
      expect(readFileSync(retryTarget)).toEqual(resumeBytes);
      expect(lstatSync(retryTarget).nlink).toBe(1);
      expect(readdirSync(retryStage)).toEqual([]);
      expect(resumed).toMatchObject({
        status: "selected-load-complete",
        runId: thirdInspection.runId,
        generation: 4,
        admissionSha256: digest(thirdAdmission),
        activationAllowed: false,
        captureAllowed: false,
        loadAllowed: false,
      });
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(committed);
      expect(readFileSync(importReportPath)).toEqual(importReportBytes);
      const refreshedBackup = readFileSync(installerBackupPath);
      expect(refreshedBackup).not.toEqual(backupBeforeThirdInstall);
      expect(
        decryptLedgerSnapshot(refreshedBackup, family.prior.recoveryKey)
      ).toEqual(committed.ledger);
      const released = readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
      const releasedState = validateWeeklyJournalRecoverySnapshot(released);
      const interruptedState =
        validateWeeklyJournalRecoverySnapshot(interruptedJournal);
      expect(releasedState.ownership).toHaveLength(
        interruptedState.ownership.length
      );
      expect(
        interruptedState.ownership.some(
          ({ scope }) => scope === intent.previousOwner.scope
        )
      ).toBe(true);
      for (const previous of interruptedState.ownership) {
        const current = releasedState.ownership.find(
          ({ scope }) => scope === previous.scope
        );
        expect(current).toBeDefined();
        if (previous.scope === intent.previousOwner.scope) {
          expect(current!.fence).toBe(previous.fence + 1);
          expect(current!.expiresAtEpochMs).toBe(0);
        } else {
          expect(current).toEqual(previous);
        }
      }
      const retained = inventory();
      expect(
        retained.filter(({ path }) =>
          [String(firstResult.runId), String(loaded.runId)].some((runId) =>
            path.startsWith(`recovery-gmail-load/${runId}/`)
          )
        )
      ).toEqual(predecessorEntries);
      expect(success("resume-third-selected-load", resumeArgs)).toEqual(
        resumed
      );
      const freshReplay = success("execute-third-selected-load", startArgs);
      expect(freshReplay).toEqual({
        ...resumed,
        command: "execute-third-selected-load",
      });
      const badReplay = run("resume-third-selected-load", [
        ...resumeArgs.slice(0, -1),
        badIntentFile,
      ]);
      expect(badReplay.status).toBe(1);
      expect(badReplay.stdout).toBe("");
      expect(inventory()).toEqual(retained);
      expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
        released
      );
      expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(committed);
      expect(readFileSync(importReportPath)).toEqual(importReportBytes);
      expect(readFileSync(installerBackupPath)).toEqual(refreshedBackup);
      expect(readFileSync(resumeIntentFile)).toEqual(resumeBytes);
      preserve = false;
      return;
    }
    const { command: thirdCommand, ...thirdResult } = success(
      "execute-third-selected-load",
      startArgs
    );
    expect(thirdCommand).toBe("execute-third-selected-load");
    expect(thirdResult).toMatchObject({
      status: "selected-load-complete",
      runId: thirdInspection.runId,
      generation: 4,
      admissionSha256: digest(thirdAdmission),
      activationAllowed: false,
      captureAllowed: false,
      loadAllowed: false,
    });
    const after = readCanonicalSqliteLedgerReadOnly(catalogPath);
    expect(after.generation).toBe(4);
    expect(after.ledger.runs).toHaveLength(catalog.ledger.runs.length + 1);
    for (const oldRun of catalog.ledger.runs)
      expect(
        after.ledger.runs.find(({ runId }) => runId === oldRun.runId)
      ).toEqual(oldRun);
    expect(
      after.ledger.runs.some(
        ({ runId }) => runId === thirdInspection.importRunId
      )
    ).toBe(true);
    const released = readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
    expect(
      inspectThirdSelectedLoadCompletion(installInput, freshStart)
    ).toEqual(thirdResult);
    expect(
      await runOperatorRecoveryGmailThirdSelectedLoadExecution(execution)
    ).toEqual(thirdResult);
    expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(after);
    expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
      released
    );
    expect(readFileSync(baselinePath)).toEqual(freshStart);
    expect(readFileSync(resultFile)).toEqual(resultBytes);
    expect(readFileSync(admissionFile)).toEqual(bytes);
    preserve = false;
  } finally {
    if (preserve)
      console.error("NEXT_SELECTED_OPERATOR_FIXTURE_PRESERVED", fixture.base);
    fixture.cleanup(preserve);
    if (timingEnabled)
      console.error(
        "ZIVV_TEST_TIMING",
        JSON.stringify({
          schemaVersion: 1,
          area: "third-selected-load",
          scenario,
          phase: "total",
          elapsedMs: Math.round(performance.now() - fixtureStarted),
        })
      );
  }
}
