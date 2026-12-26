import { afterEach, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import {
  writeSqliteLedger,
  readCanonicalSqliteLedgerReadOnly,
  ledgerDigest,
} from "../../lib/ingestion/sqlite-store.js";
import { loadBackupKey } from "../../lib/ingestion/encrypted-backup.js";
import { prepareSteveBatch } from "../../lib/ingestion/imports.js";
import {
  verifySteveWebAdmission,
  admitReviewedSteveWebSource,
  type SteveWebAdmission,
} from "../../lib/ingestion/steve-web-admission.js";
import { WeeklyRunJournal } from "../../lib/ingestion/weekly-run-journal.js";
const roots: string[] = [];
const sha = (x: Buffer | string) =>
  createHash("sha256").update(x).digest("hex");
afterEach(() => {
  vi.unstubAllEnvs();
  for (const base of roots.splice(0)) {
    if (
      dirname(base) !== resolve(tmpdir()) ||
      !basename(base).startsWith("zivv-web-admission-")
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(base, { recursive: true, force: true });
  }
});
async function fixture() {
  const base = resolve(mkdtempSync(join(tmpdir(), "zivv-web-admission-")));
  roots.push(base);
  const root = join(base, "checkout"),
    operator = join(base, "operator");
  mkdirSync(join(root, "data/ingestion"), { recursive: true });
  mkdirSync(join(root, "data/web-source-admissions"), { recursive: true });
  mkdirSync(operator);
  writeFileSync(
    join(root, "data/ingestion/store.json"),
    JSON.stringify({ schemaVersion: 1, backend: "sqlite", namespace: "zivv" })
  );
  const weekly = JSON.stringify({
    schemaVersion: 1,
    publishedCutoffEpochMs: 1000,
    editions: [],
  });
  writeFileSync(join(root, "data/ingestion/weekly-editions.json"), weekly);
  vi.stubEnv("ZIVV_LEDGER_HOME", operator);
  loadBackupKey(operator, true);
  const ledger = bootstrapLedger({ events: [], artists: [], venues: [] }, 1000);
  await writeSqliteLedger(join(operator, "ledger.sqlite"), ledger, true);
  const source = Buffer.from(
    "funk-punk-thrash-ska Upcoming shows of Interest December 24, 2026\njan 1 fri Synthetic Band at Test Room, Oakland a/a $10 8pm\n"
  );
  const batch = prepareSteveBatch(
    ledger,
    source.toString(),
    Date.parse("2026-12-26T00:00Z")
  );
  batch.sourceId = "steveslist-web:jon.luini.com:2026-12-24";
  batch.sourceUrl = "https://jon.luini.com/thelist/thelist.txt";
  batch.contentHash = sha(source);
  batch.runId = sha("synthetic-web-batch");
  const bytes = Buffer.from(JSON.stringify(batch));
  const decision: SteveWebAdmission = {
    schemaVersion: 1,
    kind: "steve-web-additions-only",
    sourceUrl: batch.sourceUrl,
    sourceDate: "2026-12-24",
    releaseDate: "2026-12-25",
    sourceSha256: sha(source),
    batchSha256: sha(bytes),
    sourceId: batch.sourceId,
    expectedGeneration: 1,
    expectedLedgerRevision: ledgerDigest(ledger),
    expectedPublishedCutoffEpochMs: 1000,
    eventIds: batch.events.map((e) => ("event" in e ? e.event.id : e.id)),
  };
  const sourcePath = join(base, "source.txt"),
    batchPath = join(base, "batch.json"),
    manifest = join(root, "data/web-source-admissions/2026-12-24.json");
  writeFileSync(sourcePath, source);
  writeFileSync(batchPath, bytes);
  const save = () => writeFileSync(manifest, JSON.stringify(decision));
  save();
  const run = () =>
    spawnSync(
      process.execPath,
      [
        resolve("scripts/admit-steve-web-source.js"),
        "--root",
        root,
        "--admission",
        "2026-12-24",
        "--source",
        sourcePath,
        "--batch",
        batchPath,
        "--manifest-sha256",
        sha(readFileSync(manifest)),
      ],
      {
        env: { ...process.env, ZIVV_LEDGER_HOME: operator },
        encoding: "utf8",
        windowsHide: true,
        timeout: 60000,
      }
    );
  return {
    base,
    root,
    operator,
    source,
    bytes,
    decision,
    weekly,
    manifest,
    sourcePath,
    batchPath,
    run,
    save,
  };
}
it("admits through the actual CLI exactly once with distinct web source and unchanged cutoff", async () => {
  const f = await fixture();
  const first = f.run();
  expect(first.status, first.stderr).toBe(0);
  expect(JSON.parse(first.stdout).replay).toBe(false);
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  expect(before.ledger.events).toHaveLength(1);
  expect(before.ledger.events[0]?.sources[0]?.sourceId).toBe(
    f.decision.sourceId
  );
  expect(
    readFileSync(join(f.root, "data/ingestion/weekly-editions.json"), "utf8")
  ).toBe(f.weekly);
  const second = f.run();
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(second.stdout).replay).toBe(true);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
  expect(readdirSync(join(f.operator, "web-source-admissions"))).toHaveLength(
    1
  );
});
it.each([
  "expectedGeneration",
  "expectedLedgerRevision",
  "expectedPublishedCutoffEpochMs",
] as const)("refuses changed %s before catalog commit", async (key) => {
  const f = await fixture();
  if (key === "expectedLedgerRevision") f.decision[key] = "0".repeat(64);
  else f.decision[key]++;
  f.save();
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  const result = f.run();
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
});
it("requires the production journal fence and preserves unknown wake ownership", async () => {
  const f = await fixture();
  await expect(
    admitReviewedSteveWebSource(f.root, f.source, f.bytes, f.decision)
  ).rejects.toThrow("STEVE_WEB_ADMISSION_REFUSED");
  mkdirSync(join(f.operator, "friday-mailbox-wake-active"));
  expect(f.run().status).toBe(1);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite")).ledger
      .events
  ).toHaveLength(0);
});
it("refuses a competing production lease", async () => {
  const f = await fixture(),
    journal = new WeeklyRunJournal(f.operator);
  const lease = journal.acquire("prodigic/zivv/production");
  try {
    expect(f.run().status).toBe(1);
    expect(
      readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
        .ledger.events
    ).toHaveLength(0);
  } finally {
    journal.release(lease);
    journal.close();
  }
});
it("rejects tampered source/batch and canonical-email source impersonation", async () => {
  const f = await fixture();
  expect(() =>
    verifySteveWebAdmission(
      Buffer.concat([f.source, Buffer.from("changed")]),
      f.bytes,
      f.decision
    )
  ).toThrow();
  expect(() =>
    verifySteveWebAdmission(f.source, Buffer.from("{}"), f.decision)
  ).toThrow();
  expect(() =>
    verifySteveWebAdmission(f.source, f.bytes, {
      ...f.decision,
      sourceId: "steveslist",
    })
  ).toThrow();
  expect(() =>
    verifySteveWebAdmission(f.source, f.bytes, {
      ...f.decision,
      messageId: "invented",
    } as SteveWebAdmission)
  ).toThrow();
});
it("refuses changed retained evidence on replay without changing the catalog", async () => {
  const f = await fixture();
  expect(f.run().status).toBe(0);
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  const admission = readdirSync(join(f.operator, "web-source-admissions"))[0]!;
  writeFileSync(
    join(f.operator, "web-source-admissions", admission, "source.txt"),
    "tampered"
  );
  expect(f.run().status).toBe(1);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
});

