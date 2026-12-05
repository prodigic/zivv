import { DatabaseSync } from "node:sqlite";
import { initializeOperatorFridayNoticeOutbox } from "../../lib/ingestion/friday-operator-stage-notices.js";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapLedger, loadLedger } from "../../lib/ingestion/ledger.js";
import { loadBackupKey } from "../../lib/ingestion/encrypted-backup.js";
import {
  captureSteveEmail,
  listRetainedSteveEmailSources,
} from "../../lib/ingestion/steve-email-intake.js";
import {
  canonicalJson,
  writeSqliteLedger,
  readCanonicalSqliteLedgerReadOnly,
} from "../../lib/ingestion/sqlite-store.js";
import {
  loadRetainedSteveEmailSources,
  SteveEmailLoadError,
} from "../../lib/ingestion/steve-email-load.js";
import { CURRENT_STEVE_IMPORTER } from "../../lib/ingestion/steve-import-review.js";
import { runFridayMailboxWake } from "../../lib/ingestion/steve-gmail-friday-wake.js";
import {
  captureSteveGmailWindow,
  readSteveGmailHandoffStatus,
} from "../../lib/ingestion/steve-gmail-handoff.js";
import { planFridayMonitorNotice } from "../../lib/ingestion/friday-monitor-evidence.js";
import {
  readWeeklyJournalRecoverySnapshotReadOnly,
  validateWeeklyJournalRecoverySnapshot,
} from "../../lib/ingestion/weekly-run-journal.js";

const accountId = "synthetic-account@fixture.invalid";
const editionId = "2026-10-16";
const observedAt = Date.parse("2026-10-16T17:05:00Z");
const editionText =
  "THE LIST\nfunk-punk-thrash-ska Upcoming shows of Interest October 16, 2026\noct 23 fri Fixture Band at Test Room, Oakland a/a $20 8pm\n---\nPlease feel free to forward The List on to your friends.\n";
const authentication =
  "mx.google.com; dkim=pass header.i=@sp.eocampaign1.com; spf=pass smtp.mailfrom=bounce@sp.eocampaign1.com";
const directories: string[] = [];

function syntheticMessage(id: string, text = editionText) {
  const body = Buffer.from(text.replace(/\r?\n/g, "\r\n"));
  const headerLines = [
    "From: Steve Fixture <skoepke@stevelist.com>",
    "Sender: noreply@sp.eocampaign1.com",
    "Date: Fri, 16 Oct 2026 10:00:00 -0700",
    "Subject: Steve's List 10/16/2026",
    `Message-ID: <${id}@fixture.invalid>`,
    `Authentication-Results: ${authentication}`,
    "DKIM-Signature: v=1; a=rsa-sha256; d=sp.eocampaign1.com; s=fixture; h=from:sender:subject:date; bh=c3ludGhldGlj; b=c3ludGhldGlj",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 7bit",
  ];
  const headers = headerLines.map((line) => {
    const colon = line.indexOf(":");
    return { name: line.slice(0, colon), value: line.slice(colon + 1).trim() };
  });
  const raw = Buffer.concat([
    Buffer.from(`${headerLines.join("\r\n")}\r\n\r\n`),
    body,
  ]);
  return {
    rawMessage: { id, raw: raw.toString("base64url") },
    fullMessage: {
      id,
      internal_date: String(Date.parse("2026-10-16T17:00:00Z")),
      payload: {
        mime_type: "text/plain",
        filename: "",
        headers,
        body: {
          size: body.length,
          base64_url_content: body.toString("base64url"),
        },
      },
    },
  };
}

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "zivv-steve-load-"));
  directories.push(base);
  const root = join(base, "checkout");
  const operatorDirectory = join(base, "operator");
  mkdirSync(join(root, "data/ingestion"), { recursive: true });
  mkdirSync(operatorDirectory, { recursive: true });
  writeFileSync(
    join(root, "data/ingestion/store.json"),
    canonicalJson({ schemaVersion: 1, backend: "sqlite", namespace: "zivv" })
  );
  return { base, root, operatorDirectory };
}

async function initializeLedger(operatorDirectory: string) {
  loadBackupKey(operatorDirectory, true);
  await writeSqliteLedger(
    join(operatorDirectory, "ledger.sqlite"),
    bootstrapLedger({ events: [], artists: [], venues: [] }, 1000),
    true
  );
}

