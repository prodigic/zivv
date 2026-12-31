import { loadRetainedSteveEmailSources } from "../../lib/ingestion/steve-email-load.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  rmSync,
  renameSync,
  utimesSync,
  lstatSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import { loadBackupKey } from "../../lib/ingestion/encrypted-backup.js";
import {
  writeSqliteLedger,
  canonicalJson,
  readCanonicalSqliteLedgerReadOnly,
} from "../../lib/ingestion/sqlite-store.js";
import { initializeOperatorFridayNoticeOutbox } from "../../lib/ingestion/friday-operator-stage-notices.js";
import { FridayNoticeOutbox } from "../../lib/ingestion/friday-notice-outbox.js";
import {
  fridayAcquisitionAttention,
  readFridayAcquisitionAttention,
} from "../../lib/ingestion/friday-acquisition-attention.js";
const mocked = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../../lib/ingestion/recovery-worker-process.js", () => ({
  runRecoveryWorkerProcess: mocked.run,
}));
vi.mock("../../lib/ingestion/recovery-windows-job-runner.js", () => ({
  withRecoveryWindowsJobRunner: (run: (path: string) => unknown) =>
    run("synthetic-native-job"),
}));
import {
  pollFridayGmailInWindowsJob,
  isConfirmedFridayGmailFailure,
  consumeConfirmedFridayGmailFailure,
} from "../../lib/ingestion/steve-gmail-friday-supervised.js";
import { runFridayMailboxWake } from "../../lib/ingestion/steve-gmail-friday-wake.js";
const editionId = "2026-10-16",
  now = Date.parse("2026-10-17T02:05:00Z");
