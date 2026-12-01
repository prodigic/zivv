import { expect, it } from "vitest";
import {
  signThirdSelectedLoadRollbackIntent,
  type ThirdSelectedLoadRollbackGap,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js";
import {
  signThirdSelectedLoadRollbackNextFence,
  verifyThirdSelectedLoadRollbackNextFence,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-rollback-next-fence.js";
import {
  signThirdSelectedLoadCommittedRollbackContinuation as sign,
  verifyThirdSelectedLoadCommittedRollbackContinuation as verify,
  assertThirdSelectedLoadCommittedRollbackContinuationCurrent as current,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-committed-rollback-continuation.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

const key = Buffer.alloc(32, 19),
  epoch = 1_700_000_000_000;
const admissionSha256 = sha256("admission"),
  hash = sha256("selected-load/" + admissionSha256);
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
  backupSha256: sha256("backup"),
  backupSize: 10,
  reportSha256: sha256("report"),
  previousOwner: {
    scope: "prodigic/zivv/production",
    owner,
    fence: 12,
    expiresAtEpochMs: epoch,
  },
};
const rollback = signThirdSelectedLoadRollbackIntent(gap, epoch + 1, key);
const next = signThirdSelectedLoadRollbackNextFence(
  {
    observedJournalSha256: sha256("acquired"),
    observedInventorySha256: sha256("files"),
    previousOwner: {
      ...gap.previousOwner,
      fence: 13,
      expiresAtEpochMs: epoch + 100000,
    },
  },
  rollback,
  epoch + 180001,
  key
);
const successor = verifyThirdSelectedLoadRollbackNextFence(next, rollback, key);

it.each([false, true])(
  "binds canonical committed evidence to parent chain (next=%s)",
  (useNext) => {
    const latest = useNext
      ? successor
      : {
          owner,
          fence: 13,
          startedAtEpochMs: epoch + 1,
          deadlineEpochMs: epoch + 180001,
        };
    const evidence = {
      ledgerRevision: sha256("committed ledger"),
      committedAtEpochMs: latest.startedAtEpochMs,
      observedJournalSha256: sha256("journal"),
      observedInventorySha256: sha256("inventory"),
      previousOwner: {
        scope: gap.previousOwner.scope,
        owner,
        fence: latest.fence,
        expiresAtEpochMs: latest.deadlineEpochMs - 1,
      },
    };
    const bytes = sign(
      evidence,
      rollback,
      useNext ? next : undefined,
      latest.deadlineEpochMs,
      key
    );
    expect(bytes.toString("utf8")).toBe(
      canonicalJson(JSON.parse(bytes.toString("utf8"))) + "\n"
    );
    const result = verify(bytes, rollback, useNext ? next : undefined, key);
    expect(result).toMatchObject({
      runId: gap.runId,
      rollbackSha256: sha256(rollback),
      nextFenceSha256: useNext ? sha256(next) : null,
      evidence,
      owner,
      fence: latest.fence + 1,
      startedAtEpochMs: latest.deadlineEpochMs,
      deadlineEpochMs: latest.deadlineEpochMs + 180000,
    });
    expect(() =>
      current(result, evidence, result.startedAtEpochMs)
    ).not.toThrow();
    expect(() =>
      current(
        result,
        { ...evidence, observedJournalSha256: sha256("changed") },
        result.startedAtEpochMs
      )
    ).toThrow();
    expect(() =>
      current(
        result,
        { ...evidence, observedInventorySha256: sha256("changed") },
        result.startedAtEpochMs
      )
    ).toThrow();
    expect(() => current(result, evidence, result.deadlineEpochMs)).toThrow();
    expect(() =>
      verify(bytes, rollback, useNext ? undefined : next, key)
    ).toThrow();
    expect(() =>
      verify(
        Buffer.from(bytes.toString("utf8").trim()),
        rollback,
        useNext ? next : undefined,
        key
      )
    ).toThrow();
    expect(() =>
      verify(bytes, rollback, useNext ? next : undefined, Buffer.alloc(32, 20))
    ).toThrow();
    const tampered = JSON.parse(bytes.toString("utf8"));
    tampered.intent.fence++;
    expect(() =>
      verify(
        Buffer.from(canonicalJson(tampered) + "\n"),
        rollback,
        useNext ? next : undefined,
        key
      )
    ).toThrow();
    for (const previousOwner of [
      {
        ...evidence.previousOwner,
        owner: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      },
      { ...evidence.previousOwner, fence: latest.fence + 1 },
      { ...evidence.previousOwner, expiresAtEpochMs: 0 },
      {
        ...evidence.previousOwner,
        expiresAtEpochMs: latest.deadlineEpochMs + 1,
      },
    ])
      expect(() =>
        sign(
          { ...evidence, previousOwner },
          rollback,
          useNext ? next : undefined,
          latest.deadlineEpochMs,
          key
        )
      ).toThrow();
    expect(() =>
      sign(
        { ...evidence, committedAtEpochMs: latest.startedAtEpochMs - 1 },
        rollback,
        useNext ? next : undefined,
        latest.deadlineEpochMs,
        key
      )
    ).toThrow();
    expect(() =>
      sign(
        {
          ...evidence,
          committedAtEpochMs: evidence.previousOwner.expiresAtEpochMs,
        },
        rollback,
        useNext ? next : undefined,
        latest.deadlineEpochMs,
        key
      )
    ).toThrow();
    expect(() =>
      sign(
        evidence,
        rollback,
        useNext ? next : undefined,
        latest.deadlineEpochMs - 1,
        key
      )
    ).toThrow();
  }
);
