import { describe, expect, it } from "vitest";
import {
  assertThirdSelectedLoadBackupContinuationCurrent,
  signThirdSelectedLoadBackupContinuation,
  verifyThirdSelectedLoadBackupContinuation,
  type ThirdSelectedLoadBackupContinuationEvidence,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-continuation.js";
import { selectedLoadBackupPath } from "../../lib/ingestion/recovery-gmail-selected-load-historical-predecessor.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

const key = Buffer.alloc(32, 17);
const epoch = 1_700_000_000_000;
const evidence: ThirdSelectedLoadBackupContinuationEvidence = {
  runId: sha256("run"),
  gapSha256: sha256("gap"),
  resumeIntentSha256: sha256("resume intent"),
  successorSha256: sha256("successor"),
  observedJournalSha256: sha256("journal"),
  observedInventorySha256: sha256("inventory"),
  backupState: "flushed",
  stagedBackupPath: selectedLoadBackupPath + ".73.0123456789abcdef.tmp",
  snapshotSha256: sha256("snapshot"),
  snapshotSize: 123,
  previousOwner: {
    scope: "prodigic/zivv/production",
    owner: "12345678-1234-1234-1234-123456789abc",
    fence: 14,
    expiresAtEpochMs: epoch,
  },
  priorDeadlineEpochMs: epoch + 1000,
};
const started = epoch + 1001;

describe("third backup continuation", () => {
  it.each(["flushed", "installed"] as const)(
    "round trips canonical signed evidence for %s with one next fence",
    (backupState) => {
      const current = {
        ...evidence,
        backupState,
        stagedBackupPath:
          backupState === "flushed" ? evidence.stagedBackupPath : null,
      };
      const bytes = signThirdSelectedLoadBackupContinuation(
        current,
        started,
        key
      );
      expect(bytes.toString("utf8")).toBe(
        canonicalJson(JSON.parse(bytes.toString("utf8"))) + "\n"
      );
      expect(verifyThirdSelectedLoadBackupContinuation(bytes, key)).toEqual({
        evidence: current,
        owner: current.previousOwner.owner,
        fence: current.previousOwner.fence + 1,
        startedAtEpochMs: started,
        deadlineEpochMs: started + 180000,
      });
    }
  );

  it("rejects tampered or noncanonical bytes and the wrong key", () => {
    const bytes = signThirdSelectedLoadBackupContinuation(
      evidence,
      started,
      key
    );
    const modified = JSON.parse(bytes.toString("utf8"));
    modified.signature = "0".repeat(64);
    for (const bad of [
      Buffer.from(canonicalJson(modified) + "\n"),
      Buffer.from(bytes.toString("utf8").trim()),
      Buffer.concat([bytes, Buffer.from(" ")]),
      Buffer.from("not json"),
    ])
      expect(() =>
        verifyThirdSelectedLoadBackupContinuation(bad, key)
      ).toThrow();
    expect(() =>
      verifyThirdSelectedLoadBackupContinuation(bytes, Buffer.alloc(32, 18))
    ).toThrow();
  });

  it("requires valid scope and fence, parent linkage and both expiry conditions", () => {
    for (const bad of [
      {
        ...evidence,
        previousOwner: { ...evidence.previousOwner, scope: "preview" },
      },
      { ...evidence, previousOwner: { ...evidence.previousOwner, fence: 0 } },
      {
        ...evidence,
        previousOwner: {
          ...evidence.previousOwner,
          fence: Number.MAX_SAFE_INTEGER,
        },
      },
      { ...evidence, resumeIntentSha256: null },
      {
        ...evidence,
        previousOwner: { ...evidence.previousOwner, expiresAtEpochMs: started },
      },
    ])
      expect(() =>
        signThirdSelectedLoadBackupContinuation(bad, started, key)
      ).toThrow();
    expect(() =>
      signThirdSelectedLoadBackupContinuation(evidence, epoch + 999, key)
    ).toThrow();
  });

  it("binds a flushed candidate by its exact confined relative path", () => {
    for (const invalid of [
      { ...evidence, stagedBackupPath: null },
      { ...evidence, stagedBackupPath: selectedLoadBackupPath + ".tmp" },
      { ...evidence, stagedBackupPath: "../" + evidence.stagedBackupPath },
      { ...evidence, backupState: "installed" as const },
    ])
      expect(() =>
        signThirdSelectedLoadBackupContinuation(invalid, started, key)
      ).toThrow();
  });

  it("allows only repeated exact live evidence within the signed deadline", () => {
    const bytes = signThirdSelectedLoadBackupContinuation(
      evidence,
      started,
      key
    );
    const record = verifyThirdSelectedLoadBackupContinuation(bytes, key);
    expect(() =>
      assertThirdSelectedLoadBackupContinuationCurrent(
        record,
        evidence,
        started
      )
    ).not.toThrow();
    expect(() =>
      assertThirdSelectedLoadBackupContinuationCurrent(
        record,
        evidence,
        started + 1
      )
    ).not.toThrow();
    for (const changed of [
      { ...evidence, observedJournalSha256: sha256("changed journal") },
      { ...evidence, observedInventorySha256: sha256("changed inventory") },
      { ...evidence, snapshotSha256: sha256("changed snapshot") },
      { ...evidence, snapshotSize: evidence.snapshotSize + 1 },
      {
        ...evidence,
        stagedBackupPath: selectedLoadBackupPath + ".74.0123456789abcdef.tmp",
      },
      { ...evidence, backupState: "installed" as const },
      {
        ...evidence,
        previousOwner: {
          ...evidence.previousOwner,
          fence: evidence.previousOwner.fence + 1,
        },
      },
      { ...evidence, priorDeadlineEpochMs: evidence.priorDeadlineEpochMs + 1 },
      { ...evidence, successorSha256: null },
    ])
      expect(() =>
        assertThirdSelectedLoadBackupContinuationCurrent(
          record,
          changed,
          started
        )
      ).toThrow();
    expect(() =>
      assertThirdSelectedLoadBackupContinuationCurrent(
        record,
        evidence,
        started - 1
      )
    ).toThrow();
    expect(() =>
      assertThirdSelectedLoadBackupContinuationCurrent(
        record,
        evidence,
        record.deadlineEpochMs
      )
    ).toThrow();
  });
});