const roots: string[] = [];
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  mocked.run.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const base of roots.splice(0)) {
    if (
      dirname(base) !== resolve(tmpdir()) ||
      !basename(base).startsWith("zivv-acquisition-test-")
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(base, { recursive: true, force: true });
  }
});
function terminal(code = 220, reason = "GMAIL_TRANSPORT_FAILED") {
  return {
    status: "exited",
    code,
    signal: null,
    stdout: Buffer.alloc(0),
    stderr: Buffer.from(JSON.stringify({ pollError: reason }) + "\n"),
  };
}
async function fixture() {
  const base = resolve(mkdtempSync(join(tmpdir(), "zivv-acquisition-test-")));
  roots.push(base);
  const root = join(base, "checkout"),
    operatorDirectory = join(base, "operator"),
    outboxDirectory = join(base, "outbox"),
    credentialDirectory = join(base, "credentials");
  mkdirSync(join(root, "data/ingestion"), { recursive: true });
  mkdirSync(operatorDirectory);
  mkdirSync(outboxDirectory);
  writeFileSync(
    join(root, "data/ingestion/store.json"),
    canonicalJson({ schemaVersion: 1, backend: "sqlite", namespace: "zivv" })
  );
  vi.stubEnv("ZIVV_LEDGER_HOME", operatorDirectory);
  loadBackupKey(operatorDirectory, true);
  await writeSqliteLedger(
    join(operatorDirectory, "ledger.sqlite"),
    bootstrapLedger({ events: [], artists: [], venues: [] }, 1000),
    true
  );
  initializeOperatorFridayNoticeOutbox(outboxDirectory);
  const config = Buffer.from(
    JSON.stringify({
      operatorDirectory,
      credentialDirectory,
      expectedAccountId: "fixture@example.invalid",
      earlyScanDays: 0,
      missingSourceNotice: { outboxDirectory, maxEvidenceAgeMs: 60000 },
    })
  );
  const frame = Buffer.from(
    JSON.stringify({
      operatorDirectory,
      credentialDirectory,
      expectedAccountId: "fixture@example.invalid",
      expectedEditionId: editionId,
      scanStartsAt: "2026-10-16T07:00:00.000Z",
    })
  );
  const load = vi.fn<typeof loadRetainedSteveEmailSources>(async () => {
    throw Error("LOAD_MUST_NOT_RUN");
  });
  const wake = () =>
    runFridayMailboxWake(root, config, 5000, {
      clock: () => now,
      poll: pollFridayGmailInWindowsJob,
      load,
    });
  const marker = join(operatorDirectory, "friday-mailbox-wake-active");
  return {
    base,
    operatorDirectory,
    outboxDirectory,
    config,
    frame,
    wake,
    marker,
    load,
  };
}
it("reopens only after confirmed exit and durable deduplicated notice readback", async () => {
  const f = await fixture(),
    ledger = join(f.operatorDirectory, "ledger.sqlite"),
    before = readCanonicalSqliteLedgerReadOnly(ledger);
  mocked.run.mockResolvedValue(terminal());
  for (let n = 0; n < 2; n++) {
    await expect(f.wake()).rejects.toThrow("GMAIL_TRANSPORT_FAILED");
    expect(existsSync(f.marker)).toBe(false);
  }
  expect(mocked.run).toHaveBeenCalledTimes(2);
  expect(f.load).not.toHaveBeenCalled();
  expect(readCanonicalSqliteLedgerReadOnly(ledger)).toEqual(before);
  const db = new DatabaseSync(join(f.outboxDirectory, "friday-notices.sqlite"));
  try {
    const rows = db.prepare("SELECT * FROM friday_notice").all();
    expect(rows).toHaveLength(1);
    const store = new FridayNoticeOutbox(db);
    expect(
      store.inspect(
        fridayAcquisitionAttention(editionId, "GMAIL_TRANSPORT_FAILED").key
      )?.notice.kind
    ).toBe("acquisition-attention");
  } finally {
    db.close();
  }
});
it.each([
  "termination-unconfirmed",
  "stopped",
  "transport-error",
  "setup-refused",
])("keeps %s occupied across a restarted wake", async (status) => {
  const f = await fixture();
  mocked.run.mockResolvedValue({ status });
  await expect(f.wake()).rejects.toThrow();
  expect(existsSync(f.marker)).toBe(true);
  await expect(f.wake()).rejects.toThrow("FRIDAY_MAILBOX_WAKE_OCCUPIED");
  expect(mocked.run).toHaveBeenCalledTimes(1);
});
it("retains ownership if notice persistence fails before release", async () => {
  const f = await fixture();
  rmSync(join(f.outboxDirectory, "friday-notices.sqlite"));
  mocked.run.mockResolvedValue(terminal());
  await expect(f.wake()).rejects.toThrow(
    "FRIDAY_GMAIL_FAILURE_NOTICE_UNVERIFIED"
  );
  expect(existsSync(f.marker)).toBe(true);
  await expect(f.wake()).rejects.toThrow("FRIDAY_MAILBOX_WAKE_OCCUPIED");
});
it("does not accept forged error text as confirmed termination", async () => {
  expect(
    isConfirmedFridayGmailFailure(
      Error("GMAIL_TRANSPORT_FAILED"),
      Buffer.alloc(0)
    )
  ).toBe(false);
  const f = await fixture();
  await expect(
    runFridayMailboxWake(
      resolve(f.base, "checkout"),
      Buffer.from(
        JSON.stringify({
          operatorDirectory: f.operatorDirectory,
          credentialDirectory: join(f.base, "credentials"),
          expectedAccountId: "fixture@example.invalid",
          earlyScanDays: 0,
        })
      ),
      5000,
      {
        clock: () => now,
        poll: async () => {
          throw Error("GMAIL_TRANSPORT_FAILED");
        },
      }
    )
  ).rejects.toThrow("GMAIL_TRANSPORT_FAILED");
  expect(existsSync(f.marker)).toBe(true);
});
it("sanitizes confirmed provider failure and rejects nonnative exit authority", async () => {
  const f = await fixture();
  mocked.run.mockResolvedValue(terminal(220, "PRIVATE_PROVIDER_DETAIL"));
  await expect(pollFridayGmailInWindowsJob(f.frame, 5000)).rejects.toThrow(
    "FRIDAY_GMAIL_WORKER_FAILED"
  );
  mocked.run.mockResolvedValue(terminal(1));
  try {
    await pollFridayGmailInWindowsJob(f.frame, 5000);
    throw Error("EXPECTED_FAILURE");
  } catch (error) {
    expect(isConfirmedFridayGmailFailure(error, f.frame)).toBe(false);
  }
});

