import { describe, expect, it } from "vitest";
import {
  signThirdSelectedLoadRollbackIntent,
  verifyThirdSelectedLoadRollbackIntent,
  type ThirdSelectedLoadRollbackGap,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js";
import {
  signThirdSelectedLoadRollbackNextFence,
  verifyThirdSelectedLoadRollbackNextFence,
  assertThirdSelectedLoadRollbackNextFenceCurrent,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-rollback-next-fence.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

const key = Buffer.alloc(32, 19);
const epoch = 1_700_000_000_000;
const admissionSha256 = sha256("admission");
const ownerHash = sha256("selected-load/" + admissionSha256);
const owner = [
  ownerHash.slice(0, 8),
  ownerHash.slice(8, 12),
  ownerHash.slice(12, 16),
  ownerHash.slice(16, 20),
  ownerHash.slice(20, 32),
].join("-");
const predecessorEvidence: ThirdSelectedLoadRollbackGap = {
  runId: sha256("run"),
  admissionSha256,
  executionBaselineSha256: sha256("baseline"),
  completedPrefixSha256: sha256("prefix"),
  journalSha256: sha256("prior journal"),
  inventorySha256: sha256("prior inventory"),
  ledgerRevision: sha256("ledger"),
  generation: 3,
  backupSha256: sha256("backup"),
  backupSize: 321,
  reportSha256: sha256("report"),
  previousOwner: {
    scope: "prodigic/zivv/production",
    owner,
    fence: 12,
    expiresAtEpochMs: epoch,
  },
};
const predecessor = signThirdSelectedLoadRollbackIntent(
  predecessorEvidence,
  epoch + 1001,
  key
);
const prior = verifyThirdSelectedLoadRollbackIntent(predecessor, key);
const evidence = {
  observedJournalSha256: sha256("acquired journal"),
  observedInventorySha256: sha256("acquired inventory"),
  previousOwner: {
    scope: prior.previousOwner.scope,
    owner: prior.owner,
    fence: prior.fence,
    expiresAtEpochMs: prior.deadlineEpochMs - 1,
  },
};

describe("third rollback next fence", () => {
  it.each(["expired", "released"] as const)(
    "authenticates exact %s evidence and one next fence",
    (state) => {
      const observed = {
        ...evidence,
        previousOwner: {
          ...evidence.previousOwner,
          expiresAtEpochMs:
            state === "released" ? 0 : evidence.previousOwner.expiresAtEpochMs,
        },
      };
      const bytes = signThirdSelectedLoadRollbackNextFence(
        observed,
        predecessor,
        prior.deadlineEpochMs,
        key
      );
      expect(bytes.toString("utf8")).toBe(
        canonicalJson(JSON.parse(bytes.toString("utf8"))) + "\n"
      );
      const record = verifyThirdSelectedLoadRollbackNextFence(
        bytes,
        predecessor,
        key
      );
      expect(record).toEqual({
        runId: predecessorEvidence.runId,
        rollbackSha256: sha256(predecessor),
        evidence: observed,
        owner: prior.owner,
        fence: prior.fence + 1,
        startedAtEpochMs: prior.deadlineEpochMs,
        deadlineEpochMs: prior.deadlineEpochMs + 180000,
      });
      expect(() =>
        assertThirdSelectedLoadRollbackNextFenceCurrent(
          record,
          observed,
          prior.deadlineEpochMs
        )
      ).not.toThrow();
      expect(() =>
        assertThirdSelectedLoadRollbackNextFenceCurrent(
          record,
          observed,
          prior.deadlineEpochMs + 1
        )
      ).not.toThrow();
    }
  );

  it("requires the exact predecessor owner and fence and both time gates", () => {
    const sign = (input: typeof evidence, now = prior.deadlineEpochMs) =>
      signThirdSelectedLoadRollbackNextFence(input, predecessor, now, key);
    for (const previousOwner of [
      {
        ...evidence.previousOwner,
        owner: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      },
      { ...evidence.previousOwner, scope: "preview" },
      { ...evidence.previousOwner, fence: prior.fence + 1 },
      {
        ...evidence.previousOwner,
        expiresAtEpochMs: prior.startedAtEpochMs - 1,
      },
      {
        ...evidence.previousOwner,
        expiresAtEpochMs: prior.deadlineEpochMs + 1,
      },
      { ...evidence.previousOwner, expiresAtEpochMs: prior.deadlineEpochMs },
    ])
      expect(() => sign({ ...evidence, previousOwner })).toThrow();
    expect(() => sign(evidence, prior.deadlineEpochMs - 1)).toThrow();
    for (const bad of ["", "A".repeat(64), "f".repeat(63)]) {
      expect(() => sign({ ...evidence, observedJournalSha256: bad })).toThrow();
      expect(() =>
        sign({ ...evidence, observedInventorySha256: bad })
      ).toThrow();
    }
  });

  it("binds canonical authenticated bytes to the exact predecessor", () => {
    const bytes = signThirdSelectedLoadRollbackNextFence(
      evidence,
      predecessor,
      prior.deadlineEpochMs,
      key
    );
    const alternate = signThirdSelectedLoadRollbackIntent(
      { ...predecessorEvidence, reportSha256: sha256("another report") },
      epoch + 1001,
      key
    );
    expect(() =>
      verifyThirdSelectedLoadRollbackNextFence(bytes, alternate, key)
    ).toThrow();
    expect(() =>
      verifyThirdSelectedLoadRollbackNextFence(
        bytes,
        predecessor,
        Buffer.alloc(32, 20)
      )
    ).toThrow();
    const tampered = JSON.parse(bytes.toString("utf8"));
    tampered.signature = "0".repeat(64);
    for (const bad of [
      Buffer.from(canonicalJson(tampered) + "\n"),
      Buffer.from(bytes.toString("utf8").trim()),
      Buffer.concat([bytes, Buffer.from(" ")]),
    ])
      expect(() =>
        verifyThirdSelectedLoadRollbackNextFence(bad, predecessor, key)
      ).toThrow();
    expect(() =>
      signThirdSelectedLoadRollbackNextFence(
        evidence,
        Buffer.from("wrong parent"),
        prior.deadlineEpochMs,
        key
      )
    ).toThrow();
  });

  it("requires unchanged live evidence and a current signed interval on replay", () => {
    const bytes = signThirdSelectedLoadRollbackNextFence(
      evidence,
      predecessor,
      prior.deadlineEpochMs,
      key
    );
    const record = verifyThirdSelectedLoadRollbackNextFence(
      bytes,
      predecessor,
      key
    );
    for (const changed of [
      { ...evidence, observedJournalSha256: sha256("changed journal") },
      { ...evidence, observedInventorySha256: sha256("changed inventory") },
      {
        ...evidence,
        previousOwner: {
          ...evidence.previousOwner,
          fence: evidence.previousOwner.fence + 1,
        },
      },
      {
        ...evidence,
        previousOwner: { ...evidence.previousOwner, expiresAtEpochMs: 0 },
      },
    ])
      expect(() =>
        assertThirdSelectedLoadRollbackNextFenceCurrent(
          record,
          changed,
          record.startedAtEpochMs
        )
      ).toThrow();
    expect(() =>
      assertThirdSelectedLoadRollbackNextFenceCurrent(
        record,
        evidence,
        record.startedAtEpochMs - 1
      )
    ).toThrow();
    expect(() =>
      assertThirdSelectedLoadRollbackNextFenceCurrent(
        record,
        evidence,
        record.deadlineEpochMs
      )
    ).toThrow();
  });
});
