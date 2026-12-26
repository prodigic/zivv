import type { EventId } from "../../types/events.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import type { IngestionBatch, IngestionLedger } from "../../types/ingestion.js";
import { loadLedger, reconcileCandidates, saveLedgerAtomic } from "./ledger.js";
import {
  canonicalJson,
  ledgerDigest,
  readCanonicalSqliteLedgerReadOnly,
  withCanonicalStoreTransaction,
} from "./sqlite-store.js";
import { readGuardedWeeklyCatalogLease } from "./weekly-run-journal.js";
import { projectLedgerLocation } from "./store-location.js";
import {
  assertOperatorNotQuarantined,
  resolvePrivateCandidateDirectory,
} from "./private-artifacts.js";
import {
  synchronizeEncryptedSnapshot,
  writeDurableFile,
} from "./encrypted-backup.js";

export interface SteveWebAdmission {
  schemaVersion: 1;
  kind: "steve-web-additions-only";
  sourceUrl: string;
  sourceDate: string;
  releaseDate: string;
  sourceSha256: string;
  batchSha256: string;
  sourceId: string;
  expectedGeneration: number;
  expectedLedgerRevision: string;
  expectedPublishedCutoffEpochMs: number;
  eventIds: EventId[];
}
const hash = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
const bad = (): never => {
  throw Error("STEVE_WEB_ADMISSION_REFUSED");
};
/** Verify explicitly reviewed web bytes without manufacturing Gmail evidence. */
export function verifySteveWebAdmission(
  source: Buffer,
  batchBytes: Buffer,
  decision: SteveWebAdmission
): IngestionBatch {
  if (
    !decision ||
    typeof decision !== "object" ||
    Array.isArray(decision) ||
    canonicalJson(Object.keys(decision).sort()) !==
      canonicalJson(
        [
          "schemaVersion",
          "kind",
          "sourceUrl",
          "sourceDate",
          "releaseDate",
          "sourceSha256",
          "batchSha256",
          "sourceId",
          "expectedGeneration",
          "expectedLedgerRevision",
          "expectedPublishedCutoffEpochMs",
          "eventIds",
        ].sort()
      )
  )
    return bad();
  if (
    source.length > 2 * 1024 * 1024 ||
    batchBytes.length > 16 * 1024 * 1024 ||
    decision.schemaVersion !== 1 ||
    decision.kind !== "steve-web-additions-only" ||
    decision.sourceUrl !== "https://jon.luini.com/thelist/thelist.txt" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(decision.sourceDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(decision.releaseDate) ||
    decision.sourceId !==
      "steveslist-web:jon.luini.com:" + decision.sourceDate ||
    !Number.isSafeInteger(decision.expectedGeneration) ||
    decision.expectedGeneration < 1 ||
    !/^[a-f0-9]{64}$/.test(decision.expectedLedgerRevision) ||
    !Number.isSafeInteger(decision.expectedPublishedCutoffEpochMs) ||
    decision.expectedPublishedCutoffEpochMs < 0 ||
    !Array.isArray(decision.eventIds) ||
    !decision.eventIds.length ||
    decision.eventIds.length > 10000 ||
    decision.eventIds.some((id) => !Number.isSafeInteger(id) || id < 0) ||
    new Set(decision.eventIds).size !== decision.eventIds.length ||
    hash(source) !== decision.sourceSha256 ||
    hash(batchBytes) !== decision.batchSha256
  )
    return bad();
  const header =
    /Upcoming shows of Interest\s+([A-Za-z]+\s+\d{1,2},?\s+\d{4})/i.exec(
      source.toString("utf8")
    )?.[1];
  if (
    !header ||
    new Date(header + " 12:00:00 GMT").toISOString().slice(0, 10) !==
      decision.sourceDate
  )
    return bad();
  const batch = JSON.parse(batchBytes.toString("utf8")) as IngestionBatch;
  if (
    batch.origin !== "steveslist" ||
    batch.sourceId !== decision.sourceId ||
    batch.sourceUrl !== decision.sourceUrl ||
    batch.contentHash !== decision.sourceSha256 ||
    !/^[a-f0-9]{64}$/.test(batch.runId) ||
    !Number.isSafeInteger(batch.observedAtEpochMs) ||
    batch.observedAtEpochMs > Date.now() ||
    !Array.isArray(batch.events)
  )
    return bad();
  const ids = batch.events.map((candidate) =>
    "event" in candidate ? candidate.event.id : candidate.id
  );
  if (
    canonicalJson([...ids].sort()) !==
    canonicalJson([...decision.eventIds].sort())
  )
    return bad();
  return batch;
}
function unchanged(before: IngestionLedger, after: IngestionLedger) {
  for (const key of ["events", "artists", "venues"] as const)
    for (const prior of before[key])
      if (
        canonicalJson(prior) !==
        canonicalJson(after[key].find((item) => item.id === prior.id))
      )
        return bad();
}
function retained(path: string, bytes: Buffer) {
  if (resolvePrivateCandidateDirectory(path) !== resolve(path)) return bad();
  if (existsSync(path)) {
    const stat = lstatSync(path);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.nlink !== 1 ||
      !readFileSync(path).equals(bytes)
    )
      return bad();
  } else writeDurableFile(path, bytes);
  if (!readFileSync(path).equals(bytes)) return bad();
}
/** Admit only the exact addition-only decision under existing production fencing.
 * Does not freeze/advance a weekly cutoff, publish, send, or confer mail authority. */
