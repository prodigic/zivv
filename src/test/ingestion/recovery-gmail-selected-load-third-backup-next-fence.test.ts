import { describe, expect, it } from "vitest";
import {
  signThirdSelectedLoadBackupContinuation,
  verifyThirdSelectedLoadBackupContinuation,
  type ThirdSelectedLoadBackupContinuationEvidence,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-continuation.js";
import {
  signThirdSelectedLoadBackupNextFence,
  verifyThirdSelectedLoadBackupNextFence,
  assertThirdSelectedLoadBackupNextFenceCurrent,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-next-fence.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

const key = Buffer.alloc(32, 19);
const epoch = 1_700_000_000_000;
const predecessorEvidence: ThirdSelectedLoadBackupContinuationEvidence = {
  runId: sha256("run"),
  gapSha256: sha256("gap"),
  resumeIntentSha256: null,
  successorSha256: null,
  observedJournalSha256: sha256("prior journal"),
  observedInventorySha256: sha256("prior inventory"),
  backupState: "installed",
  stagedBackupPath: null,
  snapshotSha256: sha256("snapshot"),
  snapshotSize: 321,
  previousOwner: {
    scope: "prodigic/zivv/production",
    owner: "12345678-1234-1234-1234-123456789abc",
    fence: 12,
    expiresAtEpochMs: epoch,
  },
  priorDeadlineEpochMs: epoch + 1000,
};
const predecessor = signThirdSelectedLoadBackupContinuation(
  predecessorEvidence,
  epoch + 1001,
  key
);
const prior = verifyThirdSelectedLoadBackupContinuation(predecessor, key);
const evidence = {
  observedJournalSha256: sha256("acquired journal"),
  observedInventorySha256: sha256("acquired inventory"),
  previousOwner: {
    scope: prior.evidence.previousOwner.scope,
    owner: prior.owner,
    fence: prior.fence,
    expiresAtEpochMs: prior.deadlineEpochMs - 1,
  },
};

describe("third backup next fence", () => {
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
      const bytes = signThirdSelectedLoadBackupNextFence(
        observed,
        predecessor,
        prior.deadlineEpochMs,
        key
      );
      expect(bytes.toString("utf8")).toBe(
        canonicalJson(JSON.parse(bytes.toString("utf8"))) + "\n"
      );
      const record = verifyThirdSelectedLoadBackupNextFence(
        bytes,
        predecessor,
        key
      );
      expect(record).toEqual({
        runId: predecessorEvidence.runId,
        continuationSha256: sha256(predecessor),
        evidence: observed,
        owner: prior.owner,
        fence: prior.fence + 1,
        startedAtEpochMs: prior.deadlineEpochMs,
        deadlineEpochMs: prior.deadlineEpochMs + 180000,
      });
      expect(() =>
        assertThirdSelectedLoadBackupNextFenceCurrent(
          record,
          observed,
          prior.deadlineEpochMs
        )
      ).not.toThrow();
      expect(() =>
        assertThirdSelectedLoadBackupNextFenceCurrent(
          record,
          observed,
          prior.deadlineEpochMs + 1
        )
      ).not.toThrow();
    }
  );

  it("requires the exact predecessor owner and fence and both time gates", () => {
    const sign = (input: typeof evidence, now = prior.deadlineEpochMs) =>
      signThirdSelectedLoadBackupNextFence(input, predecessor, now, key);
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
    const bytes = signThirdSelectedLoadBackupNextFence(
      evidence,
      predecessor,
      prior.deadlineEpochMs,
      key
    );
    const alternate = signThirdSelectedLoadBackupContinuation(
      { ...predecessorEvidence, gapSha256: sha256("another gap") },
      epoch + 1001,
      key
    );
    expect(() =>
      verifyThirdSelectedLoadBackupNextFence(bytes, alternate, key)
    ).toThrow();
    expect(() =>
      verifyThirdSelectedLoadBackupNextFence(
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
        verifyThirdSelectedLoadBackupNextFence(bad, predecessor, key)
      ).toThrow();
    expect(() =>
      signThirdSelectedLoadBackupNextFence(
        evidence,
        Buffer.from("wrong parent"),
        prior.deadlineEpochMs,
        key
      )
    ).toThrow();
  });

  it("requires unchanged live evidence and a current signed interval on replay", () => {
    const bytes = signThirdSelectedLoadBackupNextFence(
      evidence,
      predecessor,
      prior.deadlineEpochMs,
      key
    );
    const record = verifyThirdSelectedLoadBackupNextFence(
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
        assertThirdSelectedLoadBackupNextFenceCurrent(
          record,
          changed,
          record.startedAtEpochMs
        )
      ).toThrow();
    expect(() =>
      assertThirdSelectedLoadBackupNextFenceCurrent(
        record,
        evidence,
        record.startedAtEpochMs - 1
      )
    ).toThrow();
    expect(() =>
      assertThirdSelectedLoadBackupNextFenceCurrent(
        record,
        evidence,
        record.deadlineEpochMs
      )
    ).toThrow();
  });
});