async function capture(
  operatorDirectory: string,
  id: string,
  text = editionText
) {
  return captureSteveEmail({
    operatorDirectory,
    accountId,
    ...syntheticMessage(id, text),
    expectedEditionId: editionId,
    observedAtEpochMs: observedAt,
  });
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(observedAt);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0)) {
    if (!resolve(directory).startsWith(resolve(tmpdir(), "zivv-steve-load-")))
      throw new Error("Unsafe Steve email load fixture cleanup");
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("local load of retained Steve email receipts", () => {
  it("loads clean ready receipts with stable source identity, run ID, and first-added provenance on replay", async () => {
    const { root, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    const captured = await capture(operatorDirectory, "a1");
    const progress: string[] = [];
    const input = {
      root,
      operatorDirectory,
      accountId,
      expectedEditionId: editionId,
      onProgress: (event: { runId: string; stage: string; phase: string }) => {
        progress.push(`${event.runId}:${event.stage}:${event.phase}`);
      },
    };

    const first = await loadRetainedSteveEmailSources(input);
    const firstLedger = await loadLedger(
      join(root, "data/ingestion/ledger.json")
    );
    const second = await loadRetainedSteveEmailSources(input);
    const secondLedger = await loadLedger(
      join(root, "data/ingestion/ledger.json")
    );
    const retained = listRetainedSteveEmailSources({
      operatorDirectory,
      accountId,
      expectedEditionId: editionId,
    });
    const event = firstLedger.events[0];

    expect(retained[0]?.source.toString("utf8")).toBe(
      captured.source.toString("utf8")
    );
    expect(first.entries[0]).toMatchObject({
      receiptId: captured.receipt.receiptId,
      disposition: "loaded",
      runId: expect.any(String),
    });
    expect(first.counts).toEqual({
      ready: 1,
      reviewRequired: 0,
      loaded: 1,
      blocked: 0,
      failed: 0,
      notProcessed: 0,
    });
    expect(first.entries[0]).toMatchObject({
      receiptId: captured.receipt.receiptId,
      disposition: "loaded",
    });
    expect(second.entries[0]).toEqual(first.entries[0]);
    expect(event).toBeDefined();
    expect(event?.firstObservedAtEpochMs).toBe(
      captured.receipt.firstObservedAtEpochMs
    );
    expect(event?.createdAtEpochMs).toBe(
      captured.receipt.firstObservedAtEpochMs
    );
    expect(event?.firstImportRunId).toMatch(
      new RegExp(`^${CURRENT_STEVE_IMPORTER}-`)
    );
    expect(event?.sources[0]?.firstSeenRunId).toMatch(
      new RegExp(`^${CURRENT_STEVE_IMPORTER}-`)
    );
    expect(canonicalJson(secondLedger)).toBe(canonicalJson(firstLedger));
    expect(progress.some((entry) => entry.endsWith(":load:completed"))).toBe(
      true
    );
    expect(JSON.stringify(first)).not.toContain(accountId);
    expect(JSON.stringify(first)).not.toContain(
      captured.source.toString("utf8")
    );
  }, 30_000);

  it("loads a retained receipt offline through the CLI and reports archive failure without repeating the import", async () => {
    const { base, root, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);

    const preload = join(base, "forbid-network.cjs");
    writeFileSync(
      preload,
      "globalThis.fetch = async () => { throw Error('UNEXPECTED_NETWORK'); };\n"
    );
    const frame = {
      operatorDirectory,
      expectedAccountId: accountId,
      expectedEditionId: editionId,
    };
    vi.stubEnv("ZIVV_STEVE_ARCHIVE_DIR", undefined);
    const run = (command = "load-retained") =>
      spawnSync(
        process.execPath,
        [
          "--require",
          preload,
          resolve("scripts/steve-gmail.js"),
          command,
          "--root",
          root,
        ],
        {
          cwd: resolve("."),
          env: { ...process.env, ZIVV_LEDGER_HOME: operatorDirectory },
          input: JSON.stringify(frame),
          encoding: "utf8",
          windowsHide: true,
          timeout: 60_000,
        }
      );
    const missing = run("inspect-loaded-friday");
    expect(missing.status).toBe(1);
    expect(JSON.parse(missing.stdout)).toEqual({
      editionId,
      status: "no-retained-source",
    });
    const retained = await capture(operatorDirectory, "a1");
    const pending = run("inspect-loaded-friday");
    expect(pending.status).toBe(1);
    expect(JSON.parse(pending.stdout)).toEqual({
      editionId,
      status: "load-incomplete",
    });

    const first = run();
    expect(first.error).toBeUndefined();
    expect(first.status).toBe(1);
    expect(JSON.parse(first.stdout)).toEqual({
      editionId,
      status: "loaded",
      archive: {
        status: "needs-attention",
        reason: "ARCHIVE_DIRECTORY_NOT_CONFIGURED",
      },
      counts: {
        ready: 1,
        reviewRequired: 0,
        loaded: 1,
        blocked: 0,
        failed: 0,
        notProcessed: 0,
      },
    });
    const ledgerPath = join(operatorDirectory, "ledger.sqlite");
    const journalPath = join(operatorDirectory, "weekly-runs.sqlite");
    const ledger = readCanonicalSqliteLedgerReadOnly(ledgerPath);
    const journal = readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
    expect(ledger.ledger.runs).toHaveLength(1);
    expect(ledger.ledger.events).toHaveLength(1);
    const journalBytes = readFileSync(journalPath);
    const ledgerBytes = readFileSync(ledgerPath);
    const [entry] = validateWeeklyJournalRecoverySnapshot(journal).runState;
    const inspected = run("inspect-loaded-friday");
    expect(inspected.status).toBe(0);
    expect(JSON.parse(inspected.stdout)).toEqual({
      editionId,
      status: "continuation-found",
      runId: entry.id,
    });
    expect(run("inspect-loaded-friday").stdout).toBe(inspected.stdout);
    expect(readFileSync(journalPath)).toEqual(journalBytes);
    expect(readFileSync(ledgerPath)).toEqual(ledgerBytes);
    const archiveDirectory = join(base, "text-archive");
    mkdirSync(archiveDirectory);
    const target = join(archiveDirectory, "2026-10-16.txt");
    writeFileSync(target, "unrelated existing file\n");
    vi.stubEnv("ZIVV_STEVE_ARCHIVE_DIR", archiveDirectory);
    const conflicted = run();
    expect(conflicted.error).toBeUndefined();
    expect(conflicted.status).toBe(1);
    expect(JSON.parse(conflicted.stdout)).toEqual({
      ...JSON.parse(first.stdout),
      archive: {
        status: "needs-attention",
        reason: "ARCHIVE_CONTENT_CONFLICT",
      },
    });
    expect(readFileSync(target, "utf8")).toBe("unrelated existing file\n");

    const recoveredArchive = join(base, "recovered-text-archive");
    mkdirSync(recoveredArchive);
    vi.stubEnv("ZIVV_STEVE_ARCHIVE_DIR", recoveredArchive);
    const second = run();
    expect(second.error).toBeUndefined();
    expect(second.status).toBe(0);
    expect(JSON.parse(second.stdout)).toEqual({
      ...JSON.parse(first.stdout),
      archive: { status: "created" },
    });
    expect(readFileSync(join(recoveredArchive, "2026-10-16.txt"), "utf8")).toBe(
      editionText.split("\n---\n")[0] + "\n"
    );
    expect(readCanonicalSqliteLedgerReadOnly(ledgerPath)).toEqual(ledger);
    expect(
      validateWeeklyJournalRecoverySnapshot(
        readWeeklyJournalRecoverySnapshotReadOnly(journalPath)
      ).runState
    ).toEqual(validateWeeklyJournalRecoverySnapshot(journal).runState);
    expect(existsSync(join(root, "data/ingestion/weekly-editions.json"))).toBe(
      false
    );
    expect(existsSync(join(operatorDirectory, "weekly-publication"))).toBe(
      false
    );
    for (const result of [
      missing,
      pending,
      first,
      inspected,
      conflicted,
      second,
    ]) {
      expect(result.stderr).toBe("");
      for (const secret of [
        accountId,
        root,
        operatorDirectory,
        retained.receipt.receiptId,
        retained.source.toString("utf8"),
      ])
        expect(result.stdout + result.stderr).not.toContain(secret);
    }

    const db = new DatabaseSync(journalPath);
    try {
      expect(
        db
          .prepare("DELETE FROM stage_artifact WHERE run_id=? AND stage='load'")
          .run(entry.id).changes
      ).toBe(1);
    } finally {
      db.close();
    }
    const incompleteEvidence = run("inspect-loaded-friday");
    expect(incompleteEvidence.status).toBe(1);
    expect(incompleteEvidence.stdout).toBe("");
    expect(JSON.parse(incompleteEvidence.stderr)).toEqual({
      error: "FRIDAY_CONTINUATION_ARTIFACT_MISSING",
    });
  }, 180_000);

  it("refuses a mismatched store and extra frame fields before ledger or journal effects", async () => {
    const { base, root, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    const other = join(base, "other-operator");
    mkdirSync(other);
    const ledgerPath = join(operatorDirectory, "ledger.sqlite");
    const before = readCanonicalSqliteLedgerReadOnly(ledgerPath);
    const frame = {
      operatorDirectory,
      expectedAccountId: accountId,
      expectedEditionId: editionId,
    };
    for (const input of [
      { ...frame, operatorDirectory: other },
      { ...frame, extra: "private-extra" },
    ]) {
      const result = spawnSync(
        process.execPath,
        [resolve("scripts/steve-gmail.js"), "load-retained", "--root", root],
        {
          cwd: resolve("."),
          env: { ...process.env, ZIVV_LEDGER_HOME: operatorDirectory },
          input: JSON.stringify(input),
          encoding: "utf8",
          windowsHide: true,
          timeout: 60_000,
        }
      );
      expect(result.error).toBeUndefined();
      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe("");
      expect(result.stderr).toMatch(/^\{"error":"[A-Z][A-Z0-9_]+"\}\s*$/);
      for (const secret of [
        root,
        operatorDirectory,
        other,
        accountId,
        "private-extra",
      ])
        expect(result.stderr).not.toContain(secret);
      expect(readCanonicalSqliteLedgerReadOnly(ledgerPath)).toEqual(before);
      expect(existsSync(join(operatorDirectory, "weekly-runs.sqlite"))).toBe(
        false
      );
      expect(existsSync(join(other, "weekly-runs.sqlite"))).toBe(false);
    }
  }, 180_000);
  it.skipIf(process.platform !== "win32")(
    "retains a Friday wake claim after the launcher is killed",
    async () => {
      const { root, base, operatorDirectory } = fixture();
      vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
      await initializeLedger(operatorDirectory);
      const catalogPath = join(operatorDirectory, "ledger.sqlite");
      const catalog = readCanonicalSqliteLedgerReadOnly(catalogPath);
      const markerPath = join(operatorDirectory, "friday-mailbox-wake-active");
      const config = Buffer.from(
        JSON.stringify({
          operatorDirectory,
          credentialDirectory: join(base, "credentials"),
          expectedAccountId: accountId,
          earlyScanDays: 0,
        })
      );
      const moduleUrl = pathToFileURL(
        resolve("dist/lib/ingestion/steve-gmail-friday-wake.js")
      ).href;

      const script = `
      const chunks = [];
      let frame;
      try {
        const { runFridayMailboxWake } = await import(${JSON.stringify(moduleUrl)});
        for await (const chunk of process.stdin) chunks.push(chunk);
        frame = Buffer.concat(chunks);
        await runFridayMailboxWake(process.argv[1], frame, 5000, {
          clock: () => ${observedAt},
          poll: async () => {
            process.stdout.write("FIXTURE_POLL_ENTERED\\n");
            await new Promise((done) => setTimeout(done, 60000));
            return { status: "closed-for-review", editionId: ${JSON.stringify(editionId)} };
          },
        });
        process.stdout.write("FIXTURE_DONE\\n");
      } catch (error) {
        console.error(error instanceof Error && /^[A-Z0-9_]+$/.test(error.message) ? error.message : "FIXTURE_ERROR");
        process.exitCode = 1;
      } finally {
        frame?.fill(0);
        for (const chunk of chunks) chunk.fill(0);
      }
    `;
      const env = { ...process.env, ZIVV_LEDGER_HOME: operatorDirectory };
      const child = spawn(
        process.execPath,
        ["--input-type=module", "--eval", script, root],
        { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
      );
      const exit = new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
      } | null>((resolveExit) => {
        child.once("error", () => resolveExit(null));
        child.once("exit", (code, signal) => resolveExit({ code, signal }));
      });
      let stdout = "",
        stderr = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8").slice(0, 4096);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8").slice(0, 4096);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(config);
      let preserve = true;
      try {
        const waitLimit = performance.now() + 30000;
        while (!stdout.split(/\r?\n/).includes("FIXTURE_POLL_ENTERED")) {
          if (child.exitCode !== null || performance.now() > waitLimit)
            throw Error("FIXTURE_POLL_START_TIMEOUT");
          await new Promise((done) => setTimeout(done, 25));
        }
        const other = () =>
          spawnSync(
            process.execPath,
            ["--input-type=module", "--eval", script, root],
            {
              env,
              input: config,
              encoding: "utf8",
              windowsHide: true,
              timeout: 30000,
            }
          );
        const competing = other();
        expect(competing.error).toBeUndefined();
        expect(competing.status).toBe(1);
        expect(competing.stderr).toContain("FRIDAY_MAILBOX_WAKE_OCCUPIED");
        expect(competing.stdout).not.toContain("FIXTURE_POLL_ENTERED");
        expect(existsSync(markerPath)).toBe(true);
        expect(child.pid).toBeDefined();
        expect(child.kill()).toBe(true);
        const ended = await exit;
        expect(ended).not.toBeNull();
        expect(ended?.code).not.toBe(0);
        const afterDeath = other();
        expect(afterDeath.error).toBeUndefined();
        expect(afterDeath.status).toBe(1);
        expect(afterDeath.stderr).toContain("FRIDAY_MAILBOX_WAKE_OCCUPIED");
        expect(afterDeath.stdout).not.toContain("FIXTURE_POLL_ENTERED");
        expect(existsSync(markerPath)).toBe(true);
        expect(readCanonicalSqliteLedgerReadOnly(catalogPath)).toEqual(catalog);
        expect(stderr).not.toContain(accountId);
        expect(stdout).not.toContain(operatorDirectory);
        preserve = false;
      } finally {
        if (preserve) directories.splice(directories.indexOf(base), 1);
        config.fill(0);
        if (child.pid && child.exitCode === null && child.signalCode === null)
          child.kill();
        await exit;
      }
    },
    120_000
  );
  it("does not poll or create private effects before the configured opening", async () => {
    const { root, base, operatorDirectory } = fixture();
    const frame = Buffer.from(
      JSON.stringify({
        operatorDirectory,
        credentialDirectory: join(base, "absent-credentials"),
        expectedAccountId: accountId,
        earlyScanDays: 0,
      })
    );
    const poll = vi.fn(async () => ({
      status: "missing",
      editionId,
      mailboxEvidence: {
        kind: "mailbox-scan" as const,
        status: "absent" as const,
        scannedThroughEpochMs: observedAt,
      },
    }));
    const result = await runFridayMailboxWake(root, frame, 5000, {
      clock: () => Date.parse("2026-10-15T19:00:00Z"),
      poll,
    });
    expect(result).toMatchObject({
      status: "not-open",
      editionId,
      scanStartsAtEpochMs: Date.parse("2026-10-16T07:00:00Z"),
    });
    expect(poll).not.toHaveBeenCalled();
    expect(
      existsSync(join(operatorDirectory, "friday-mailbox-wake-active"))
    ).toBe(false);
    expect(existsSync(join(operatorDirectory, "weekly-runs.sqlite"))).toBe(
      false
    );
    expect(existsSync(join(base, "absent-credentials"))).toBe(false);
  });

  it.each(["poll", "load"] as const)(
    "serializes Friday mailbox wakes during %s and reopens after completion",
    async (heldStage) => {
      const { root, base, operatorDirectory } = fixture();
      vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
      await initializeLedger(operatorDirectory);
      const path = join(operatorDirectory, "ledger.sqlite");
      const before = readCanonicalSqliteLedgerReadOnly(path);
      const config = Buffer.from(
        JSON.stringify({
          operatorDirectory,
          credentialDirectory: join(base, "credentials"),
          expectedAccountId: accountId,
          earlyScanDays: 0,
        })
      );
      let release!: () => void;
      let reached!: () => void;
      const barrier = new Promise<void>((resolveBarrier) => {
        release = resolveBarrier;
      });
      const entered = new Promise<void>((resolveEntered) => {
        reached = resolveEntered;
      });
      const poll = vi.fn(async () => {
        if (heldStage === "poll") {
          reached();
          await barrier;
        }
        return {
          status: "missing",
          editionId,
          mailboxEvidence: {
            kind: "mailbox-scan" as const,
            status: "absent" as const,
            scannedThroughEpochMs: observedAt,
          },
        };
      });
      const load = vi.fn(
        async (...args: Parameters<typeof loadRetainedSteveEmailSources>) => {
          if (heldStage === "load") {
            reached();
            await barrier;
          }
          return loadRetainedSteveEmailSources(...args);
        }
      );
      const deps = { clock: () => observedAt, poll, load };
      const first = runFridayMailboxWake(root, config, 5000, deps);
      try {
        await Promise.race([
          entered,
          first.then(() => {
            throw Error("Expected the wake to reach the held stage");
          }),
        ]);
        const calls = {
          poll: poll.mock.calls.length,
          load: load.mock.calls.length,
        };
        expect(
          existsSync(join(operatorDirectory, "friday-mailbox-wake-active"))
        ).toBe(true);
        await expect(
          runFridayMailboxWake(root, config, 5000, deps)
        ).rejects.toThrow("FRIDAY_MAILBOX_WAKE_OCCUPIED");
        expect(poll).toHaveBeenCalledTimes(calls.poll);
        expect(load).toHaveBeenCalledTimes(calls.load);
        expect(readCanonicalSqliteLedgerReadOnly(path)).toEqual(before);
      } finally {
        release();
        await first;
      }
      expect(
        existsSync(join(operatorDirectory, "friday-mailbox-wake-active"))
      ).toBe(false);
      await runFridayMailboxWake(root, config, 5000, deps);
      expect(poll).toHaveBeenCalledTimes(2);
      expect(load).toHaveBeenCalledTimes(2);
      expect(readCanonicalSqliteLedgerReadOnly(path)).toEqual(before);
    }
  );

  it("retains an occupied wake after unconfirmed worker termination", async () => {
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    const path = join(operatorDirectory, "ledger.sqlite");
    const before = readCanonicalSqliteLedgerReadOnly(path);
    const config = Buffer.from(
      JSON.stringify({
        operatorDirectory,
        credentialDirectory: join(base, "credentials"),
        expectedAccountId: accountId,
        earlyScanDays: 0,
      })
    );
    const poll = vi.fn(async () => {
      throw Error("FRIDAY_GMAIL_WORKER_TERMINATION_UNCONFIRMED");
    });
    const load = vi.fn(loadRetainedSteveEmailSources);
    const deps = { clock: () => observedAt, poll, load };
    await expect(
      runFridayMailboxWake(root, config, 5000, deps)
    ).rejects.toThrow("FRIDAY_GMAIL_WORKER_TERMINATION_UNCONFIRMED");
    expect(
      existsSync(join(operatorDirectory, "friday-mailbox-wake-active"))
    ).toBe(true);
    await expect(
      runFridayMailboxWake(root, config, 5000, deps)
    ).rejects.toThrow("FRIDAY_MAILBOX_WAKE_OCCUPIED");
    expect(poll).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    expect(readCanonicalSqliteLedgerReadOnly(path)).toEqual(before);
  });
  it("propagates exact missing mailbox evidence and rejects malformed reports before load", async () => {
    const valid = {
      kind: "mailbox-scan" as const,
      status: "absent" as const,
      scannedThroughEpochMs: observedAt,
    };
    for (const evidence of [
      undefined,
      { ...valid, kind: "other" },
      { ...valid, status: "present" },
      { ...valid, scannedThroughEpochMs: observedAt + 1 },
      { ...valid, extra: true },
    ]) {
      const { root, base, operatorDirectory } = fixture();
      vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
      await initializeLedger(operatorDirectory);
      const before = readCanonicalSqliteLedgerReadOnly(
        join(operatorDirectory, "ledger.sqlite")
      );
      const config = Buffer.from(
        JSON.stringify({
          operatorDirectory,
          credentialDirectory: join(base, "credentials"),
          expectedAccountId: accountId,
          earlyScanDays: 0,
        })
      );
      const poll = vi.fn(async () => ({
        status: "missing",
        editionId,
        ...(evidence === undefined ? {} : { mailboxEvidence: evidence }),
      }));
      const load = vi.fn(loadRetainedSteveEmailSources);
      await expect(
        runFridayMailboxWake(root, config, 5000, {
          clock: () => observedAt,
          poll,
          load,
        })
      ).rejects.toThrow("FRIDAY_GMAIL_WORKER_REPORT_UNVERIFIED");
      expect(load).not.toHaveBeenCalled();
      expect(
        readCanonicalSqliteLedgerReadOnly(
          join(operatorDirectory, "ledger.sqlite")
        )
      ).toEqual(before);
    }
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    const config = Buffer.from(
      JSON.stringify({
        operatorDirectory,
        credentialDirectory: join(base, "credentials"),
        expectedAccountId: accountId,
        earlyScanDays: 0,
      })
    );
    const poll = vi.fn(async () => ({
      status: "missing",
      editionId,
      mailboxEvidence: valid,
    }));
    const load = vi.fn(loadRetainedSteveEmailSources);
    const result = await runFridayMailboxWake(root, config, 5000, {
      clock: () => observedAt,
      poll,
      load,
    });
    expect(result).toMatchObject({
      mailboxStatus: "missing",
      mailboxEvidence: valid,
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(result).not.toHaveProperty("archive");
  });
  it("archives the loaded receipt independently and preserves an older date", async () => {
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    const archiveDirectory = join(base, "text-archive");
    mkdirSync(archiveDirectory);
    writeFileSync(join(archiveDirectory, "2025-01-01.txt"), "old\n");
    await initializeLedger(operatorDirectory);
    const captured = await capture(operatorDirectory, "a4");
    const result = await loadRetainedSteveEmailSources({
      root,
      operatorDirectory,
      accountId,
      expectedEditionId: editionId,
      archiveDirectory,
    });
    expect(result.counts.loaded).toBe(1);
    expect(result.archive).toMatchObject({
      status: "created",
      receiptId: captured.receipt.receiptId,
      path: join(archiveDirectory, "2026-10-16.txt"),
    });
    expect(readFileSync(join(archiveDirectory, "2026-10-16.txt"), "utf8")).toBe(
      editionText.split("\n---\n")[0] + "\n"
    );
    expect(readFileSync(join(archiveDirectory, "2025-01-01.txt"), "utf8")).toBe(
      "old\n"
    );
  }, 60_000);

  it("reports a text archive conflict independently of a successful load", async () => {
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    const archiveDirectory = join(base, "text-archive");
    mkdirSync(archiveDirectory);
    const target = join(archiveDirectory, "2026-10-16.txt");
    writeFileSync(target, "unrelated existing text\n");
    await initializeLedger(operatorDirectory);
    await capture(operatorDirectory, "a5");
    const result = await loadRetainedSteveEmailSources({
      root,
      operatorDirectory,
      accountId,
      expectedEditionId: editionId,
      archiveDirectory,
    });
    expect(result.counts.loaded).toBe(1);
    expect(result.archive).toMatchObject({
      status: "needs-attention",
      reason: "ARCHIVE_CONTENT_CONFLICT",
    });
    expect(readFileSync(target, "utf8")).toBe("unrelated existing text\n");
  }, 60_000);
  it("queues only actionable verified missing-source wake evidence", async () => {
    const due = Date.parse("2026-10-17T01:00:00Z");
    for (const mode of [
      "fresh",
      "stale",
      "before-deadline",
      "retained",
      "captured",
      "unconfigured",
      "unavailable",
    ] as const) {
      const { root, base, operatorDirectory } = fixture();
      vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
      await initializeLedger(operatorDirectory);
      if (mode === "retained" || mode === "captured")
        await capture(operatorDirectory, mode === "retained" ? "c1" : "c2");
      const outboxDirectory = join(base, "notice-outbox");
      if (mode !== "unavailable") {
        mkdirSync(outboxDirectory);
        initializeOperatorFridayNoticeOutbox(outboxDirectory);
      }
      const config = Buffer.from(
        JSON.stringify({
          operatorDirectory,
          credentialDirectory: join(base, "credentials"),
          expectedAccountId: accountId,
          earlyScanDays: 0,
          ...(mode === "unconfigured"
            ? {}
            : {
                missingSourceNotice: {
                  outboxDirectory,
                  maxEvidenceAgeMs: 1000,
                },
              }),
        })
      );
      const scan =
        mode === "before-deadline"
          ? due - 1
          : mode === "stale"
            ? due
            : due + 2000;
      const now = due + 2000;
      const poll = vi.fn(async () =>
        mode === "captured"
          ? {
              status: "captured" as const,
              editionId,
              attempts: 1,
              batchCount: 1,
              messageCount: 1,
              readyCount: 1,
              reviewRequiredCount: 0,
              replayed: false,
            }
          : {
              status: "missing" as const,
              attempts: 1,
              editionId,
              mailboxEvidence: {
                kind: "mailbox-scan" as const,
                status: "absent" as const,
                scannedThroughEpochMs: scan,
              },
            }
      );
      const deps = { clock: () => now, poll };
      const result = await runFridayMailboxWake(root, config, 5000, deps);
      if (mode === "retained" || mode === "captured")
        expect(result.status).toBe("loaded");
      if (mode === "fresh") {
        expect(result).toMatchObject({ noticeStatus: "queued" });
        expect(
          await runFridayMailboxWake(root, config, 5000, deps)
        ).toMatchObject({ noticeStatus: "queued" });
        const db = new DatabaseSync(
          join(outboxDirectory, "friday-notices.sqlite"),
          { readOnly: true }
        );
        try {
          expect(
            db.prepare("SELECT count(*) AS count FROM friday_notice").get()
              ?.count
          ).toBe(1);
        } finally {
          db.close();
        }
      } else if (mode === "unavailable") {
        expect(result).toMatchObject({
          noticeStatus: "needs-attention",
          mailboxStatus: "missing",
        });
        expect(
          existsSync(join(operatorDirectory, "friday-mailbox-wake-active"))
        ).toBe(false);
      } else if (mode === "unconfigured")
        expect(result).not.toHaveProperty("noticeStatus");
      else
        expect(result).toMatchObject({
          noticeStatus: "no-missing-source-notice",
        });
      if (
        mode !== "unavailable" &&
        mode !== "unconfigured" &&
        mode !== "fresh"
      ) {
        const db = new DatabaseSync(
          join(outboxDirectory, "friday-notices.sqlite"),
          { readOnly: true }
        );
        try {
          expect(
            db.prepare("SELECT count(*) AS count FROM friday_notice").get()
              ?.count
          ).toBe(0);
        } finally {
          db.close();
        }
      }
    }
  }, 120_000);
  it("passes one exact worker frame and loads the captured receipt without duplicate SQL effects", async () => {
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    vi.stubEnv("ZIVV_STEVE_ARCHIVE_DIR", undefined);
    await initializeLedger(operatorDirectory);
    const captured = await capture(operatorDirectory, "a1");
    const credentialDirectory = join(base, "absent-credentials");
    const config = Buffer.from(
      JSON.stringify({
        operatorDirectory,
        credentialDirectory,
        expectedAccountId: accountId,
        earlyScanDays: 0,
      })
    );
    const frames: Array<{ frame: unknown; budget: number }> = [];
    const poll = vi.fn(async (bytes: Buffer, budget: number) => {
      frames.push({ frame: JSON.parse(bytes.toString("utf8")), budget });
      return {
        status: "captured",
        editionId,
        attempts: 1,
        batchCount: 1,
        messageCount: 1,
        readyCount: 1,
        reviewRequiredCount: 0,
        replayed: false,
      };
    });
    const deps = { clock: () => observedAt, poll };
    const result = await runFridayMailboxWake(root, config, 5000, deps);
    expect(result).toEqual({
      editionId,
      status: "loaded",
      mailboxStatus: "captured",
      archive: {
        status: "needs-attention",
        reason: "ARCHIVE_DIRECTORY_NOT_CONFIGURED",
      },
      counts: {
        ready: 1,
        reviewRequired: 0,
        loaded: 1,
        blocked: 0,
        failed: 0,
        notProcessed: 0,
      },
    });
    expect(result).not.toHaveProperty("mailboxEvidence");
    expect(frames).toEqual([
      {
        budget: 5000,
        frame: {
          operatorDirectory,
          credentialDirectory,
          expectedAccountId: accountId,
          expectedEditionId: editionId,
          scanStartsAt: "2026-10-16T07:00:00.000Z",
        },
      },
    ]);
    const path = join(operatorDirectory, "ledger.sqlite");
    const ledger = readCanonicalSqliteLedgerReadOnly(path);
    expect(ledger.ledger.runs).toHaveLength(1);
    expect(ledger.ledger.events).toHaveLength(1);
    expect(await runFridayMailboxWake(root, config, 5000, deps)).toEqual(
      result
    );
    const archiveDirectory = join(base, "wake-archive");
    mkdirSync(archiveDirectory);
    vi.stubEnv("ZIVV_STEVE_ARCHIVE_DIR", archiveDirectory);
    const archived = await runFridayMailboxWake(root, config, 5000, deps);
    expect(archived).toEqual({ ...result, archive: { status: "created" } });
    expect(readFileSync(join(archiveDirectory, "2026-10-16.txt"), "utf8")).toBe(
      editionText.split("\n---\n")[0] + "\n"
    );
    expect(readCanonicalSqliteLedgerReadOnly(path)).toEqual(ledger);
    expect(existsSync(credentialDirectory)).toBe(false);
    expect(existsSync(join(root, "data/ingestion/weekly-editions.json"))).toBe(
      false
    );
    expect(existsSync(join(operatorDirectory, "weekly-publication"))).toBe(
      false
    );
    for (const value of [
      accountId,
      operatorDirectory,
      credentialDirectory,
      captured.receipt.receiptId,
      captured.source.toString("utf8"),
    ])
      expect(JSON.stringify(archived)).not.toContain(value);
  }, 60_000);

  it("refuses a wrong operator before polling and a mismatched report before loading", async () => {
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    await capture(operatorDirectory, "a1");
    const path = join(operatorDirectory, "ledger.sqlite");
    const ledger = readCanonicalSqliteLedgerReadOnly(path);
    const other = join(base, "other-operator");
    mkdirSync(other);
    const config = (operator: string) =>
      Buffer.from(
        JSON.stringify({
          operatorDirectory: operator,
          credentialDirectory: join(base, "credentials"),
          expectedAccountId: accountId,
          earlyScanDays: 0,
        })
      );
    const poll = vi.fn(async () => ({
      status: "captured",
      editionId: "2026-10-23",
    }));
    await expect(
      runFridayMailboxWake(root, config(other), 5000, {
        clock: () => observedAt,
        poll,
      })
    ).rejects.toThrow();
    expect(poll).not.toHaveBeenCalled();
    await expect(
      runFridayMailboxWake(root, config(operatorDirectory), 5000, {
        clock: () => observedAt,
        poll,
      })
    ).rejects.toThrow("FRIDAY_GMAIL_WORKER_REPORT_UNVERIFIED");
    expect(poll).toHaveBeenCalledTimes(1);
    expect(readCanonicalSqliteLedgerReadOnly(path)).toEqual(ledger);
    expect(ledger.ledger.runs).toHaveLength(0);
    expect(existsSync(join(root, "data/ingestion/weekly-editions.json"))).toBe(
      false
    );
  }, 60_000);
  it("forwards verified empty mailbox evidence at the exact missing-source deadline", async () => {
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    const config = Buffer.from(
      JSON.stringify({
        operatorDirectory,
        credentialDirectory: join(base, "credentials"),
        expectedAccountId: accountId,
        earlyScanDays: 0,
      })
    );
    const due = Date.parse("2026-10-17T01:00:00.000Z");
    const wake = async (now: number, scannedThroughEpochMs: number) =>
      runFridayMailboxWake(root, config, 5000, {
        clock: () => now,
        poll: async () => ({
          status: "missing",
          editionId,
          attempts: 1,
          mailboxEvidence: {
            kind: "mailbox-scan",
            status: "absent",
            scannedThroughEpochMs,
          },
        }),
      });
    const exact = await wake(due, due);
    expect(exact).toMatchObject({
      status: "no-retained-source",
      mailboxStatus: "missing",
      mailboxEvidence: {
        kind: "mailbox-scan",
        status: "absent",
        scannedThroughEpochMs: due,
      },
    });
    if (!("mailboxEvidence" in exact) || !exact.mailboxEvidence)
      throw Error("MISSING_FIXTURE_EVIDENCE");
    expect(
      planFridayMonitorNotice({
        editionId,
        nowEpochMs: due,
        maxEvidenceAgeMs: 0,
        evidence: exact.mailboxEvidence,
      })
    ).toEqual({
      schemaVersion: 1,
      key: `friday/${editionId}/missing-source/${due}`,
      editionId,
      kind: "missing-source",
      dueAtEpochMs: due,
    });
    const early = await wake(due - 1, due - 1);
    if (!("mailboxEvidence" in early) || !early.mailboxEvidence)
      throw Error("MISSING_FIXTURE_EVIDENCE");
    expect(
      planFridayMonitorNotice({
        editionId,
        nowEpochMs: due - 1,
        maxEvidenceAgeMs: 0,
        evidence: early.mailboxEvidence,
      })
    ).toBeNull();
    await expect(wake(due, due + 1)).rejects.toThrow(
      "FRIDAY_GMAIL_WORKER_REPORT_UNVERIFIED"
    );
  });

  it.each(["ready", "review-required"] as const)(
    "suppresses missing evidence for retained %s sources",
    async (mode) => {
      const { root, base, operatorDirectory } = fixture();
      vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
      await initializeLedger(operatorDirectory);
      await capture(operatorDirectory, "a1");
      if (mode === "review-required") {
        const review = await capture(
          operatorDirectory,
          "a2",
          editionText.replace("Fixture Band", "Other Fixture Band")
        );
        expect(review.disposition).toBe("review-required");
      }
      const due = Date.parse("2026-10-17T01:00:00.000Z");
      const result = await runFridayMailboxWake(
        root,
        Buffer.from(
          JSON.stringify({
            operatorDirectory,
            credentialDirectory: join(base, "credentials"),
            expectedAccountId: accountId,
            earlyScanDays: 0,
          })
        ),
        5000,
        {
          clock: () => due,
          poll: async () => ({
            status: "missing",
            editionId,
            attempts: 1,
            mailboxEvidence: {
              kind: "mailbox-scan",
              status: "absent",
              scannedThroughEpochMs: due,
            },
          }),
        }
      );
      expect(result).toMatchObject({
        mailboxStatus: "missing",
        status: mode === "ready" ? "loaded" : "attention-required",
      });
      expect(result).not.toHaveProperty("mailboxEvidence");
    },
    60_000
  );

  it("withholds missing evidence when a signed batch still awaits capture", async () => {
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    const { rawMessage, fullMessage } = syntheticMessage("a1");
    const wrongBody = Buffer.from(
      editionText
        .replace("Fixture Band", "Different Band")
        .replace(/\r?\n/g, "\r\n")
    );
    const fetcher: typeof fetch = async (request) => {
      const url = new URL(String(request));
      if (url.origin !== "https://gmail.googleapis.com")
        throw Error("UNEXPECTED_SYNTHETIC_ENDPOINT");
      if (url.pathname.endsWith("/profile"))
        return Response.json({ emailAddress: accountId });
      if (url.pathname.endsWith("/messages"))
        return Response.json({ messages: [{ id: "a1" }] });
      if (!url.pathname.endsWith("/messages/a1"))
        throw Error("UNEXPECTED_SYNTHETIC_ENDPOINT");
      return Response.json(
        url.searchParams.get("format") === "RAW"
          ? rawMessage
          : {
              id: "a1",
              internalDate: fullMessage.internal_date,
              payload: {
                mimeType: "text/plain",
                filename: "",
                headers: fullMessage.payload.headers,
                body: {
                  size: wrongBody.length,
                  data: wrongBody.toString("base64url"),
                },
              },
            }
      );
    };
    const receivedAt = Number(fullMessage.internal_date);
    const scope = {
      operatorDirectory,
      expectedAccountId: accountId,
      expectedEditionId: editionId,
    };
    await expect(
      captureSteveGmailWindow({
        ...scope,
        startEpochMs: receivedAt - 1000,
        endEpochMs: observedAt + 1,
        getAccessToken: async () => "synthetic-token",
        fetcher,
      })
    ).rejects.toThrow("GMAIL_MIME_TEXT_MISMATCH");
    expect(readSteveGmailHandoffStatus(scope).batches).toMatchObject([
      { status: "capture-pending" },
    ]);
    const due = Date.parse("2026-10-17T01:00:00.000Z");
    const outcome = await runFridayMailboxWake(
      root,
      Buffer.from(
        JSON.stringify({
          operatorDirectory,
          credentialDirectory: join(base, "credentials"),
          expectedAccountId: accountId,
          earlyScanDays: 0,
        })
      ),
      5000,
      {
        clock: () => due,
        poll: async () => ({
          status: "missing",
          editionId,
          attempts: 1,
          mailboxEvidence: {
            kind: "mailbox-scan",
            status: "absent",
            scannedThroughEpochMs: due,
          },
        }),
      }
    );
    expect(outcome).toMatchObject({
      status: "no-retained-source",
      mailboxStatus: "missing",
    });
    expect(outcome).not.toHaveProperty("mailboxEvidence");
    expect(readSteveGmailHandoffStatus(scope).batches).toMatchObject([
      { status: "capture-pending" },
    ]);
  }, 60_000);

  it("withholds review-required receipts and never creates a load run for them", async () => {
    const { root, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    const ready = await capture(operatorDirectory, "a2");
    const reviewRequired = await capture(
      operatorDirectory,
      "a3",
      editionText.replace("Fixture Band", "Other Fixture Band")
    );

    expect(ready.disposition).toBe("ready");
    expect(reviewRequired.disposition).toBe("review-required");
    const result = await loadRetainedSteveEmailSources({
      root,
      operatorDirectory,
      accountId,
      expectedEditionId: editionId,
    });
    const ledger = await loadLedger(join(root, "data/ingestion/ledger.json"));
    const withheld = result.entries.find(
      (entry) => entry.receiptId === reviewRequired.receipt.receiptId
    );
    const loaded = result.entries.find(
      (entry) => entry.receiptId === ready.receipt.receiptId
    );

    expect(result.counts).toMatchObject({
      ready: 1,
      reviewRequired: 1,
      loaded: 1,
    });
    expect(withheld).toEqual({
      receiptId: reviewRequired.receipt.receiptId,
      disposition: "review-required",
    });
    expect(loaded?.disposition).toBe("loaded");
    expect(ledger.runs).toHaveLength(1);
    expect(ledger.runs[0]?.runId).toMatch(
      new RegExp(`^${CURRENT_STEVE_IMPORTER}-`)
    );
    expect(loaded?.runId).toEqual(expect.any(String));
  }, 30_000);

  it("refuses a physically different operator store before creating intake or ledger effects", async () => {
    const { root, base, operatorDirectory } = fixture();
    vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
    await initializeLedger(operatorDirectory);
    const otherOperator = join(base, "other-operator");
    mkdirSync(otherOperator);
    const ledgerPath = join(operatorDirectory, "ledger.sqlite");
    const originalLedgerBytes = readFileSync(ledgerPath);

    await expect(
      loadRetainedSteveEmailSources({
        root,
        operatorDirectory: otherOperator,
        accountId,
        expectedEditionId: editionId,
      })
    ).rejects.toMatchObject({
      name: "SteveEmailLoadError",
      code: "OPERATOR_STORE_MISMATCH",
      message: "OPERATOR_STORE_MISMATCH",
    } satisfies Partial<SteveEmailLoadError>);
    expect(readFileSync(ledgerPath).equals(originalLedgerBytes)).toBe(true);
    expect(existsSync(join(operatorDirectory, "weekly-runs.sqlite"))).toBe(
      false
    );
    expect(existsSync(join(otherOperator, "weekly-runs.sqlite"))).toBe(false);
  });
});