it("repairs a post-commit missing receipt and snapshot without reimporting", async () => {
  const f = await fixture();
  expect(f.run().status).toBe(0);
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  const folder = readdirSync(join(f.operator, "web-source-admissions"))[0]!;
  rmSync(join(f.operator, "web-source-admissions", folder, "receipt.json"));
  rmSync(join(f.root, "data/ingestion/backups/ledger.snapshot.enc"));
  const replay = f.run();
  expect(replay.status, replay.stderr).toBe(0);
  expect(JSON.parse(replay.stdout).replay).toBe(true);
  expect(
    readFileSync(
      join(f.operator, "web-source-admissions", folder, "receipt.json")
    ).length
  ).toBeGreaterThan(0);
  expect(
    readFileSync(join(f.root, "data/ingestion/backups/ledger.snapshot.enc"))
      .length
  ).toBeGreaterThan(0);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
});
it("refuses an existing-event change even with freshly pinned baseline and bytes", async () => {
  const f = await fixture();
  expect(f.run().status).toBe(0);
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  const batch = JSON.parse(f.bytes.toString());
  batch.runId = sha("different-reviewed-run");
  batch.events[0].priceMin = 99;
  batch.events[0].priceMax = 99;
  const changed = Buffer.from(JSON.stringify(batch));
  writeFileSync(f.batchPath, changed);
  f.decision.batchSha256 = sha(changed);
  f.decision.expectedGeneration = before.generation;
  f.decision.expectedLedgerRevision = ledgerDigest(before.ledger);
  f.save();
  expect(f.run().status).toBe(1);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
});