export async function admitReviewedSteveWebSource(
  root: string,
  source: Buffer,
  batchBytes: Buffer,
  decision: SteveWebAdmission
) {
  source = Buffer.from(source);
  batchBytes = Buffer.from(batchBytes);
  decision = JSON.parse(canonicalJson(decision)) as SteveWebAdmission;
  const batch = verifySteveWebAdmission(source, batchBytes, decision),
    location = projectLedgerLocation(root);
  if (location.backend !== "sqlite") return bad();
  assertOperatorNotQuarantined(location.directory);
  const guard = readGuardedWeeklyCatalogLease(
    join(location.directory, "weekly-runs.sqlite")
  );
  if (
    !guard ||
    guard.lease.scope !== "prodigic/zivv/production" ||
    existsSync(join(location.directory, "friday-mailbox-wake-active"))
  )
    return bad();
  const weeklyPath = join(root, "data/ingestion/weekly-editions.json"),
    weeklyBytes = readFileSync(weeklyPath),
    weekly = JSON.parse(weeklyBytes.toString("utf8")) as {
      publishedCutoffEpochMs: number;
    };
  if (weekly.publishedCutoffEpochMs !== decision.expectedPublishedCutoffEpochMs)
    return bad();
  const baseline = readCanonicalSqliteLedgerReadOnly(location.path);
  const directory = join(
    location.directory,
    "web-source-admissions",
    hash(canonicalJson(decision))
  );
  const retainEvidence = () => {
    retained(join(directory, "source.txt"), source);
    retained(join(directory, "batch.json"), batchBytes);
    retained(
      join(directory, "decision.json"),
      Buffer.from(canonicalJson(decision) + "\n")
    );
  };
  const receiptFor = (ids: EventId[]) => ({
    kind: "steve-web-admission" as const,
    replay: false,
    runId: batch.runId,
    newEventIds: ids,
    sourceDate: decision.sourceDate,
    releaseDate: decision.releaseDate,
    cutoffUnchanged: true,
  });
  const prior = baseline.ledger.runs.find((run) => run.runId === batch.runId);
  if (prior) {
    const replay = reconcileCandidates(baseline.ledger, batch);
    if (
      !replay.report.replay ||
      prior.status !== "committed" ||
      prior.sourceId !== batch.sourceId ||
      prior.updatedEventIds.length ||
      prior.reviewCount ||
      prior.conflictCount ||
      canonicalJson([...prior.newEventIds].sort()) !==
        canonicalJson([...decision.eventIds].sort())
    )
      return bad();
    retainEvidence();
    await synchronizeEncryptedSnapshot(root);
    const receipt = receiptFor(prior.newEventIds);
    retained(
      join(directory, "receipt.json"),
      Buffer.from(canonicalJson(receipt) + "\n")
    );
    return { ...receipt, replay: true };
  }
  if (
    baseline.generation !== decision.expectedGeneration ||
    ledgerDigest(baseline.ledger) !== decision.expectedLedgerRevision
  )
    return bad();
  retainEvidence();
  await synchronizeEncryptedSnapshot(root);
  const result = await withCanonicalStoreTransaction(
    location.path,
    baseline,
    async () => {
      if (!readFileSync(weeklyPath).equals(weeklyBytes)) return bad();
      const current = await loadLedger(
        join(root, "data/ingestion/ledger.json")
      );
      const result = reconcileCandidates(current, batch);
      if (
        result.report.replay ||
        result.report.review.length ||
        result.report.conflicts.length ||
        result.report.updatedEventIds.length ||
        result.report.linkedEventIds.length ||
        canonicalJson([...result.report.newEventIds].sort()) !==
          canonicalJson([...decision.eventIds].sort())
      )
        return bad();
      unchanged(current, result.ledger);
      const run = result.ledger.runs.find((run) => run.runId === batch.runId)!;
      run.status = "committed";
      run.committedAtEpochMs = Date.now();
      await saveLedgerAtomic(
        join(root, "data/ingestion/ledger.json"),
        result.ledger
      );
      if (!readFileSync(weeklyPath).equals(weeklyBytes)) return bad();
      return result.report;
    }
  );
  await synchronizeEncryptedSnapshot(root);
  const receipt = receiptFor(result.newEventIds);
  retained(
    join(directory, "receipt.json"),
    Buffer.from(canonicalJson(receipt) + "\n")
  );
  return receipt;
}
