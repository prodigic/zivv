import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveDetachedRecoveryIntentOutput } from "../../lib/ingestion/private-artifacts.js";
import {
  signThirdSelectedLoadResumeIntent,
  type ThirdSelectedLoadResumeGap,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js";
import {
  assertThirdSelectedLoadRetrySuccessorCurrent,
  signThirdSelectedLoadRetrySuccessor,
  verifyThirdSelectedLoadRetrySuccessor,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-retry-successor.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

const key = Buffer.alloc(32, 31);
const epoch = 1_700_000_000_000;
const admissionSha256 = sha256("third admission");
const hash = sha256("selected-load/" + admissionSha256);
const owner = [
  hash.slice(0, 8),
  hash.slice(8, 12),
  hash.slice(12, 16),
  hash.slice(16, 20),
  hash.slice(20, 32),
].join("-");
const gap: ThirdSelectedLoadResumeGap = {
  runId: sha256("run"),
  admissionSha256,
  executionBaselineSha256: sha256("baseline"),
  completedPrefixSha256: sha256("prefix"),
  journalSha256: sha256("journal"),
  inventorySha256: sha256("inventory"),
  ledgerRevision: sha256("ledger"),
  generation: 4,
  previousOwner: {
    scope: "prodigic/zivv/production",
    owner,
    fence: 12,
    expiresAtEpochMs: epoch,
  },
  backupSha256: sha256("backup"),
  backupSize: 53,
  reportSha256: sha256("report"),
};
const retryIntent = signThirdSelectedLoadResumeIntent(gap, epoch + 1, key);
const priorDeadline = epoch + 180001;
const started = priorDeadline + 1;
const evidence = {
  owner: {
    ...gap.previousOwner,
    fence: 13,
    expiresAtEpochMs: epoch + 100000,
  },
  observedJournalSha256: sha256("observed journal"),
  observedInventorySha256: sha256("observed inventory"),
};

describe("third selected load retry successor", () => {
  it("round trips canonical authenticated bytes bound to the exact parent and one next fence", () => {
    const bytes = signThirdSelectedLoadRetrySuccessor(
      retryIntent,
      evidence,
      started,
      key
    );
    expect(bytes.toString("utf8")).toBe(
      canonicalJson(JSON.parse(bytes.toString("utf8"))) + "\n"
    );
    expect(
      verifyThirdSelectedLoadRetrySuccessor(bytes, retryIntent, key)
    ).toMatchObject({
      runId: gap.runId,
      retryIntentSha256: sha256(retryIntent),
      observedJournalSha256: evidence.observedJournalSha256,
      observedInventorySha256: evidence.observedInventorySha256,
      previousOwner: evidence.owner,
      owner,
      fence: evidence.owner.fence + 1,
      startedAtEpochMs: started,
      deadlineEpochMs: started + 180000,
    });
    const otherParent = signThirdSelectedLoadResumeIntent(
      { ...gap, reportSha256: sha256("other report") },
      epoch + 1,
      key
    );
    expect(() =>
      verifyThirdSelectedLoadRetrySuccessor(bytes, otherParent, key)
    ).toThrow();
    expect(() =>
      verifyThirdSelectedLoadRetrySuccessor(
        bytes,
        retryIntent,
        Buffer.alloc(32, 32)
      )
    ).toThrow();
    expect(() =>
      verifyThirdSelectedLoadRetrySuccessor(
        Buffer.from(bytes.toString("utf8").trim()),
        retryIntent,
        key
      )
    ).toThrow();
    const tampered = JSON.parse(bytes.toString("utf8"));
    tampered.signature = "0".repeat(64);
    expect(() =>
      verifyThirdSelectedLoadRetrySuccessor(
        Buffer.from(canonicalJson(tampered) + "\n"),
        retryIntent,
        key
      )
    ).toThrow();
  });

  it("refuses an active owner and a retry before the parent deadline", () => {
    expect(() =>
      signThirdSelectedLoadRetrySuccessor(
        retryIntent,
        {
          ...evidence,
          owner: { ...evidence.owner, expiresAtEpochMs: started + 1 },
        },
        started,
        key
      )
    ).toThrow();
    expect(() =>
      signThirdSelectedLoadRetrySuccessor(
        retryIntent,
        evidence,
        priorDeadline - 1,
        key
      )
    ).toThrow();
    expect(() =>
      signThirdSelectedLoadRetrySuccessor(
        retryIntent,
        { ...evidence, owner: { ...evidence.owner, fence: 14 } },
        started,
        key
      )
    ).toThrow();
  });

  it("requires exact live evidence and a current successor for replay", () => {
    const bytes = signThirdSelectedLoadRetrySuccessor(
      retryIntent,
      evidence,
      started,
      key
    );
    const record = verifyThirdSelectedLoadRetrySuccessor(
      bytes,
      retryIntent,
      key
    );
    expect(() =>
      assertThirdSelectedLoadRetrySuccessorCurrent(record, evidence, started)
    ).not.toThrow();
    expect(() =>
      assertThirdSelectedLoadRetrySuccessorCurrent(
        record,
        {
          ...evidence,
          observedJournalSha256: sha256("changed journal"),
        },
        started
      )
    ).toThrow();
    expect(() =>
      assertThirdSelectedLoadRetrySuccessorCurrent(
        record,
        {
          ...evidence,
          observedInventorySha256: sha256("changed inventory"),
        },
        started
      )
    ).toThrow();
    expect(() =>
      assertThirdSelectedLoadRetrySuccessorCurrent(
        record,
        {
          ...evidence,
          owner: { ...evidence.owner, fence: evidence.owner.fence + 1 },
        },
        started
      )
    ).toThrow();
    expect(() =>
      assertThirdSelectedLoadRetrySuccessorCurrent(
        record,
        evidence,
        record.deadlineEpochMs + 1
      )
    ).toThrow();
  });
});

it("keeps the detached file and stage outside the retained tree", () => {
  const root = realpathSync(
    mkdtempSync(join(tmpdir(), "third-detached-output-"))
  );
  try {
    const retained = join(root, "retained-stage");
    mkdirSync(retained);
    const safe = join(root, "successor.json");
    expect(resolveDetachedRecoveryIntentOutput(retained, safe)).toEqual({
      target: safe,
      stage: safe + "-stage",
    });
    for (const requested of [
      join(retained, "successor.json"),
      join(root, "retained"),
    ])
      expect(() =>
        resolveDetachedRecoveryIntentOutput(retained, requested)
      ).toThrow("UNSAFE_RECOVERY_ADMISSION_OUTPUT");
    expect(readdirSync(root)).toEqual(["retained-stage"]);
    expect(readdirSync(retained)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
