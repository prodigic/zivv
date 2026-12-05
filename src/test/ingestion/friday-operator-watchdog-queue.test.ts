import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { collectSignedFridayWatchdogObservation } from "../../lib/ingestion/friday-independent-watchdog.js";
import {
  initializeOperatorFridayNoticeOutbox,
  recordOperatorFridayWatchdog,
} from "../../lib/ingestion/friday-operator-stage-notices.js";

const prefix = "zivv-operator-watchdog-";
const roots: string[] = [];
const keys = generateKeyPairSync("ed25519"),
  other = generateKeyPairSync("ed25519");
const editionId = "2026-10-30";
function signed(
  due: number,
  status: "not-started" | "started" | "unknown" = "not-started"
) {
  return collectSignedFridayWatchdogObservation({
    editionId,
    expectedStartEpochMs: due,
    signer: keys.privateKey,
    clock: () => due,
    readRegistry: async (target) =>
      status === "unknown"
        ? { ...target, status, coveredThroughEpochMs: null }
        : { ...target, status, coveredThroughEpochMs: due },
  });
}
function fixture() {
  const root = resolve(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  initializeOperatorFridayNoticeOutbox(root);
  return root;
}
function count(root: string) {
  const db = new DatabaseSync(join(root, "friday-notices.sqlite"), {
    readOnly: true,
  });
  try {
    return db.prepare("SELECT count(*) AS count FROM friday_notice").get()
      ?.count;
  } finally {
    db.close();
  }
}
afterEach(() => {
  for (const root of roots.splice(0)) {
    if (
      dirname(root) !== resolve(tmpdir()) ||
      !basename(root).startsWith(prefix)
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(root, { recursive: true, force: true });
  }
});

it("queues authenticated missed-start coverage once across reopened outbox calls", async () => {
  const outboxDirectory = fixture(),
    due = 1_792_000_000_000;
  const bytes = await signed(due);
  const value = {
    outboxDirectory,
    editionId,
    expectedStartEpochMs: due,
    maxEvidenceAgeMs: 0,
    publicKey: keys.publicKey,
    bytes,
  };
  expect(recordOperatorFridayWatchdog(value, () => due)).toEqual({
    status: "queued",
    editionId,
  });
  expect(recordOperatorFridayWatchdog(value, () => due)).toEqual({
    status: "queued",
    editionId,
  });
  expect(count(outboxDirectory)).toBe(1);
  expect(
    recordOperatorFridayWatchdog(
      { ...value, bytes: await signed(due, "unknown") },
      () => due
    )
  ).toEqual({ status: "no-watchdog-notice", editionId });
  expect(
    recordOperatorFridayWatchdog(
      { ...value, bytes: await signed(due, "started") },
      () => due
    )
  ).toEqual({ status: "no-watchdog-notice", editionId });
  expect(recordOperatorFridayWatchdog(value, () => due + 1)).toEqual({
    status: "no-watchdog-notice",
    editionId,
  });
  expect(() =>
    recordOperatorFridayWatchdog(
      { ...value, publicKey: other.publicKey },
      () => due
    )
  ).toThrow();
  expect(count(outboxDirectory)).toBe(1);
});

it("uses bounded stdin CLI with redacted output and rejects a replaced key", async () => {
  const outboxDirectory = fixture(),
    due = Date.now() - 1000,
    bytes = await signed(due);
  const spki = (key: typeof keys.publicKey) =>
    key.export({ format: "der", type: "spki" }).toString("base64");
  const request = {
    outboxDirectory,
    editionId,
    expectedStartEpochMs: due,
    maxEvidenceAgeMs: 60000,
    publicKeySpkiBase64: spki(keys.publicKey),
    observationBase64: bytes.toString("base64"),
  };
  const run = (value: object) =>
    spawnSync(
      process.execPath,
      [resolve("scripts/friday-notices.js"), "record-watchdog"],
      {
        input: JSON.stringify(value),
        encoding: "utf8",
        windowsHide: true,
        timeout: 30000,
      }
    );
  const first = run(request);
  expect(first.status).toBe(0);
  expect(JSON.parse(first.stdout)).toEqual({ status: "queued", editionId });
  expect(first.stderr).toBe("");
  for (const secret of [
    outboxDirectory,
    request.publicKeySpkiBase64,
    request.observationBase64,
  ])
    expect(first.stdout).not.toContain(secret);
  const replay = run(request);
  expect(replay.status).toBe(0);
  expect(replay.stdout).toBe(first.stdout);
  expect(count(outboxDirectory)).toBe(1);
  const bad = run({ ...request, publicKeySpkiBase64: spki(other.publicKey) });
  expect(bad.status).not.toBe(0);
  expect(bad.stdout).toBe("");
  expect(bad.stderr).toMatch(/^\{"error":"[A-Z_]+"\}\s*$/);
  const badEncoding = run({
    ...request,
    observationBase64: request.observationBase64 + " ",
  });
  expect(badEncoding.status).toBe(1);
  expect(badEncoding.stdout).toBe("");
  expect(JSON.parse(badEncoding.stderr)).toEqual({
    error: "INVALID_FRIDAY_NOTICE_INPUT",
  });
  const wrongStart = run({ ...request, expectedStartEpochMs: due + 1 });
  expect(wrongStart.status).toBe(1);
  expect(wrongStart.stdout).toBe("");
  expect(JSON.parse(wrongStart.stderr)).toEqual({
    error: "FRIDAY_OPERATOR_NOTICE_UNVERIFIED",
  });
  expect(count(outboxDirectory)).toBe(1);
});
