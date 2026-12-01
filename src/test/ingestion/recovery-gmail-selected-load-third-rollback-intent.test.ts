import { expect, it } from "vitest";
import {
  signThirdSelectedLoadResumeIntent,
  verifyThirdSelectedLoadResumeIntent,
  signThirdSelectedLoadRollbackIntent,
  verifyThirdSelectedLoadRollbackIntent,
  thirdSelectedLoadRollbackGap,
  type ThirdSelectedLoadRollbackGap,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

const key = Buffer.alloc(32, 31);
const epoch = 1_700_000_000_000;
const admissionSha256 = sha256("admission");
const hash = sha256("selected-load/" + admissionSha256);
const owner = [
  hash.slice(0, 8),
  hash.slice(8, 12),
  hash.slice(12, 16),
  hash.slice(16, 20),
  hash.slice(20, 32),
].join("-");
const gap: ThirdSelectedLoadRollbackGap = {
  runId: sha256("run"),
  admissionSha256,
  executionBaselineSha256: sha256("baseline"),
  completedPrefixSha256: sha256("prefix"),
  journalSha256: sha256("journal"),
  inventorySha256: sha256("inventory"),
  ledgerRevision: sha256("ledger"),
  generation: 3,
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

it("signs canonical rollback bytes for the immediate next fence", () => {
  const bytes = signThirdSelectedLoadRollbackIntent(gap, epoch + 1, key);
  expect(bytes.toString("utf8")).toBe(
    canonicalJson(JSON.parse(bytes.toString("utf8"))) + "\n"
  );
  const intent = verifyThirdSelectedLoadRollbackIntent(bytes, key);
  expect(intent).toEqual({
    ...gap,
    owner,
    fence: 13,
    startedAtEpochMs: epoch + 1,
    deadlineEpochMs: epoch + 180001,
  });
  expect(thirdSelectedLoadRollbackGap(intent)).toEqual(gap);
  expect(() => signThirdSelectedLoadRollbackIntent(gap, epoch, key)).toThrow();
  expect(() =>
    signThirdSelectedLoadRollbackIntent(
      {
        ...gap,
        previousOwner: { ...gap.previousOwner, fence: Number.MAX_SAFE_INTEGER },
      },
      epoch + 1,
      key
    )
  ).toThrow();
});

it("separates generation and signing domains and rejects tampering", () => {
  const rollback = signThirdSelectedLoadRollbackIntent(gap, epoch + 1, key);
  const resume = signThirdSelectedLoadResumeIntent(
    { ...gap, generation: 4 },
    epoch + 1,
    key
  );
  expect(() => verifyThirdSelectedLoadResumeIntent(rollback, key)).toThrow();
  expect(() => verifyThirdSelectedLoadRollbackIntent(resume, key)).toThrow();
  expect(() =>
    signThirdSelectedLoadRollbackIntent(
      { ...gap, generation: 4 } as unknown as ThirdSelectedLoadRollbackGap,
      epoch + 1,
      key
    )
  ).toThrow();
  expect(() =>
    verifyThirdSelectedLoadRollbackIntent(rollback, Buffer.alloc(32, 32))
  ).toThrow();
  const changed = JSON.parse(rollback.toString("utf8"));
  changed.intent.fence++;
  expect(() =>
    verifyThirdSelectedLoadRollbackIntent(
      Buffer.from(canonicalJson(changed) + "\n"),
      key
    )
  ).toThrow();
  expect(() =>
    verifyThirdSelectedLoadRollbackIntent(
      Buffer.from(rollback.toString("utf8").trim()),
      key
    )
  ).toThrow();
});
