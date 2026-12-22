import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { loadBackupKey } from "../../lib/ingestion/encrypted-backup.js";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import {
  readSqliteLedger,
  writeSqliteLedger,
} from "../../lib/ingestion/sqlite-store.js";
import {
  parseFridayReleaseConfig,
  continueFridayRelease,
} from "../../lib/ingestion/friday-release-continuation.js";
import { readFridayReleaseWorkerInput } from "../../lib/ingestion/friday-release-supervised.js";

const prefix = "zivv-release-cli-";
const directories: string[] = [];
async function fixture() {
  const directory = resolve(mkdtempSync(join(tmpdir(), prefix)));
  directories.push(directory);
  const root = join(directory, "checkout"),
    home = join(directory, "operator");
  mkdirSync(join(root, "data/ingestion"), { recursive: true });
  mkdirSync(home);
  writeFileSync(
    join(root, "data/ingestion/store.json"),
    JSON.stringify({ schemaVersion: 1, backend: "sqlite", namespace: "zivv" })
  );
  loadBackupKey(home, true);
  await writeSqliteLedger(
    join(home, "ledger.sqlite"),
    bootstrapLedger({ events: [], artists: [], venues: [] }, 1000),
    true
  );
  const config = {
    schemaVersion: 1 as const,
    operatorDirectory: home,
    accountId: "fixture@example.invalid",
    editionId: "2026-12-25",
    archiveDirectory: join(directory, "archive"),
    backupDirectory: join(directory, "backup"),
    browserExecutable: process.execPath,
    build: {
      sourceCommit: "a".repeat(40),
      purpose: "release" as const,
      basePath: "/zivv/",
      npmCli: process.execPath,
    },
    publication: { kind: "catalog" as const },
  };
  const file = join(directory, "continuation.json");
  writeFileSync(file, JSON.stringify(config));
  return { directory, root, home, file, config };
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0)) {
    if (
      dirname(directory) !== resolve(tmpdir()) ||
      !basename(directory).startsWith(prefix)
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(directory, { recursive: true, force: true });
  }
});

it("rejects unsafe configuration authority and detaches parsed inputs", async () => {
  const f = await fixture();
  const parse = (value: unknown) =>
    parseFridayReleaseConfig(Buffer.from(JSON.stringify(value)));
  const parsed = parse(f.config);
  f.config.editionId = "2027-01-01";
  expect(parsed.editionId).toBe("2026-12-25");
  for (const change of [
    { accountId: "secret\n@example.invalid" },
    { editionId: "2026-12-26" },
    { operatorDirectory: "relative" },
    { credential: "never-accepted" },
    {
      publication: {
        kind: "legacy-verified",
        binding: {
          sourceCommit: "c".repeat(40),
          runId: 101,
          runAttempt: 1,
          candidateId: "d".repeat(64),
          manifestSha256: "e".repeat(64),
        },
        prior: {
          directory: f.home,
          inventorySha256: "a".repeat(64),
          manifestSha256: "f".repeat(64),
        },
        testTransport: {},
      },
    },
    { publication: { kind: "controlled", workflowCommit: "latest-green" } },
    { build: { ...f.config.build, purpose: "preview" } },
    { build: { ...f.config.build, testTransport: {} } },
  ])
    expect(() => parse({ ...f.config, ...change })).toThrow(
      "FRIDAY_RELEASE_CONFIG_INVALID"
    );
});

it("keeps a missing source pending without importing, advancing a cutoff or creating a candidate", async () => {
  const f = await fixture();
  vi.stubEnv("ZIVV_LEDGER_HOME", f.home);
  const before = readFileSync(join(f.home, "ledger.sqlite"));
  expect(await continueFridayRelease(f.root, f.config)).toEqual({
    editionId: "2026-12-25",
    status: "pending",
    stage: "load",
    reason: "NO_RETAINED_SOURCE",
  });
  expect(readFileSync(join(f.home, "ledger.sqlite"))).toEqual(before);
});

it
  .runIf(process.platform === "win32")
  .each(["catalog", "legacy-verified"] as const)(
  "runs repeated %s file-backed CLI triggers in the owned Windows worker without private output",
  async (mode) => {
    const f = await fixture();
    if (mode === "legacy-verified")
      writeFileSync(
        f.file,
        JSON.stringify({
          ...f.config,
          publication: {
            kind: mode,
            binding: {
              sourceCommit: "c".repeat(40),
              runId: 101,
              runAttempt: 1,
              candidateId: "d".repeat(64),
              manifestSha256: "e".repeat(64),
            },
            prior: {
              directory: f.home,
              inventorySha256: "a".repeat(64),
              manifestSha256: "f".repeat(64),
            },
          },
        })
      );
    const env: NodeJS.ProcessEnv = { ...process.env, ZIVV_LEDGER_HOME: f.home };
    delete env.GITHUB_TOKEN;
    delete env.NODE_OPTIONS;
    for (let repeat = 0; repeat < 2; repeat++) {
      const result = spawnSync(
        process.execPath,
        [
          resolve("scripts/steve-gmail.js"),
          "continue-loaded-friday",
          "--root",
          f.root,
          "--worker-budget-ms",
          "60000",
          "--config-file",
          f.file,
        ],
        { encoding: "utf8", windowsHide: true, timeout: 90000, env }
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        editionId: "2026-12-25",
        status: "pending",
        stage: "load",
        reason: "NO_RETAINED_SOURCE",
      });
      for (const privateValue of [f.directory, f.file, f.config.accountId])
        expect(result.stdout + result.stderr).not.toContain(privateValue);
    }
  },
  180000
);

it("bounds the worker input before any configuration or store access", async () => {
  const input = async function* () {
    yield Buffer.alloc(20481);
  };
  await expect(readFridayReleaseWorkerInput(input())).rejects.toThrow(
    "FRIDAY_RELEASE_WORKER_INPUT_INVALID"
  );
});

it.runIf(process.platform === "win32")(
  "loads and replays synthetic mail via the manual Windows CLI with no native config",
  async () => {
    const f = await fixture();
    rmSync(f.file);
    expect(existsSync(f.file)).toBe(false);
    const file = join(f.directory, "synthetic-source.txt");
    writeFileSync(
      file,
      "THE LIST\nfunk-punk-thrash-ska Upcoming shows of Interest December 25, 2026\ndec 26 sat Fixture Band at Test Room, Oakland a/a $20 8pm\nPlease feel free to forward The List on to your friends.\n"
    );
    const env: NodeJS.ProcessEnv = { ...process.env, ZIVV_LEDGER_HOME: f.home };
    delete env.GITHUB_TOKEN;
    const args = [
      resolve("scripts/run-weekly-import.js"),
      "--root",
      f.root,
      "--file",
      file,
      "--edition-id",
      "2026-12-25",
      "--delivery-id",
      "no-config-fixture",
      "--observed-at",
      new Date(Date.now() - 1000).toISOString(),
      "--through",
      "load",
    ];
    for (let repeat = 0; repeat < 2; repeat++) {
      const result = spawnSync(process.execPath, args, {
        env,
        encoding: "utf8",
        windowsHide: true,
        timeout: 60000,
      });
      expect(result.status, result.stderr).toBe(0);
      expect(readSqliteLedger(join(f.home, "ledger.sqlite")).runs).toHaveLength(
        1
      );
      expect(existsSync(f.file)).toBe(false);
      expect(
        existsSync(join(f.root, "data/ingestion/weekly-editions.json"))
      ).toBe(false);
    }
  },
  180000
);
