import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decryptLedgerSnapshot,
  loadBackupKey,
} from "../../lib/ingestion/encrypted-backup.js";
import { importSteveContent } from "../../lib/ingestion/imports.js";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import {
  ledgerDigest,
  readSqliteLedger,
  writeSqliteLedger,
} from "../../lib/ingestion/sqlite-store.js";
import { parseWeeklyLedger } from "../../lib/ingestion/weekly.js";

describe("weekly CLI through a linked checkout", () => {
  let directory: string;
  let root: string;
  let home: string;
  let linkedScript: string;
  const physicalScript = join(
    realpathSync(process.cwd()),
    "scripts/weekly-edition.js"
  );

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "zivv-weekly-entry-"));
    root = join(directory, "checkout");
    home = join(directory, "operator");
    mkdirSync(join(root, "data/ingestion"), { recursive: true });
    const link = join(directory, "linked-checkout");
    symlinkSync(
      realpathSync(process.cwd()),
      link,
      process.platform === "win32" ? "junction" : "dir"
    );
    linkedScript = join(link, "scripts/weekly-edition.js");
    vi.stubEnv("ZIVV_LEDGER_HOME", home);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    const actual = realpathSync(directory);
    expect(dirname(actual)).toBe(realpathSync(tmpdir()));
    expect(basename(actual)).toMatch(/^zivv-weekly-entry-/);
    rmSync(actual, { recursive: true, force: true });
  });

  function run(script: string, args: string[]) {
    return spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      env: { ...process.env, ZIVV_LEDGER_HOME: home },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15_000,
    });
  }

  it("reports invalid arguments through the physical entry point", () => {
    const result = run(physicalScript, ["invalid-command"]);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("Unknown command invalid-command");
    expect(result.stdout).toBe("");
    expect(existsSync(home)).toBe(false);
  });

  it("reports invalid arguments through the linked entry point", () => {
    const result = run(linkedScript, ["invalid-command"]);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("Unknown command invalid-command");
    expect(result.stdout).toBe("");
    expect(existsSync(home)).toBe(false);
  });

  it.each(["absent", "unresolvable"])(
    "does not execute main when imported with an %s entry argument",
    (entry) => {
      const expression =
        (entry === "unresolvable"
          ? "process.argv[1]=" +
            JSON.stringify(join(directory, "missing-entry.js")) +
            ";"
          : "") +
        "await import(" +
        JSON.stringify(pathToFileURL(linkedScript).href) +
        ");";
      const result = run("--input-type=module", ["--eval", expression]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout + result.stderr).toBe("");
      expect(existsSync(home)).toBe(false);
    }
  );

  it("prepares, replays and acknowledges one frozen Dec25 fixture through the link", async () => {
    const sqlitePath = join(home, "ledger.sqlite");
    const weeklyPath = join(root, "data/ingestion/weekly-editions.json");
    const observedAt = Date.parse("2026-12-25T19:00:00Z");
    const cutoff = "2026-12-25T20:00:00.000Z";
    writeFileSync(
      join(root, "data/ingestion/store.json"),
      JSON.stringify({ schemaVersion: 1, backend: "sqlite", namespace: "zivv" })
    );
    const key = loadBackupKey(home, true);
    await writeSqliteLedger(
      sqlitePath,
      bootstrapLedger({ events: [], artists: [], venues: [] }, 1_000),
      true
    );
    await importSteveContent(
      root,
      "dec 25 2026 Fixture Band at Fixture Room, Oakland a/a 8pm\n",
      { observedAtEpochMs: observedAt }
    );
    const before = readSqliteLedger(sqlitePath);
    expect(before.events).toHaveLength(1);
    const args = [
      "prepare",
      "--id",
      "2026-12-25",
      "--cutoff",
      cutoff,
      "--root",
      root,
    ];
    const prepared = run(linkedScript, args);
    expect(prepared.status, prepared.stderr).toBe(0);
    expect(existsSync(weeklyPath)).toBe(true);
    const frozenBytes = readFileSync(weeklyPath);
    const frozen = parseWeeklyLedger(JSON.parse(frozenBytes.toString("utf8")));
    expect(frozen.editions[0]).toMatchObject({
      editionId: "2026-12-25",
      status: "draft",
      endEpochMs: Date.parse(cutoff),
      eventIds: [before.events[0].id],
    });

    const replay = run(linkedScript, args);
    expect(replay.status, replay.stderr).toBe(0);
    expect(replay.stdout).toContain('"reused": true');
    expect(readFileSync(weeklyPath).equals(frozenBytes)).toBe(true);
    const acknowledged = run(linkedScript, [
      "mark-published",
      "--id",
      "2026-12-25",
      "--root",
      root,
    ]);
    expect(acknowledged.status, acknowledged.stderr).toBe(0);
    const published = parseWeeklyLedger(
      JSON.parse(readFileSync(weeklyPath, "utf8"))
    );
    expect(published.publishedCutoffEpochMs).toBe(Date.parse(cutoff));
    expect(published.editions[0]).toEqual({
      ...frozen.editions[0],
      status: "published",
    });
    expect(ledgerDigest(readSqliteLedger(sqlitePath))).toBe(
      ledgerDigest(before)
    );
    const backup = decryptLedgerSnapshot(
      readFileSync(join(root, "data/ingestion/backups/ledger.snapshot.enc")),
      key
    );
    expect(ledgerDigest(backup)).toBe(ledgerDigest(before));
  }, 30_000);
});
