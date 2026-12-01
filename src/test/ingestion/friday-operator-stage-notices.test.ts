import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import {
  canonicalJson,
  writeSqliteLedger,
} from "../../lib/ingestion/sqlite-store.js";
import {
  WeeklyRunJournal,
  readWeeklyJournalRecoverySnapshotReadOnly,
} from "../../lib/ingestion/weekly-run-journal.js";
import {
  createWeeklyRunState,
  transitionWeeklyRun,
} from "../../lib/ingestion/weekly-run-state.js";
import {
  initializeOperatorFridayNoticeOutbox,
  recordOperatorFridayRunAttention,
} from "../../lib/ingestion/friday-operator-stage-notices.js";

const prefix = "zivv-operator-stage-notice-";
const roots: string[] = [];
const source = {
  editionId: "2026-10-16",
  deliveryId: "private-delivery-fixture",
  rawSha256: "a".repeat(64),
  rulesSha256: "b".repeat(64),
  importObservedAtEpochMs: 1000,
};
async function fixture() {
  const base = mkdtempSync(join(tmpdir(), prefix));
  roots.push(base);
  const checkoutRoot = join(base, "checkout"),
    operator = join(base, "operator"),
    outboxDirectory = join(base, "notice-outbox");
  mkdirSync(join(checkoutRoot, "data/ingestion"), { recursive: true });
  mkdirSync(operator);
  mkdirSync(outboxDirectory);
  writeFileSync(
    join(checkoutRoot, "data/ingestion/store.json"),
    canonicalJson({ schemaVersion: 1, backend: "sqlite", namespace: "zivv" })
  );
  vi.stubEnv("ZIVV_LEDGER_HOME", operator);
  await writeSqliteLedger(
    join(operator, "ledger.sqlite"),
    bootstrapLedger({ events: [], artists: [], venues: [] }, 1000),
    true
  );
  const journal = new WeeklyRunJournal(operator, () => 2000);
  const lease = journal.acquire("prodigic/zivv/production", 1000);
  const state = createWeeklyRunState(source);
  journal.create(state, lease);
  const running = transitionWeeklyRun(
    state,
    0,
    "acquire",
    { status: "running" },
    2000
  );
  journal.save(running, 0, lease);
  journal.save(
    transitionWeeklyRun(
      running,
      1,
      "acquire",
      { status: "failed", errorCode: "PRIVATE_SYNTHETIC_FAILURE" },
      2000
    ),
    1,
    lease
  );
  journal.close();
  return { checkoutRoot, operator, outboxDirectory, state };
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) {
    const absolute = resolve(root);
    if (
      dirname(absolute) !== resolve(tmpdir()) ||
      !basename(absolute).startsWith(prefix)
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(absolute, { recursive: true, force: true });
  }
});

it("queues one private stage notice from the authoritative journal without changing it", async () => {
  const f = await fixture();
  initializeOperatorFridayNoticeOutbox(f.outboxDirectory);
  expect(() =>
    initializeOperatorFridayNoticeOutbox(f.outboxDirectory)
  ).toThrow();
  const journalPath = join(f.operator, "weekly-runs.sqlite");
  const journal = readWeeklyJournalRecoverySnapshotReadOnly(journalPath);
  const before = readFileSync(journalPath);
  const input = {
    checkoutRoot: f.checkoutRoot,
    outboxDirectory: f.outboxDirectory,
    editionId: source.editionId,
    runId: f.state.runId,
  };
  expect(recordOperatorFridayRunAttention(input, () => 2999)).toEqual({
    status: "no-stage-notice",
    editionId: source.editionId,
  });
  const result = recordOperatorFridayRunAttention(input, () => 3000);
  expect(result).toEqual({
    status: "queued",
    editionId: source.editionId,
    stage: "acquire",
    stageStatus: "failed",
  });
  expect(recordOperatorFridayRunAttention(input, () => 3000)).toEqual(result);
  for (const secret of [
    source.deliveryId,
    "PRIVATE_SYNTHETIC_FAILURE",
    f.state.runId,
    f.operator,
    f.outboxDirectory,
  ])
    expect(JSON.stringify(result)).not.toContain(secret);
  expect(
    recordOperatorFridayRunAttention(
      { ...input, runId: "f".repeat(64) },
      () => 3000
    )
  ).toEqual({ status: "no-stage-notice", editionId: source.editionId });
  expect(readWeeklyJournalRecoverySnapshotReadOnly(journalPath)).toEqual(
    journal
  );
  expect(readFileSync(journalPath)).toEqual(before);
  expect(() =>
    recordOperatorFridayRunAttention(
      { ...input, outboxDirectory: f.operator },
      () => 3000
    )
  ).toThrow();
  const linkedDirectory = join(dirname(f.outboxDirectory), "linked-outbox");
  mkdirSync(linkedDirectory);
  linkSync(
    join(f.outboxDirectory, "friday-notices.sqlite"),
    join(linkedDirectory, "friday-notices.sqlite")
  );
  expect(() =>
    recordOperatorFridayRunAttention(
      { ...input, outboxDirectory: linkedDirectory },
      () => 3000
    )
  ).toThrow("FRIDAY_OPERATOR_NOTICE_UNVERIFIED");
});

it("runs the queue-only operator command with private standard input", async () => {
  const f = await fixture();
  const run = (command: string, input: object) =>
    spawnSync(
      process.execPath,
      [resolve("scripts/friday-notices.js"), command],
      {
        cwd: resolve("."),
        input: JSON.stringify(input),
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000,
        env: { ...process.env, ZIVV_LEDGER_HOME: f.operator },
      }
    );
  const initialized = run("initialize-outbox", {
    outboxDirectory: f.outboxDirectory,
  });
  expect(initialized.error).toBeUndefined();
  expect(initialized.status).toBe(0);
  expect(JSON.parse(initialized.stdout)).toEqual({
    status: "outbox-initialized",
  });
  const input = {
    checkoutRoot: f.checkoutRoot,
    outboxDirectory: f.outboxDirectory,
    editionId: source.editionId,
    runId: f.state.runId,
  };
  const recorded = run("record-run-attention", input);
  expect(recorded.error).toBeUndefined();
  expect(recorded.status).toBe(0);
  expect(JSON.parse(recorded.stdout)).toEqual({
    status: "queued",
    editionId: source.editionId,
    stage: "acquire",
    stageStatus: "failed",
  });
  const refused = run("record-run-attention", {
    ...input,
    extra: "synthetic private value",
  });
  expect(refused.status).toBe(1);
  expect(refused.stdout).toBe("");
  expect(JSON.parse(refused.stderr)).toEqual({
    error: "INVALID_FRIDAY_NOTICE_INPUT",
  });
  for (const privateValue of [
    f.operator,
    f.checkoutRoot,
    f.outboxDirectory,
    f.state.runId,
    source.deliveryId,
  ])
    expect(recorded.stdout + refused.stderr).not.toContain(privateValue);
});
