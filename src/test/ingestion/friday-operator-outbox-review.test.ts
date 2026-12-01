import { generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { FridayNoticeOutbox } from "../../lib/ingestion/friday-notice-outbox.js";
import {
  initializeOperatorFridayNoticeOutbox,
  listOperatorFridayNotices,
} from "../../lib/ingestion/friday-operator-stage-notices.js";

const prefix = "zivv-outbox-review-";
const roots: string[] = [];
const editionId = "2026-10-30",
  due = Date.parse("2026-10-31T01:00:00Z");
function fixture() {
  const root = resolve(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  initializeOperatorFridayNoticeOutbox(root);
  const db = new DatabaseSync(join(root, "friday-notices.sqlite"));
  const outbox = new FridayNoticeOutbox(db);
  const missing = (edition: string, at: number) =>
    outbox.record({
      editionId: edition,
      nowEpochMs: at,
      maxEvidenceAgeMs: 0,
      evidence: {
        kind: "mailbox-scan",
        status: "absent",
        scannedThroughEpochMs: at,
      },
    })!;
  const missed = (at: number) =>
    outbox.record({
      editionId,
      nowEpochMs: at,
      maxEvidenceAgeMs: 0,
      evidence: {
        kind: "independent-watchdog",
        status: "not-started",
        expectedStartEpochMs: at,
        observedAtEpochMs: at,
      },
    })!;
  const pending = missing(editionId, due),
    held = missed(due + 1),
    sent = missed(due + 2);
  const claim = outbox.claim(held.notice.key)!;
  const sentClaim = outbox.claim(sent.notice.key)!;
  outbox.confirmSent(sent.notice.key, sentClaim.attemptId!, "a".repeat(64));
  const other = missing("2026-11-06", Date.parse("2026-11-07T02:00:00Z"));
  db.close();
  return { root, pending, held, sent, claim, other };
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

it("lists only unresolved exact-edition records in cursor order without private delivery state", () => {
  const f = fixture();
  const input = { outboxDirectory: f.root, editionId, afterKey: "" };
  const expected = [
    {
      noticeKey: f.pending.notice.key,
      kind: "missing-source",
      status: "pending",
    },
    {
      noticeKey: f.held.notice.key,
      kind: "missed-start",
      status: "delivery-unknown",
    },
  ].sort((a, b) => (a.noticeKey < b.noticeKey ? -1 : 1));
  const result = listOperatorFridayNotices(input);
  expect(result).toEqual({ editionId, notices: expected, nextAfterKey: null });
  expect(
    listOperatorFridayNotices({ ...input, afterKey: expected[0]!.noticeKey })
  ).toEqual({ editionId, notices: [expected[1]], nextAfterKey: null });
  expect(
    listOperatorFridayNotices({ ...input, afterKey: expected[1]!.noticeKey })
  ).toEqual({ editionId, notices: [], nextAfterKey: null });
  for (const secret of [
    f.root,
    f.claim.attemptId!,
    "a".repeat(64),
    f.sent.notice.key,
    f.other.notice.key,
  ])
    expect(JSON.stringify(result)).not.toContain(secret);
});

it("returns the same redacted list through stdin CLI and refuses a missing outbox", () => {
  const f = fixture();
  const input = { outboxDirectory: f.root, editionId, afterKey: "" };
  const script = resolve("scripts/friday-notices.js");
  const run = (value: object) =>
    spawnSync(process.execPath, [script, "list-unresolved"], {
      input: JSON.stringify(value),
      encoding: "utf8",
      windowsHide: true,
      timeout: 30000,
    });
  const result = run(input);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual(listOperatorFridayNotices(input));
  expect(result.stderr).toBe("");
  expect(result.stdout).not.toContain(f.root);
  expect(result.stdout).not.toContain(f.claim.attemptId!);
  const missing = run({ ...input, outboxDirectory: join(f.root, "missing") });
  expect(missing.status).not.toBe(0);
  expect(missing.stdout).toBe("");
});

it("keeps review read-only across the bounded page boundary", () => {
  const f = fixture();
  const path = join(f.root, "friday-notices.sqlite");
  const db = new DatabaseSync(path);
  try {
    const outbox = new FridayNoticeOutbox(db);
    for (let i = 3; i <= 102; i++) {
      const at = due + i;
      outbox.record({
        editionId,
        nowEpochMs: at,
        maxEvidenceAgeMs: 0,
        evidence: {
          kind: "independent-watchdog",
          status: "not-started",
          expectedStartEpochMs: at,
          observedAtEpochMs: at,
        },
      });
    }
  } finally {
    db.close();
  }
  const before = readFileSync(path);
  const input = { outboxDirectory: f.root, editionId, afterKey: "" };
  const first = listOperatorFridayNotices(input);
  expect(first.notices).toHaveLength(100);
  expect(first.nextAfterKey).toBe(first.notices.at(-1)!.noticeKey);
  const second = listOperatorFridayNotices({
    ...input,
    afterKey: first.nextAfterKey!,
  });
  expect(second.notices).toHaveLength(2);
  expect(second.nextAfterKey).toBeNull();
  expect(
    new Set(
      [...first.notices, ...second.notices].map(({ noticeKey }) => noticeKey)
    ).size
  ).toBe(102);
  expect(() =>
    listOperatorFridayNotices({ ...input, afterKey: f.other.notice.key })
  ).toThrow("FRIDAY_OPERATOR_NOTICE_UNVERIFIED");
  expect(readFileSync(path)).toEqual(before);
});

it("carries the exact signed observer report through queueing and private review", () => {
  const root = resolve(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  initializeOperatorFridayNoticeOutbox(root);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const time = "Date.now = () => " + due + ";";
  const withPreload = (javascript: string) =>
    "data:text/javascript," + encodeURIComponent(time + javascript);
  const registry = {
    kind: "zivv-friday-start-registry-observation",
    version: 1,
    editionId,
    expectedStartEpochMs: due,
    status: "not-started",
    coveredThroughEpochMs: due,
  };
  const run = (
    script: string,
    args: string[],
    input: object,
    prelude: string
  ) =>
    spawnSync(
      process.execPath,
      ["--import", withPreload(prelude), script, ...args],
      {
        input: JSON.stringify(input),
        encoding: "utf8",
        windowsHide: true,
        timeout: 10_000,
      }
    );
  const observer = run(
    "scripts/observe-friday-start.js",
    [],
    {
      editionId,
      expectedStartEpochMs: due,
      endpoint: "https://watchdog.example.invalid/starts",
      accessToken: "synthetic-adapter-token",
      signerPkcs8Base64: privateKey
        .export({ format: "der", type: "pkcs8" })
        .toString("base64"),
    },
    "globalThis.fetch = async () => Response.json(" +
      JSON.stringify(registry) +
      ");"
  );
  expect(observer.status).toBe(0);
  expect(observer.stderr).toBe("");
  const request = {
    outboxDirectory: root,
    editionId,
    expectedStartEpochMs: due,
    maxEvidenceAgeMs: 0,
    publicKeySpkiBase64: publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64"),
    observationBase64: Buffer.from(observer.stdout).toString("base64"),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const queued = run(
      "scripts/friday-notices.js",
      ["record-watchdog"],
      request,
      ""
    );
    expect(queued.status).toBe(0);
    expect(JSON.parse(queued.stdout)).toMatchObject({
      editionId,
      status: "queued",
    });
  }
  const listed = run(
    "scripts/friday-notices.js",
    ["list-unresolved"],
    { outboxDirectory: root, editionId, afterKey: "" },
    ""
  );
  expect(listed.status).toBe(0);
  expect(JSON.parse(listed.stdout)).toEqual({
    editionId,
    notices: [
      {
        noticeKey: ["friday", editionId, "missed-start", due].join("/"),
        kind: "missed-start",
        status: "pending",
      },
    ],
    nextAfterKey: null,
  });
});
