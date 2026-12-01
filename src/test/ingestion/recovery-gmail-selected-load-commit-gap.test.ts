import { readSelectedLoadHistoryFiles } from "../../lib/ingestion/recovery-gmail-selected-load-history.js";
import { observeSelectedLoadCompletedJournal } from "../../lib/ingestion/recovery-gmail-selected-completed-journal.js";
import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { prepareSelectedLoadIntentSuccessor } from "../../lib/ingestion/recovery-gmail-selected-successor-preparation.js";
import {
  canonicalJson,
  ledgerDigest,
} from "../../lib/ingestion/sqlite-store.js";
import { reconstructSelectedLoadResumeInventory } from "../../lib/ingestion/recovery-gmail-selected-resume-inventory.js";
import { verifySelectedLoadExecutionBaseline } from "../../lib/ingestion/recovery-gmail-execution-baseline.js";
import { reconstructSelectedLoadResumeJournal } from "../../lib/ingestion/recovery-gmail-selected-resume-journal.js";
import { verifySelectedLoadResumeIntent } from "../../lib/ingestion/recovery-gmail-selected-resume-intent.js";
import { verifySelectedLoadResult } from "../../lib/ingestion/recovery-gmail-selected-result-proof.js";
import { inspectSelectedLoadInterruption } from "../../lib/ingestion/recovery-gmail-selected-load-interruption-inspection.js";
import { openPreparedRuntimeForAdmission } from "../../lib/ingestion/recovery-runtime.js";
import { proveSelectedLoadPhysicalDelta } from "../../lib/ingestion/recovery-gmail-selected-physical-delta.js";
import { selectedLoadCompletionIntentFilename } from "../../lib/ingestion/recovery-gmail-selected-load-paths.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";
import { spawn, spawnSync } from "node:child_process";
import {
  readFileSync,
  existsSync,
  writeFileSync,
  unlinkSync,
  readdirSync,
  lstatSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import { createRecoveryGmailCaptureRuntimeFixture } from "./fixtures/recovery-gmail-capture-runtime-fixture.js";
import { readRecoveryGmailHostForLoadInstallation } from "../../lib/ingestion/recovery-gmail-capture-admission.js";
import { resumeOperatorRecoveryGmailSelectedLoadEvidence } from "../../lib/ingestion/recovery-gmail-selected-load-launcher.js";
import { encodeRecoveryGmailSelectedLoadFrame } from "../../lib/ingestion/recovery-gmail-selected-load-framing.js";
import {
  readSqliteLedgerReadOnly,
  readCanonicalSqliteLedgerReadOnly,
} from "../../lib/ingestion/sqlite-store.js";
import {
  readWeeklyJournalRecoverySnapshotReadOnly,
  validateWeeklyJournalRecoverySnapshot,
} from "../../lib/ingestion/weekly-run-journal.js";
import { proveSelectedLoadJournalDelta } from "../../lib/ingestion/recovery-gmail-selected-journal-delta.js";
vi.setConfig({ testTimeout: 900000 });
it("replays a durable result after a retry worker dies before lease release", async () => {
  const fixture = await createRecoveryGmailCaptureRuntimeFixture({
    loadableSource: true,
    seedAuthorityControls: true,
  });
  let preserve = true;
  try {
    const receipt = fixture.sourceReceipts[0]!.receipt,
      root = fixture.input.destination;
    const input = {
      ...fixture.input,
      selector: {
        batchId: fixture.batchIds[0]!,
        messageId: receipt.messageId,
        rawSha256: receipt.rawSha256,
        receiptId: receipt.receiptId,
      },
    };
    const installed =
        await resumeOperatorRecoveryGmailSelectedLoadEvidence(input),
      host = readRecoveryGmailHostForLoadInstallation(fixture.input);
    const baseline = {
      checkpoint: host.checkpoint,
      recoveryKey: fixture.input.recoveryKey,
      completed: host.completed,
      unfinishedAdmissions: host.unfinishedAdmissions,
      current: host.current,
      currentLedger: host.checkpoint.ledger,
      currentRuntime: host.currentRuntime,
      priorLoads: [],
      selector: input.selector,
      ...(host.ownProductionOwnership
        ? { ownProductionOwnership: host.ownProductionOwnership }
        : {}),
    };
    const module = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-executor.js"
        )
      ).href,
      framing = pathToFileURL(
        join(
          root,
          "checkout/dist/lib/ingestion/recovery-gmail-selected-load-framing.js"
        )
      ).href;
    const script = `try{const m=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(framing)});const chunks=[];for await(const c of process.stdin)chunks.push(c);await m.executeRecoveredGmailSelectedLoad(f.decodeRecoveryGmailSelectedLoadFrame(Buffer.concat(chunks)));}catch(e){const code=e instanceof Error&&/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:"NATIVE_CHILD_ERROR";console.error(code);process.exitCode=1;}`;
    const child = spawn(
      process.execPath,
      [
        "--import",
        pathToFileURL(join(root, "bootstrap/module-boundary.mjs")).href,
        "--input-type=module",
        "--eval",
        script,
      ],
      {
        cwd: join(root, "checkout"),
        env: { ...process.env, ZIVV_LEDGER_HOME: join(root, "operator") },
        stdio: ["pipe", "ignore", "pipe"],
        windowsHide: true,
      }
    );
    let exited = false,
      killedAfterCommit = false;
    const ended = new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", () => {
        exited = true;
        resolve();
      });
    });
    let diagnostic = "";
    child.stderr.on("data", (data: Buffer) => {
      diagnostic += data.toString("utf8").slice(0, 1024);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(encodeRecoveryGmailSelectedLoadFrame(input));
    while (!exited) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (
        !existsSync(
          join(
            root,
            "recovery-gmail-load",
            installed.runId,
            "execution-baseline.json"
          )
        )
      )
        continue;
      try {
        const ledger = readSqliteLedgerReadOnly(
          join(root, "operator/ledger.sqlite")
        );
        if (ledger.runs.some((run) => run.status === "committed") && !exited) {
          killedAfterCommit = child.kill("SIGKILL");
          break;
        }
      } catch {
        /* The catalog may be locked while the worker commits. */
      }
    }
    await ended;
    if (!killedAfterCommit)
      console.error(
        "SELECTED_LOAD_CHILD_DIAGNOSTIC",
        diagnostic.slice(0, 1500)
      );
    expect(killedAfterCommit).toBe(true);
    const { ledger, generation } = readCanonicalSqliteLedgerReadOnly(
        join(root, "operator/ledger.sqlite")
      ),
      journal = readWeeklyJournalRecoverySnapshotReadOnly(
        join(root, "operator/weekly-runs.sqlite")
      ),
      state = validateWeeklyJournalRecoverySnapshot(journal),
      entry = state.runState.find((row) => row.id === installed.runId)!;
    expect(generation).toBe(2);
    const parsed = JSON.parse(entry.payload) as {
      stages: { stage: string; status: string }[];
    };
    expect(parsed.stages.find((stage) => stage.stage === "load")?.status).toBe(
      "running"
    );
    const raw = state.stageArtifacts.find(
      (row) =>
        row.runId === installed.runId &&
        row.stage === "acquire" &&
        row.attempt === 0
    )!;
    const directory = join(root, "recovery-gmail-load", installed.runId);
    expect(existsSync(join(directory, "load-result.json"))).toBe(false);
    const keyPath = join(
      root,
      "operator",
      process.platform === "win32" ? "backup-key.dpapi" : "backup-key.bin"
    );
    const snapshotPath = join(
      root,
      "checkout/data/ingestion/backups/ledger.snapshot.enc"
    );
    const reportPath = join(
      root,
      "checkout/data/ingestion/reports",
      sha256(ledger.runs[0]!.runId) + ".json"
    );
    const changedFiles = {
      ...(existsSync(keyPath) ? { key: readFileSync(keyPath) } : {}),
      ...(existsSync(snapshotPath)
        ? { snapshot: readFileSync(snapshotPath) }
        : {}),
      ...(existsSync(reportPath) ? { report: readFileSync(reportPath) } : {}),
    };
    const observedEntries = openPreparedRuntimeForAdmission(
      fixture.input
    ).inventoryGmailSelectedLoadExecution();
    expect(
      proveSelectedLoadPhysicalDelta({
        baseline,
        executionBaseline: readFileSync(
          join(directory, "execution-baseline.json")
        ),
        admissionSha256: installed.admissionSha256,
        evidenceSha256: installed.evidenceSha256,
        physicalSnapshotSha256: installed.physicalSnapshotSha256,
        raw: Buffer.from(raw.bytes, "base64"),
        observedGeneration: generation,
        observedLedger: ledger,
        observedEntries,
        changedFiles,
      })
    ).toMatchObject({ status: "committed", loadAllowed: false });

    expect(
      proveSelectedLoadJournalDelta({
        baseline,
        executionBaseline: readFileSync(
          join(directory, "execution-baseline.json")
        ),
        admissionSha256: installed.admissionSha256,
        evidenceSha256: installed.evidenceSha256,
        physicalSnapshotSha256: installed.physicalSnapshotSha256,
        raw: Buffer.from(raw.bytes, "base64"),
        observedGeneration: generation,
        observedLedger: ledger,
        observedJournal: journal,
      })
    ).toMatchObject({
      status: "committed",
      runId: installed.runId,
      loadAllowed: false,
    });
    writeFileSync(
      join(fixture.base, "pre-resume-inventory.json"),
      JSON.stringify(observedEntries)
    );
    const inspected = inspectSelectedLoadInterruption(input);
    expect(inspected).toMatchObject({
      status: "committed",
      runId: installed.runId,
      loadAllowed: false,
      activationAllowed: false,
    });
    expect(inspected.journalSha256).toBe(sha256(journal));
    expect(inspected.lease).toMatchObject({
      status: "active",
      loadAllowed: false,
    });
    const unexpected = join(root, "unexpected-recovery-fixture-file");
    writeFileSync(unexpected, "unexpected", { flag: "wx" });
    try {
      expect(() => inspectSelectedLoadInterruption(input)).toThrow();
    } finally {
      unlinkSync(unexpected);
    }

    const resumedScript = `try{const m=await import(${JSON.stringify(module)}),f=await import(${JSON.stringify(framing)});const chunks=[];for await(const c of process.stdin)chunks.push(c);const result=await m.resumeRecoveredGmailSelectedLoad(f.decodeRecoveryGmailSelectedLoadFrame(Buffer.concat(chunks)));console.log(JSON.stringify(result));}catch(e){const code=e instanceof Error&&/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:"NATIVE_RESUME_ERROR";console.error(code);process.exitCode=1;}`;
    const resume = async (killAtResult = false, killAtChunk = false) => {
      const child = spawn(
        process.execPath,
        [
          "--import",
          pathToFileURL(join(root, "bootstrap/module-boundary.mjs")).href,
          "--input-type=module",
          "--eval",
          killAtChunk
            ? resumedScript
                .replace(
                  "m.resumeRecoveredGmailSelectedLoad(",
                  "m.resumeRecoveredGmailSelectedLoadForTest("
                )
                .replace(
                  "f.decodeRecoveryGmailSelectedLoadFrame(Buffer.concat(chunks)))",
                  "f.decodeRecoveryGmailSelectedLoadFrame(Buffer.concat(chunks)), 'partial')"
                )
            : resumedScript,
        ],
        {
          cwd: join(root, "checkout"),
          env: { ...process.env, ZIVV_LEDGER_HOME: join(root, "operator") },
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        }
      );
      let stdout = "",
        stderr = "",
        killed = false;
      const contention: (number | null)[] = [];
      child.stdout.on("data", (bytes: Buffer) => {
        stdout += bytes.toString("utf8").slice(0, 65536);
        if (
          killAtChunk &&
          stdout.includes("SELECTED_LOAD_TEST_CHUNK_PARTIAL") &&
          !killed
        ) {
          const probe =
            "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{timeout:0});try{db.exec('BEGIN IMMEDIATE');db.exec('ROLLBACK');process.exitCode=0}catch(e){process.exitCode=/locked|busy/i.test(String(e.message))?17:18}finally{db.close()}";
          for (const file of ["weekly-runs.sqlite", "ledger.sqlite"]) {
            const result = spawnSync(
              process.execPath,
              ["--no-warnings", "-e", probe, join(root, "operator", file)],
              { encoding: "utf8", windowsHide: true, timeout: 10000 }
            );
            contention.push(result.status);
          }
          killed = child.kill();
        }
      });
      child.stderr.on("data", (bytes: Buffer) => {
        stderr += bytes.toString("utf8").slice(0, 4096);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(encodeRecoveryGmailSelectedLoadFrame(input));
      const watcher = killAtResult
        ? setInterval(() => {
            const target = join(directory, "load-result.json"),
              stage = join(directory, "load-result.json-stage");
            if (
              !killed &&
              existsSync(target) &&
              existsSync(stage) &&
              readdirSync(stage).length === 0
            )
              killed = child.kill();
          }, 1)
        : undefined;
      const code = await new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      if (watcher) clearInterval(watcher);
      return { code, stdout, stderr, killed, contention };
    };
    const activeAttempt = await resume();
    expect(activeAttempt.code).toBe(1);
    expect(activeAttempt.stderr).toContain(
      "RECOVERY_GMAIL_SELECTED_LOAD_LEASE_ACTIVE"
    );
    expect(existsSync(join(directory, "resume-intent.json"))).toBe(false);
    while (Date.now() <= inspected.lease.expiresAtEpochMs)
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.min(
            1000,
            Math.max(1, inspected.lease.expiresAtEpochMs - Date.now() + 1)
          )
        )
      );
    if (!changedFiles.snapshot)
      throw Error("Expected prior encrypted snapshot");
    const chunkDeath = await resume(false, true);
    expect(chunkDeath.killed).toBe(true);
    expect(chunkDeath.contention).toEqual([17, 17]);
    expect(chunkDeath.stdout).toContain("SELECTED_LOAD_TEST_CHUNK_PARTIAL");
    const stagedName = "resume-snapshot-000.bin";
    const stagedDirectory = join(directory, stagedName + "-stage");
    expect(existsSync(join(directory, stagedName))).toBe(false);
    const stagedNames = readdirSync(stagedDirectory);
    expect(stagedNames).toHaveLength(1);
    const partialPath = join(stagedDirectory, stagedNames[0]!);
    const partialBytes = readFileSync(partialPath);
    expect(lstatSync(partialPath).nlink).toBe(1);
    expect(partialBytes.length).toBe(32);
    expect(
      changedFiles.snapshot
        .subarray(0, partialBytes.length)
        .equals(partialBytes)
    ).toBe(true);
    expect(existsSync(join(directory, "resume-intent.json"))).toBe(false);
    const stagedInspection = inspectSelectedLoadInterruption(input);
    expect(stagedInspection).toMatchObject({
      status: "committed",
      loadAllowed: false,
    });
    const killedResume = await resume(true);
    if (!killedResume.killed)
      console.error(
        "SELECTED_LOAD_RESULT_BOUNDARY_DIAGNOSTIC",
        killedResume.stderr.slice(0, 1500)
      );
    expect(killedResume.killed).toBe(true);
    const deadJournalBytes = readWeeklyJournalRecoverySnapshotReadOnly(
      join(root, "operator/weekly-runs.sqlite")
    );
    const deadJournal = validateWeeklyJournalRecoverySnapshot(deadJournalBytes);
    const deadOwner = deadJournal.ownership.find(
      (item) => item.scope === "prodigic/zivv/production"
    )!;
    expect(deadOwner.expiresAtEpochMs).toBeGreaterThan(Date.now());
    expect((await resume()).code).toBe(1);
    while (Date.now() <= deadOwner.expiresAtEpochMs)
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.min(
            1000,
            Math.max(1, deadOwner.expiresAtEpochMs - Date.now() + 1)
          )
        )
      );
    const resumed = await resume();
    if (resumed.code !== 0)
      console.error(
        "SELECTED_LOAD_RESUME_DIAGNOSTIC",
        resumed.stderr.slice(0, 1500)
      );
    expect(resumed.code).toBe(0);
    const resumedReport = JSON.parse(resumed.stdout) as {
      status: string;
      generation: number;
      runId: string;
    };
    expect(resumedReport).toMatchObject({
      status: "selected-load-resumed",
      generation: 2,
      runId: installed.runId,
    });
    const finalCatalog = readCanonicalSqliteLedgerReadOnly(
      join(root, "operator/ledger.sqlite")
    );
    expect(finalCatalog.generation).toBe(2);
    expect(finalCatalog.ledger).toEqual(ledger);
    const finalJournal = validateWeeklyJournalRecoverySnapshot(
      readWeeklyJournalRecoverySnapshotReadOnly(
        join(root, "operator/weekly-runs.sqlite")
      )
    );
    const finalState = JSON.parse(
      finalJournal.runState.find((item) => item.id === installed.runId)!.payload
    ) as { stages: { stage: string; status: string }[] };
    expect(
      finalState.stages.find((stage) => stage.stage === "load")?.status
    ).toBe("succeeded");
    expect(existsSync(join(directory, "resume-intent.json"))).toBe(true);
    expect(existsSync(join(directory, "load-result.json"))).toBe(true);
    const intentBytes = readFileSync(join(directory, "resume-intent.json"));
    const verifiedIntent = verifySelectedLoadResumeIntent(
      intentBytes,
      fixture.input.recoveryKey
    );
    const { signature, ...intent } = JSON.parse(
      intentBytes.toString("utf8")
    ) as Record<string, unknown>;
    expect(verifiedIntent).toEqual(intent);
    expect(signature).toBe(
      createHmac("sha256", fixture.input.recoveryKey)
        .update("zivv-selected-load-resume-intent/v1\0")
        .update(canonicalJson(intent))
        .digest("hex")
    );
    const oldOwner = state.ownership.find(
      (item) => item.scope === "prodigic/zivv/production"
    )!;
    const newOwner = finalJournal.ownership.find(
      (item) => item.scope === "prodigic/zivv/production"
    )!;
    expect(intent.previousOwner).toEqual(oldOwner);
    expect(intent.fence).toBe(oldOwner.fence + 1);
    expect(newOwner.fence).toBe(oldOwner.fence + 1);
    expect(newOwner.expiresAtEpochMs).toBe(deadOwner.expiresAtEpochMs);
    expect(Number(intent.startedAtEpochMs)).toBeGreaterThanOrEqual(
      oldOwner.expiresAtEpochMs
    );
    const completedEntries = openPreparedRuntimeForAdmission(
      fixture.input
    ).inventoryGmailSelectedLoadExecution();
    const executionEvidence = verifySelectedLoadExecutionBaseline(
      readFileSync(join(directory, "execution-baseline.json")),
      fixture.input.recoveryKey
    );
    const history = readSelectedLoadHistoryFiles({
      loadPath: "recovery-gmail-load/" + installed.runId,
      entries: completedEntries,
      read: (path) => readFileSync(join(root, path)),
      identity: {
        runId: installed.runId,
        admissionSha256: installed.admissionSha256,
        executionBaselineSha256: sha256(
          readFileSync(join(directory, "execution-baseline.json"))
        ),
        priorFamilySha256: sha256(canonicalJson([])),
        ledgerRevision: ledgerDigest(ledger),
        generation: 2,
      },
      key: fixture.input.recoveryKey,
    });
    const loadPath = "recovery-gmail-load/" + installed.runId;
    const completionPath =
      loadPath + "/" + selectedLoadCompletionIntentFilename;
    const reconstructedEntries = reconstructSelectedLoadResumeInventory({
      observedEntries: completedEntries.filter(
        (entry) =>
          !entry.path.startsWith(loadPath + "/history-") &&
          entry.path !== completionPath &&
          entry.path !== completionPath + "-stage" &&
          !entry.path.startsWith(completionPath + "-stage/")
      ),
      originalEntries: executionEvidence.entries,
      preResumeSnapshot: changedFiles.snapshot,
      intent: verifiedIntent,
      runId: installed.runId,
      reportPath:
        "checkout/data/ingestion/reports/" +
        sha256(ledger.runs[0]!.runId) +
        ".json",
    });
    expect(reconstructedEntries).toEqual(observedEntries);
    expect(
      proveSelectedLoadPhysicalDelta({
        baseline,
        executionBaseline: readFileSync(
          join(directory, "execution-baseline.json")
        ),
        admissionSha256: installed.admissionSha256,
        evidenceSha256: installed.evidenceSha256,
        physicalSnapshotSha256: installed.physicalSnapshotSha256,
        raw: Buffer.from(raw.bytes, "base64"),
        observedGeneration: generation,
        observedLedger: ledger,
        observedEntries: reconstructedEntries,
        changedFiles,
      })
    ).toMatchObject({ status: "committed", loadAllowed: false });
    const resultBytes = readFileSync(join(directory, "load-result.json"));
    const resultValue = JSON.parse(resultBytes.toString("utf8")) as {
      reportSha256: string;
      version: number;
    };
    expect(resultValue.version).toBe(3);
    const finalJournalBytes = readWeeklyJournalRecoverySnapshotReadOnly(
      join(root, "operator/weekly-runs.sqlite")
    );
    const completedObservation = observeSelectedLoadCompletedJournal(
      finalJournalBytes,
      verifiedIntent
    );
    expect(completedObservation.lease.status).toBe("expired");
    expect(
      reconstructSelectedLoadResumeJournal({
        completedJournal: completedObservation.releasedJournal,
        intent: verifiedIntent,
        runId: installed.runId,
      }).equals(journal)
    ).toBe(true);
    expect(
      verifySelectedLoadResult(resultBytes, fixture.input.recoveryKey, {
        admissionSha256: installed.admissionSha256,
        executionBaselineSha256: sha256(
          readFileSync(join(directory, "execution-baseline.json"))
        ),
        runId: installed.runId,
        ledgerRevision: ledgerDigest(ledger),
        generation: 2,
        journalSha256: sha256(completedObservation.releasedJournal),
        runStateSha256: sha256(canonicalJson(finalState)),
        reportSha256: resultValue.reportSha256,
        historyManifestSha256: history.manifestSha256,
        guardedJournalSha256: sha256(history.parts.guardedJournal),
      })
    ).toMatchObject({
      status: "authenticated",
      loadAllowed: false,
      guardedJournalSha256: sha256(finalJournalBytes),
    });
    const retry = await resume();
    expect(retry.code).toBe(0);
    expect(JSON.parse(retry.stdout)).toEqual(resumedReport);
    expect(
      readWeeklyJournalRecoverySnapshotReadOnly(
        join(root, "operator/weekly-runs.sqlite")
      )
    ).toEqual(finalJournalBytes);
    expect(
      openPreparedRuntimeForAdmission(
        fixture.input
      ).inventoryGmailSelectedLoadExecution()
    ).toEqual(completedEntries);
    expect(
      readCanonicalSqliteLedgerReadOnly(join(root, "operator/ledger.sqlite"))
    ).toEqual(finalCatalog);
    if (!verifiedIntent.snapshotEvidence)
      throw Error("Expected retained pre-resume snapshot");
    const chunkPath = join(directory, "resume-snapshot-000.bin");
    const originalChunk = readFileSync(chunkPath);
    const alteredChunk = Buffer.from(originalChunk);
    alteredChunk[0] = alteredChunk[0]! ^ 1;
    writeFileSync(chunkPath, alteredChunk);
    try {
      expect((await resume()).code).toBe(1);
    } finally {
      writeFileSync(chunkPath, originalChunk);
    }
    expect(
      readCanonicalSqliteLedgerReadOnly(join(root, "operator/ledger.sqlite"))
    ).toEqual(finalCatalog);
    const tampered = Buffer.from(resultBytes);
    tampered[tampered.length - 2] = tampered[tampered.length - 2]! ^ 1;
    writeFileSync(join(directory, "load-result.json"), tampered);
    try {
      expect((await resume()).code).toBe(1);
    } finally {
      writeFileSync(join(directory, "load-result.json"), resultBytes);
    }
    expect(
      readCanonicalSqliteLedgerReadOnly(join(root, "operator/ledger.sqlite"))
    ).toEqual(finalCatalog);

    // Synthetic signed successor: exercise the completed inspector without
    // claiming that a successor installation or retry writer exists.
    const successor = prepareSelectedLoadIntentSuccessor({
      initial: intentBytes,
      successors: [],
      observedJournal: journal,
      key: fixture.input.recoveryKey,
      nowEpochMs: Math.max(Date.now(), verifiedIntent.deadlineEpochMs),
    });
    const successorPath = join(directory, "resume-successor-00001.json");
    mkdirSync(successorPath + "-stage");
    writeFileSync(successorPath, successor.bytes, { flag: "wx" });
    const journalDb = new DatabaseSync(
      join(root, "operator/weekly-runs.sqlite")
    );
    try {
      const updated = journalDb
        .prepare(
          "UPDATE ownership SET expires_at = 0 WHERE scope = ? AND owner = ? AND fence = ?"
        )
        .run(
          "prodigic/zivv/production",
          verifiedIntent.owner,
          verifiedIntent.fence
        );
      expect(Number(updated.changes)).toBe(1);
    } finally {
      journalDb.close();
    }
    const successorJournal = readWeeklyJournalRecoverySnapshotReadOnly(
      join(root, "operator/weekly-runs.sqlite")
    );
    const { signature: _oldSignature, ...originalResult } = JSON.parse(
      resultBytes.toString("utf8")
    ) as Record<string, unknown>;
    const { historyManifestSha256: _historyManifestSha256, ...legacyResult } =
      originalResult;
    const successorResultBody = {
      ...legacyResult,
      version: 2,
      journalSha256: sha256(successorJournal),
      guardedJournalSha256: sha256(successorJournal),
      successorSha256: successor.successorSha256,
    };
    const successorResult = Buffer.from(
      canonicalJson({
        ...successorResultBody,
        signature: createHmac("sha256", fixture.input.recoveryKey)
          .update("zivv-selected-load-result/v2\0")
          .update(canonicalJson(successorResultBody))
          .digest("hex"),
      }) + "\n"
    );
    const resultPath = join(directory, "load-result.json");
    writeFileSync(resultPath, successorResult);
    // A legacy result cannot downgrade a load with an installed v3 history family.
    expect(() => inspectSelectedLoadInterruption(input)).toThrow();
    const beforeInspection = readWeeklyJournalRecoverySnapshotReadOnly(
      join(root, "operator/weekly-runs.sqlite")
    );
    writeFileSync(resultPath, resultBytes);
    try {
      expect(() => inspectSelectedLoadInterruption(input)).toThrow();
    } finally {
      writeFileSync(resultPath, successorResult);
    }
    const alteredSuccessor = Buffer.from(successor.bytes);
    alteredSuccessor[alteredSuccessor.length - 2] =
      alteredSuccessor[alteredSuccessor.length - 2]! ^ 1;
    writeFileSync(successorPath, alteredSuccessor);
    try {
      expect(() => inspectSelectedLoadInterruption(input)).toThrow();
    } finally {
      writeFileSync(successorPath, successor.bytes);
    }
    expect(
      readWeeklyJournalRecoverySnapshotReadOnly(
        join(root, "operator/weekly-runs.sqlite")
      )
    ).toEqual(beforeInspection);
    expect(
      readCanonicalSqliteLedgerReadOnly(join(root, "operator/ledger.sqlite"))
    ).toEqual(finalCatalog);

    preserve = false;
  } finally {
    if (preserve)
      console.error("SELECTED_LOAD_COMMIT_GAP_PRESERVED", fixture.base);
    fixture.cleanup(preserve);
  }
});