it("keeps a crash-after-notice marker occupied without duplicating its durable notice", async () => {
  const f = await fixture();
  const db = new DatabaseSync(join(f.outboxDirectory, "friday-notices.sqlite"));
  try {
    new FridayNoticeOutbox(db).recordAcquisitionAttention(
      editionId,
      "GMAIL_TRANSPORT_FAILED"
    );
  } finally {
    db.close();
  }
  mkdirSync(f.marker);
  await expect(f.wake()).rejects.toThrow("FRIDAY_MAILBOX_WAKE_OCCUPIED");
  expect(mocked.run).not.toHaveBeenCalled();
  const reopened = new DatabaseSync(
    join(f.outboxDirectory, "friday-notices.sqlite")
  );
  try {
    const store = new FridayNoticeOutbox(reopened);
    store.recordAcquisitionAttention(editionId, "GMAIL_TRANSPORT_FAILED");
    expect(
      reopened.prepare("SELECT count(*) AS n FROM friday_notice").get()?.n
    ).toBe(1);
  } finally {
    reopened.close();
  }
});
it.each([false, true])(
  "never expires an old marker after restart (durable notice: %s)",
  async (hasNotice) => {
    const f = await fixture();
    const db = new DatabaseSync(
      join(f.outboxDirectory, "friday-notices.sqlite")
    );
    try {
      if (hasNotice)
        new FridayNoticeOutbox(db).recordAcquisitionAttention(
          editionId,
          "GMAIL_TRANSPORT_FAILED"
        );
      mkdirSync(f.marker);
      const old = new Date("2000-01-01T00:00:00Z");
      utimesSync(f.marker, old, old);
      const claimed = lstatSync(f.marker, { bigint: true });
      for (let attempt = 0; attempt < 2; attempt++)
        await expect(f.wake()).rejects.toThrow("FRIDAY_MAILBOX_WAKE_OCCUPIED");
      expect(lstatSync(f.marker, { bigint: true }).ino).toBe(claimed.ino);
      expect(mocked.run).not.toHaveBeenCalled();
      expect(f.load).not.toHaveBeenCalled();
      expect(
        db.prepare("SELECT count(*) AS n FROM friday_notice").get()?.n
      ).toBe(hasNotice ? 1 : 0);
    } finally {
      db.close();
    }
  }
);
it("preserves a replacement marker after terminal proof and durable notice", async () => {
  const f = await fixture();
  const displaced = join(f.base, "displaced-original-marker");
  mocked.run.mockImplementation(async () => {
    renameSync(f.marker, displaced);
    mkdirSync(f.marker);
    return terminal();
  });
  await expect(f.wake()).rejects.toThrow(
    "FRIDAY_MAILBOX_WAKE_RELEASE_UNVERIFIED"
  );
  expect(existsSync(displaced)).toBe(true);
  expect(existsSync(f.marker)).toBe(true);
  expect(lstatSync(f.marker, { bigint: true }).ino).not.toBe(
    lstatSync(displaced, { bigint: true }).ino
  );
  await expect(f.wake()).rejects.toThrow("FRIDAY_MAILBOX_WAKE_OCCUPIED");
  expect(mocked.run).toHaveBeenCalledTimes(1);
  expect(f.load).not.toHaveBeenCalled();
  const db = new DatabaseSync(join(f.outboxDirectory, "friday-notices.sqlite"));
  try {
    expect(db.prepare("SELECT count(*) AS n FROM friday_notice").get()?.n).toBe(
      1
    );
  } finally {
    db.close();
  }
});
it.each(["before-commit", "after-commit"] as const)(
  "retains restart refusal when notice recording is interrupted %s",
  async (boundary) => {
    const f = await fixture();
    const ledger = join(f.operatorDirectory, "ledger.sqlite");
    const before = readCanonicalSqliteLedgerReadOnly(ledger);
    const record = FridayNoticeOutbox.prototype.recordAcquisitionAttention;
    const interrupted = vi
      .spyOn(FridayNoticeOutbox.prototype, "recordAcquisitionAttention")
      .mockImplementation(function (this: FridayNoticeOutbox, ...args) {
        if (boundary === "after-commit") record.apply(this, args);
        throw Error("SYNTHETIC_NOTICE_BOUNDARY_INTERRUPTION");
      });
    mocked.run.mockResolvedValue(terminal());
    await expect(f.wake()).rejects.toThrow(
      "FRIDAY_GMAIL_FAILURE_NOTICE_UNVERIFIED"
    );
    interrupted.mockRestore();
    expect(existsSync(f.marker)).toBe(true);
    for (let attempt = 0; attempt < 2; attempt++)
      await expect(f.wake()).rejects.toThrow("FRIDAY_MAILBOX_WAKE_OCCUPIED");
    expect(mocked.run).toHaveBeenCalledTimes(1);
    expect(f.load).not.toHaveBeenCalled();
    expect(readCanonicalSqliteLedgerReadOnly(ledger)).toEqual(before);
    const db = new DatabaseSync(
      join(f.outboxDirectory, "friday-notices.sqlite")
    );
    try {
      const count = () =>
        db.prepare("SELECT count(*) AS n FROM friday_notice").get()?.n;
      expect(count()).toBe(boundary === "after-commit" ? 1 : 0);
      if (boundary === "after-commit") {
        const outbox = new FridayNoticeOutbox(db);
        for (let read = 0; read < 2; read++)
          outbox.recordAcquisitionAttention(
            editionId,
            "GMAIL_TRANSPORT_FAILED"
          );
        expect(count()).toBe(1);
      }
    } finally {
      db.close();
    }
  }
);
it("rejects notice tampering and sanitizes arbitrary provider codes", () => {
  const notice = fridayAcquisitionAttention(
    editionId,
    "PRIVATE_PROVIDER_DETAIL"
  );
  expect(notice.reasonCode).toBe("FRIDAY_GMAIL_WORKER_FAILED");
  expect(
    readFridayAcquisitionAttention(notice.key, JSON.stringify(notice))
  ).toEqual(notice);
  expect(() =>
    readFridayAcquisitionAttention(
      notice.key,
      JSON.stringify({ ...notice, reasonCode: "PRIVATE_PROVIDER_DETAIL" })
    )
  ).toThrow();
  expect(() =>
    readFridayAcquisitionAttention(
      notice.key,
      JSON.stringify({ ...notice, extra: true })
    )
  ).toThrow();
});

