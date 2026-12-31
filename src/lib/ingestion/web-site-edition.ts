import { localDateKey } from "../discovery.js";
import { withIngestionLock } from "./lock.js";
import { readFileSync, existsSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import type { IngestionLedger } from "../../types/ingestion.js";
import type {
  WebSourceEdition,
  WeeklyEditionSummary,
} from "../../types/data.js";
import {
  canonicalJson,
  ledgerDigest,
  readSqliteLedger,
} from "./sqlite-store.js";
import { projectLedgerLocation } from "./store-location.js";
import { readGuardedWeeklyCatalogLease } from "./weekly-run-journal.js";
import {
  assertOperatorNotQuarantined,
  resolvePrivateCandidateDirectory,
} from "./private-artifacts.js";
import { sha256 } from "./steve-preflight.js";
import { writeDurableFile } from "./encrypted-backup.js";
import {
  verifySteveWebAdmission,
  type SteveWebAdmission,
} from "./steve-web-admission.js";
import { parseWeeklyEditionLedger } from "./weekly.js";

function fail(): never {
  throw Error("WEB_SITE_EDITION_REFUSED");
}
export function readWebReleaseFile(
  path: string,
  limit = 16 * 1024 * 1024
): Buffer {
  const stat = lstatSync(path, { bigint: true });
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1n ||
    stat.size > BigInt(limit)
  )
    return fail();
  const bytes = readFileSync(path),
    after = lstatSync(path, { bigint: true });
  if (
    stat.dev !== after.dev ||
    stat.ino !== after.ino ||
    stat.size !== after.size ||
    stat.mtimeNs !== after.mtimeNs ||
    stat.ctimeNs !== after.ctimeNs ||
    bytes.length !== Number(stat.size)
  )
    return fail();
  return bytes;
}
export function retainWebReleaseFile(
  path: string,
  bytes: Buffer,
  privateFile = true
) {
  if (privateFile && resolvePrivateCandidateDirectory(path) !== resolve(path))
    return fail();
  if (existsSync(path)) {
    if (!readWebReleaseFile(path, 256 * 1024 * 1024).equals(bytes))
      return fail();
  } else writeDurableFile(path, bytes);
  if (!readWebReleaseFile(path, 256 * 1024 * 1024).equals(bytes)) return fail();
}
export function guardWebRelease(root: string) {
  const location = projectLedgerLocation(root);
  if (location.backend !== "sqlite") return fail();
  assertOperatorNotQuarantined(location.directory);
  const guard = readGuardedWeeklyCatalogLease(
    join(location.directory, "weekly-runs.sqlite")
  );
  if (
    !guard ||
    guard.lease.scope !== "prodigic/zivv/production" ||
    existsSync(join(location.directory, "friday-mailbox-wake-active"))
  )
    return fail();
  return location;
}
export function parseWebSourceEdition(value: unknown): WebSourceEdition {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  const e = value as WebSourceEdition;
  const keys = [
    "schemaVersion",
    "kind",
    "sourceDate",
    "releaseDate",
    "sourceUrl",
    "sourceId",
    "sourceSha256",
    "batchSha256",
    "decisionSha256",
    "runId",
    "ledgerRevision",
    "weeklySha256",
    "publishedCutoffEpochMs",
    "frozenAtEpochMs",
    "eventIds",
  ];
  if (
    canonicalJson(Object.keys(e).sort()) !== canonicalJson(keys.sort()) ||
    e.schemaVersion !== 1 ||
    e.kind !== "steve-web-frozen" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(e.sourceDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(e.releaseDate) ||
    e.sourceUrl !== "https://jon.luini.com/thelist/thelist.txt" ||
    e.sourceId !== "steveslist-web:jon.luini.com:" + e.sourceDate ||
    [
      e.sourceSha256,
      e.batchSha256,
      e.decisionSha256,
      e.runId,
      e.ledgerRevision,
      e.weeklySha256,
    ].some((x) => typeof x !== "string" || !/^[a-f0-9]{64}$/.test(x)) ||
    !Number.isSafeInteger(e.publishedCutoffEpochMs) ||
    e.publishedCutoffEpochMs < 0 ||
    !Number.isSafeInteger(e.frozenAtEpochMs) ||
    e.frozenAtEpochMs <= e.publishedCutoffEpochMs ||
    !Array.isArray(e.eventIds) ||
    !e.eventIds.length ||
    e.eventIds.length > 10000 ||
    new Set(e.eventIds).size !== e.eventIds.length ||
    e.eventIds.some((x) => !Number.isSafeInteger(x) || x < 0)
  )
    return fail();
  return structuredClone(e);
}
/** A separate frozen view; never writes or advances the canonical weekly ledger. */
export async function freezeSteveWebEdition(
  root: string,
  decision: SteveWebAdmission,
  onProgress?: (phase: "intent" | "effect" | "receipt") => void
) {
  guardWebRelease(root);
  return withIngestionLock(root, () => freezeOwned(root, decision, onProgress));
}
async function freezeOwned(
  root: string,
  decision: SteveWebAdmission,
  onProgress?: (phase: "intent" | "effect" | "receipt") => void
) {
  const location = guardWebRelease(root),
    directory = join(
      location.directory,
      "web-source-admissions",
      sha256(canonicalJson(decision))
    );
  const source = readWebReleaseFile(
      join(directory, "source.txt"),
      2 * 1024 * 1024
    ),
    batchBytes = readWebReleaseFile(join(directory, "batch.json"));
  if (
    canonicalJson(
      JSON.parse(
        readWebReleaseFile(join(directory, "decision.json")).toString()
      )
    ) !== canonicalJson(decision)
  )
    return fail();
  const batch = verifySteveWebAdmission(source, batchBytes, decision);
  const ledger = readSqliteLedger(location.path);
  const run = ledger.runs.find((x) => x.runId === batch.runId);
  if (
    !run ||
    run.status !== "committed" ||
    run.sourceId !== decision.sourceId ||
    run.updatedEventIds.length ||
    run.reviewCount ||
    run.conflictCount ||
    canonicalJson([...run.newEventIds].sort()) !==
      canonicalJson([...decision.eventIds].sort())
  )
    return fail();
  const admitted = JSON.parse(
    readWebReleaseFile(join(directory, "receipt.json")).toString()
  );
  if (
    admitted.kind !== "steve-web-admission" ||
    admitted.runId !== batch.runId ||
    admitted.cutoffUnchanged !== true ||
    canonicalJson(admitted.newEventIds) !== canonicalJson(run.newEventIds)
  )
    return fail();
  const weeklyPath = join(root, "data/ingestion/weekly-editions.json"),
    weekly = readWebReleaseFile(weeklyPath);
  if (
    parseWeeklyEditionLedger(JSON.parse(weekly.toString()))
      .publishedCutoffEpochMs !== decision.expectedPublishedCutoffEpochMs
  )
    return fail();
  const intentPath = join(directory, "freeze.json"),
    configPath = join(root, "data/ingestion/web-edition.json");
  const frozen: WebSourceEdition = existsSync(intentPath)
    ? parseWebSourceEdition(
        JSON.parse(readWebReleaseFile(intentPath).toString())
      )
    : {
        schemaVersion: 1,
        kind: "steve-web-frozen",
        sourceDate: decision.sourceDate,
        releaseDate: decision.releaseDate,
        sourceUrl: decision.sourceUrl,
        sourceId: decision.sourceId,
        sourceSha256: decision.sourceSha256,
        batchSha256: decision.batchSha256,
        decisionSha256: sha256(canonicalJson(decision)),
        runId: batch.runId,
        ledgerRevision: ledgerDigest(ledger),
        weeklySha256: sha256(weekly),
        publishedCutoffEpochMs: decision.expectedPublishedCutoffEpochMs,
        frozenAtEpochMs: Date.now(),
        eventIds: [...run.newEventIds],
      };
  if (
    frozen.decisionSha256 !== sha256(canonicalJson(decision)) ||
    frozen.sourceDate !== decision.sourceDate ||
    frozen.releaseDate !== decision.releaseDate ||
    frozen.sourceUrl !== decision.sourceUrl ||
    frozen.sourceId !== decision.sourceId ||
    frozen.sourceSha256 !== decision.sourceSha256 ||
    frozen.batchSha256 !== decision.batchSha256 ||
    frozen.publishedCutoffEpochMs !== decision.expectedPublishedCutoffEpochMs ||
    frozen.weeklySha256 !== sha256(weekly) ||
    frozen.ledgerRevision !== ledgerDigest(ledger) ||
    frozen.runId !== batch.runId ||
    canonicalJson(frozen.eventIds) !== canonicalJson(run.newEventIds) ||
    frozen.frozenAtEpochMs > Date.now() ||
    ledger.events
      .filter((x) => frozen.eventIds.includes(x.id))
      .some((x) => x.createdAtEpochMs >= frozen.frozenAtEpochMs)
  )
    return fail();
  const bytes = Buffer.from(canonicalJson(frozen) + "\n");
  retainWebReleaseFile(intentPath, bytes);
  onProgress?.("intent");
  guardWebRelease(root);
  if (
    !readWebReleaseFile(weeklyPath).equals(weekly) ||
    ledgerDigest(readSqliteLedger(location.path)) !== frozen.ledgerRevision
  )
    return fail();
  retainWebReleaseFile(configPath, bytes, false);
  onProgress?.("effect");
  if (!readWebReleaseFile(weeklyPath).equals(weekly)) return fail();
  retainWebReleaseFile(
    join(directory, "freeze-receipt.json"),
    Buffer.from(
      canonicalJson({
        kind: "steve-web-freeze",
        editionSha256: sha256(bytes),
        ledgerRevision: frozen.ledgerRevision,
        cutoffUnchanged: true,
      }) + "\n"
    )
  );
  onProgress?.("receipt");
  return frozen;
}
/** The next authenticated email edition supersedes this view without consuming its cutoff. */
export function activeWebEdition(
  value: unknown,
  ledger: IngestionLedger,
  weekly: Buffer | null,
  latest?: WeeklyEditionSummary
): WebSourceEdition | null {
  if (value === null) return null;
  const e = parseWebSourceEdition(value);
  if (
    latest &&
    (/^\d{4}-\d{2}-\d{2}$/.test(latest.editionId)
      ? latest.editionId
      : (localDateKey(latest.endEpochMs) ?? "")) >= e.releaseDate
  )
    return null;
  const run = ledger.runs.find((x) => x.runId === e.runId);
  if (
    !weekly ||
    sha256(weekly) !== e.weeklySha256 ||
    parseWeeklyEditionLedger(JSON.parse(weekly.toString()))
      .publishedCutoffEpochMs !== e.publishedCutoffEpochMs ||
    ledgerDigest(ledger) !== e.ledgerRevision ||
    !run ||
    run.status !== "committed" ||
    run.sourceId !== e.sourceId ||
    run.updatedEventIds.length ||
    run.conflictCount ||
    run.reviewCount ||
    canonicalJson(run.newEventIds) !== canonicalJson(e.eventIds) ||
    e.eventIds.some((id) => !ledger.events.some((x) => x.id === id))
  )
    return fail();
  return e;
}
export function webWeeklySummary(e: WebSourceEdition): WeeklyEditionSummary {
  return {
    editionId: e.releaseDate,
    startEpochMs: e.publishedCutoffEpochMs,
    endEpochMs: e.frozenAtEpochMs,
    eventIds: [...e.eventIds],
    datasetVersion: "web-" + e.decisionSha256,
  };
}
