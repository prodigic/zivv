import { expect, it } from "vitest";
import { selectedLoadBackupPath } from "../../lib/ingestion/recovery-gmail-selected-load-historical-predecessor.js";
import { rewindThirdSelectedLoadBackupAdoption } from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-tail.js";
import type { ThirdSelectedLoadBackupContinuationEvidence } from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-continuation.js";
import type { RecoveryRuntimeEntry } from "../../lib/ingestion/recovery-runtime.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

type FileEntry = Extract<RecoveryRuntimeEntry, { kind: "file" }>;
const file = (path: string, content: string): FileEntry => ({
  path,
  kind: "file",
  size: Buffer.byteLength(content),
  sha256: sha256(content),
});
const stagedPath = selectedLoadBackupPath + ".123.0123456789abcdef.tmp";
const inherited = file(selectedLoadBackupPath, "inherited snapshot");
const installed = file(selectedLoadBackupPath, "new snapshot");
const staged = { ...installed, path: stagedPath };
const before = file("checkout/a.txt", "before");
const after = file("checkout/z.txt", "after");
const original = [before, inherited, staged, after].sort((a, b) =>
  a.path.localeCompare(b.path)
);
const current = [before, installed, after].sort((a, b) =>
  a.path.localeCompare(b.path)
);
const evidence: ThirdSelectedLoadBackupContinuationEvidence = {
  runId: sha256("run"),
  gapSha256: sha256("gap"),
  resumeIntentSha256: null,
  successorSha256: null,
  observedJournalSha256: sha256("journal"),
  observedInventorySha256: sha256(canonicalJson(original)),
  backupState: "flushed",
  stagedBackupPath: stagedPath,
  snapshotSha256: installed.sha256,
  snapshotSize: installed.size,
  previousOwner: {
    scope: "prodigic/zivv/production",
    owner: "12345678-1234-1234-1234-123456789abc",
    fence: 3,
    expiresAtEpochMs: 1000,
  },
  priorDeadlineEpochMs: 1000,
};

it("reconstructs the exact signed flushed inventory while preserving unrelated files", () => {
  expect(
    rewindThirdSelectedLoadBackupAdoption(current, inherited, evidence)
  ).toEqual(original);
});

it("refuses altered inventory and invalid backup adoption evidence", () => {
  for (const entries of [
    [file("checkout/a.txt", "altered"), installed, after],
    [before, installed, after, file("checkout/extra.txt", "unexpected")],
    [before, file(selectedLoadBackupPath, "wrong snapshot"), after],
    [before, { ...installed, size: installed.size + 1 }, after],
    [before, installed, staged, after],
    [
      before,
      installed,
      file(selectedLoadBackupPath + ".unexpected", "extra"),
      after,
    ],
    [before, after],
    [before, installed, installed, after],
  ])
    expect(() =>
      rewindThirdSelectedLoadBackupAdoption(entries, inherited, evidence)
    ).toThrow();
  expect(() =>
    rewindThirdSelectedLoadBackupAdoption(current, inherited, {
      ...evidence,
      backupState: "installed",
      stagedBackupPath: null,
    })
  ).toThrow();
  expect(() =>
    rewindThirdSelectedLoadBackupAdoption(current, inherited, {
      ...evidence,
      stagedBackupPath: null,
    })
  ).toThrow();
  expect(() =>
    rewindThirdSelectedLoadBackupAdoption(
      current,
      { ...inherited, path: "checkout/wrong" },
      evidence
    )
  ).toThrow();
  expect(() =>
    rewindThirdSelectedLoadBackupAdoption(current, inherited, {
      ...evidence,
      observedInventorySha256: sha256("other"),
    })
  ).toThrow();
});