it("resumes to an ordinary verified missing scan after a confirmed failure", async () => {
  const f = await fixture();
  mocked.run.mockResolvedValue(terminal());
  await expect(f.wake()).rejects.toThrow("GMAIL_TRANSPORT_FAILED");
  mocked.run.mockResolvedValue({
    status: "exited",
    code: 0,
    signal: null,
    stderr: Buffer.alloc(0),
    stdout: Buffer.from(
      JSON.stringify({
        status: "missing",
        editionId,
        attempts: 1,
        mailboxEvidence: {
          kind: "mailbox-scan",
          status: "absent",
          scannedThroughEpochMs: now,
        },
      })
    ),
  });
  f.load.mockImplementation(async () =>
    loadRetainedSteveEmailSources({
      root: join(f.base, "checkout"),
      operatorDirectory: f.operatorDirectory,
      accountId: "fixture@example.invalid",
      expectedEditionId: editionId,
    })
  );
  await expect(f.wake()).resolves.toMatchObject({ mailboxStatus: "missing" });
  expect(existsSync(f.marker)).toBe(false);
});
it("keeps a confirmed failure occupied when no outbox is configured", async () => {
  const f = await fixture();
  mocked.run.mockResolvedValue(terminal());
  const config = Buffer.from(
    JSON.stringify({
      operatorDirectory: f.operatorDirectory,
      credentialDirectory: join(f.base, "credentials"),
      expectedAccountId: "fixture@example.invalid",
      earlyScanDays: 0,
    })
  );
  await expect(
    runFridayMailboxWake(join(f.base, "checkout"), config, 5000, {
      clock: () => now,
      poll: pollFridayGmailInWindowsJob,
    })
  ).rejects.toThrow("GMAIL_TRANSPORT_FAILED");
  expect(existsSync(f.marker)).toBe(true);
});

it("does not let a copied failure constructor manufacture confirmed-exit authority", async () => {
  const f = await fixture();
  mocked.run.mockResolvedValue(terminal());
  let confirmed: unknown;
  try {
    await pollFridayGmailInWindowsJob(f.frame, 5000);
  } catch (error) {
    confirmed = error;
  }
  expect(isConfirmedFridayGmailFailure(confirmed, f.frame)).toBe(true);
  const copiedConstructor = Object.getPrototypeOf(confirmed)
    .constructor as new (editionId: string, code: string) => Error;
  const forged = new copiedConstructor(editionId, "GMAIL_TRANSPORT_FAILED");
  expect(isConfirmedFridayGmailFailure(forged, f.frame)).toBe(false);
});

it("does not reuse a genuine failure from an earlier same-edition poll to release a new wake", async () => {
  const f = await fixture();
  mocked.run.mockResolvedValue(terminal());
  let retained: unknown;
  try {
    await pollFridayGmailInWindowsJob(f.frame, 5000);
  } catch (error) {
    retained = error;
  }
  expect(isConfirmedFridayGmailFailure(retained, f.frame)).toBe(true);
  await expect(
    runFridayMailboxWake(join(f.base, "checkout"), f.config, 5000, {
      clock: () => now,
      poll: async () => {
        throw retained;
      },
      load: f.load,
    })
  ).rejects.toThrow("GMAIL_TRANSPORT_FAILED");
  expect(existsSync(f.marker)).toBe(true);
  expect(f.load).not.toHaveBeenCalled();
});

it("binds and consumes failure authority once for the exact frame object", async () => {
  const f = await fixture();
  mocked.run.mockResolvedValue(terminal());
  let failure: unknown;
  try {
    await pollFridayGmailInWindowsJob(f.frame, 5000);
  } catch (error) {
    failure = error;
  }
  expect(isConfirmedFridayGmailFailure(failure, f.frame)).toBe(true);
  expect(
    consumeConfirmedFridayGmailFailure(failure, Buffer.from(f.frame))
  ).toBe(false);
  expect(consumeConfirmedFridayGmailFailure(failure, f.frame)).toBe(true);
  expect(consumeConfirmedFridayGmailFailure(failure, f.frame)).toBe(false);
  expect(isConfirmedFridayGmailFailure(failure, f.frame)).toBe(false);
});
