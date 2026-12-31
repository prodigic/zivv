import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import {
  planFridayMonitorNotice,
  type FridayMonitorEvaluation,
  type FridayMonitorNotice,
} from "./friday-monitor-evidence.js";
import {
  planFridayRunAttention,
  readFridayRunAttentionNotice,
  writeFridayRunAttentionNotice,
  type FridayRunAttentionNotice,
} from "./friday-run-attention.js";
import { inspectFridayVerifiedReleaseCoverage } from "./friday-release-coverage.js";
import { inspectFridayVerifiedRelease } from "./friday-verified-release.js";
import { PROMOTION_DESTINATIONS } from "./promotion-control.js";
import { fridayDeliveryTimes } from "./weekly.js";
import { readVerifiedFridayWatchdogEvidence } from "./friday-independent-watchdog.js";

import {
  fridayAcquisitionAttention,
  readFridayAcquisitionAttention,
  type FridayAcquisitionAttentionNotice,
} from "./friday-acquisition-attention.js";
export type FridayNotice =
  | FridayMonitorNotice
  | FridayRunAttentionNotice
  | FridayAcquisitionAttentionNotice;

type PublicationEvidence = Parameters<typeof inspectFridayVerifiedRelease>[0];
type CoverageEvidence = Parameters<
  typeof inspectFridayVerifiedReleaseCoverage
>[0];
type Coverage = NonNullable<
  ReturnType<typeof inspectFridayVerifiedReleaseCoverage>
>["coverage"];
type PublicationNotice = NonNullable<
  ReturnType<typeof inspectFridayVerifiedRelease>
> & {
  coverage?: Coverage;
};

interface OutboxRecord<Notice> {
  notice: Notice;
  status: "pending" | "delivery-unknown" | "sent";
  attemptId: string | null;
  receiptSha256: string | null;
}

export type FridayNoticeOutboxRecord = OutboxRecord<FridayNotice>;
export type FridayPublicationNoticeOutboxRecord =
  OutboxRecord<PublicationNotice>;

const applicationId = 0x5a564e4f;
const noticeReviewPageSize = 100;
const monitorTable = "friday_notice";
const publicationTable = "friday_publication_notice";
type NoticeTable = typeof monitorTable | typeof publicationTable;
function noticeSchema(table: NoticeTable, jsonLimit: number): string {
  return `CREATE TABLE ${table} (
  key TEXT PRIMARY KEY NOT NULL CHECK(length(key) <= 96),
  notice_json TEXT NOT NULL CHECK(length(notice_json) <= ${jsonLimit}),
  status TEXT NOT NULL,
  attempt_id TEXT,
  receipt_sha256 TEXT,
  CHECK(
    (status = 'pending' AND attempt_id IS NULL AND receipt_sha256 IS NULL) OR
    (status = 'delivery-unknown' AND attempt_id IS NOT NULL AND receipt_sha256 IS NULL) OR
    (status = 'sent' AND attempt_id IS NOT NULL AND receipt_sha256 IS NOT NULL)
  )
) STRICT`;
}

const schema = noticeSchema(monitorTable, 256);
const publicationSchema = noticeSchema(publicationTable, 1024);

function invalid(): never {
  throw new Error("INVALID_FRIDAY_NOTICE_OUTBOX");
}

function validKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^friday\/\d{4}-\d{2}-\d{2}\/(?:(?:missing-source|missed-start)\/[1-9]\d{0,15}|stage\/[a-f0-9]{64}|acquisition\/[A-Z_]{3,64})$/.test(
      value
    )
  );
}

function validAttempt(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 36 &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      value
    )
  );
}

function validReceipt(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 64 &&
    /^[a-f0-9]{64}$/.test(value)
  );
}

function noticeFromJson(key: string, json: unknown): FridayNotice {
  if (typeof json !== "string" || json.length > 256) return invalid();
  try {
    const [prefix, editionId, kind, epoch] = key.split("/");
    if (kind === "stage") return readFridayRunAttentionNotice(key, json);
    if (kind === "acquisition")
      return readFridayAcquisitionAttention(key, json);
    const dueAtEpochMs = Number(epoch);
    if (
      prefix !== "friday" ||
      (kind !== "missing-source" && kind !== "missed-start") ||
      !Number.isSafeInteger(dueAtEpochMs) ||
      !Number.isFinite(new Date(dueAtEpochMs).getTime())
    )
      return invalid();
    const timing = fridayDeliveryTimes(editionId);
    if (
      kind === "missing-source" &&
      dueAtEpochMs !== timing.missingSourceAlertAtEpochMs
    )
      return invalid();

    const notice: FridayMonitorNotice = {
      schemaVersion: 1,
      key,
      editionId,
      kind,
      dueAtEpochMs,
    };
    if (JSON.stringify(notice) !== json) return invalid();
    return notice;
  } catch {
    return invalid();
  }
}

function publicationEdition(key: string): string {
  const match = /^friday\/(\d{4}-\d{2}-\d{2})\/published$/.exec(key);
  if (!match || match[0] !== key) return invalid();
  return match[1];
}

function checkedCoverage(value: unknown, addedEventCount: number): Coverage {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  const fields = value as Record<string, unknown>;
  const count = (name: keyof Coverage): number => {
    const amount = fields[name];
    if (
      typeof amount !== "number" ||
      !Number.isSafeInteger(amount) ||
      amount < 0
    )
      return invalid();
    return amount;
  };
  const coverage: Coverage = {
    missingShowArtwork: count("missingShowArtwork"),
    distinctArtists: count("distinctArtists"),
    artistsWithoutLinks: count("artistsWithoutLinks"),
    artistsWithoutReviews: count("artistsWithoutReviews"),
    distinctVenues: count("distinctVenues"),
    venuesWithoutMapLocation: count("venuesWithoutMapLocation"),
  };
  if (
    coverage.missingShowArtwork > addedEventCount ||
    coverage.artistsWithoutLinks > coverage.distinctArtists ||
    coverage.artistsWithoutReviews > coverage.distinctArtists ||
    coverage.venuesWithoutMapLocation > coverage.distinctVenues ||
    (addedEventCount === 0) !== (coverage.distinctArtists === 0) ||
    (addedEventCount === 0) !== (coverage.distinctVenues === 0)
  )
    return invalid();
  return coverage;
}

function publicationFromJson(
  key: string,
  json: unknown,
  allowCoverage: boolean
): PublicationNotice {
  if (typeof json !== "string" || json.length > 1024) return invalid();
  try {
    const editionId = publicationEdition(key);
    fridayDeliveryTimes(editionId);
    const fields = JSON.parse(json) as Record<string, unknown>;
    const {
      addedEventCount,
      candidateId,
      verificationReceiptId,
      acknowledgementId,
      releaseId,
    } = fields;
    if (
      typeof addedEventCount !== "number" ||
      !Number.isSafeInteger(addedEventCount) ||
      addedEventCount < 0 ||
      !validReceipt(candidateId) ||
      !validReceipt(verificationReceiptId) ||
      !validReceipt(acknowledgementId) ||
      !validReceipt(releaseId)
    )
      return invalid();

    const notice: PublicationNotice = {
      status: "verified-release",
      editionId,
      liveUrl: PROMOTION_DESTINATIONS.production.liveUrl,
      addedEventCount,
      candidateId,
      verificationReceiptId,
      acknowledgementId,
      releaseId,
      deduplicationKey: key,
      ...(fields.coverage === undefined
        ? {}
        : {
            coverage: allowCoverage
              ? checkedCoverage(fields.coverage, addedEventCount)
              : invalid(),
          }),
    };
    if (JSON.stringify(notice) !== json) return invalid();
    return notice;
  } catch {
    return invalid();
  }
}

function schemaObjects(database: DatabaseSync) {
  return database
    .prepare(
      "SELECT name, type, sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'"
    )
    .all();
}

function configureDurableWrites(database: DatabaseSync): void {
  database.exec("PRAGMA busy_timeout=5000");
  const mode = database.prepare("PRAGMA journal_mode").get()?.journal_mode;
  if (
    mode !== "delete" &&
    mode !== "wal" &&
    mode !== "truncate" &&
    mode !== "persist"
  )
    invalid();
  database.exec("PRAGMA synchronous=FULL");
}
function settings(database: DatabaseSync) {
  return {
    id: database.prepare("PRAGMA application_id").get()?.application_id,
    version: database.prepare("PRAGMA user_version").get()?.user_version,
  };
}

function outboxVersion(database: DatabaseSync): 1 | 2 | 3 {
  const objects = database
    .prepare(
      "SELECT application_id, user_version, name, type, sql " +
        "FROM pragma_application_id(), pragma_user_version(), sqlite_schema " +
        "WHERE name NOT GLOB 'sqlite_*'"
    )
    .all();
  const current = objects[0];
  const tableMatches = (name: NoticeTable, sql: string) =>
    objects.some(
      (object) =>
        object.name === name && object.type === "table" && object.sql === sql
    );
  if (
    current?.application_id !== applicationId ||
    !tableMatches(monitorTable, schema)
  )
    return invalid();
  if (current.user_version === 1 && objects.length === 1) return 1;
  if (
    (current.user_version === 2 || current.user_version === 3) &&
    objects.length === 2 &&
    tableMatches(publicationTable, publicationSchema)
  )
    return current.user_version;
  return invalid();
}

function readNoticeRecord<Notice>(
  key: string,
  row: Record<string, SQLOutputValue>,
  decode: (key: string, json: unknown) => Notice
): OutboxRecord<Notice> {
  const notice = decode(key, row.notice_json);
  const { status, attempt_id: attemptId, receipt_sha256: receiptSha256 } = row;
  if (status === "pending" && attemptId === null && receiptSha256 === null)
    return { notice, status, attemptId, receiptSha256 };
  if (!validAttempt(attemptId)) return invalid();
  if (status === "delivery-unknown" && receiptSha256 === null)
    return { notice, status, attemptId, receiptSha256 };
  if (status === "sent" && validReceipt(receiptSha256))
    return { notice, status, attemptId, receiptSha256 };
  return invalid();
}

/** List a bounded page of exact-edition rows for private operator review. */
export function listUnresolvedFridayNotices(
  database: DatabaseSync,
  editionId: string,
  afterKey: string
) {
  fridayDeliveryTimes(editionId);
  const prefix = "friday/" + editionId + "/";
  if (afterKey !== "" && (!validKey(afterKey) || !afterKey.startsWith(prefix)))
    return invalid();
  outboxVersion(database);
  // The character after slash is the upper bound for this edition prefix.
  const exclusiveEnd = prefix.slice(0, -1) + "0";
  const rows = database
    .prepare(
      "SELECT key, notice_json, status, attempt_id, receipt_sha256 FROM friday_notice WHERE key > ? AND key < ? AND status <> 'sent' ORDER BY key LIMIT ?"
    )
    .all(afterKey || prefix, exclusiveEnd, noticeReviewPageSize + 1);
  const notices = rows.slice(0, noticeReviewPageSize).map((row) => {
    const key = row.key;
    if (!validKey(key) || !key.startsWith(prefix)) return invalid();
    const { notice, status } = readNoticeRecord(key, row, noticeFromJson);
    return {
      noticeKey: key,
      kind: notice.kind,
      status,
      ...(notice.kind === "run-attention" ? { stage: notice.stage } : {}),
    };
  });
  return {
    editionId,
    notices,
    nextAfterKey:
      rows.length > noticeReviewPageSize ? notices.at(-1)!.noticeKey : null,
  };
}

function write<T>(database: DatabaseSync, operation: () => T): T {
  configureDurableWrites(database);
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Durable notice claims in a dedicated database owned by the caller.
 * A claim records ambiguity before a sender can start. Reopen never grants
 * another claim without an explicit future provider reconciliation protocol.
 */
export class FridayNoticeOutbox {
  readonly #database: DatabaseSync;

  static initialize(database: DatabaseSync): FridayNoticeOutbox {
    write(database, () => {
      const current = settings(database);
      if (
        current.id !== 0 ||
        current.version !== 0 ||
        schemaObjects(database).length
      )
        return invalid();
      database.exec(
        `${schema}; PRAGMA application_id=${applicationId}; PRAGMA user_version=1`
      );
    });
    return new FridayNoticeOutbox(database);
  }

  constructor(database: DatabaseSync) {
    this.#database = database;
    configureDurableWrites(database);
    outboxVersion(database);
  }

  /** Explicitly upgrade a dedicated outbox while preserving every earlier claim. */
  enablePublicationNotices(): void {
    write(this.#database, () => {
      if (outboxVersion(this.#database) !== 1) return;
      this.#database.exec(`${publicationSchema}; PRAGMA user_version=2`);
    });
  }

  /** Record only the signed evidence supplied by the configured independent observer. */
  recordVerifiedWatchdog(
    input: Parameters<typeof readVerifiedFridayWatchdogEvidence>[0]
  ): FridayNoticeOutboxRecord | null {
    return this.record(readVerifiedFridayWatchdogEvidence(input));
  }

  /** Explicitly allow coverage-bearing intents. Existing rows stay exact. */
  enablePublicationCoverage(): void {
    write(this.#database, () => {
      const version = outboxVersion(this.#database);
      if (version === 3) return;
      if (version === 1) this.#database.exec(publicationSchema);
      else {
        const rows = this.#database
          .prepare(`SELECT key FROM ${publicationTable}`)
          .iterate();
        for (const { key } of rows) {
          if (typeof key !== "string" || !this.inspectPublication(key))
            return invalid();
        }
      }
      this.#database.exec("PRAGMA user_version=3");
    });
  }

  record(input: FridayMonitorEvaluation): FridayNoticeOutboxRecord | null {
    return this.#recordMonitor(planFridayMonitorNotice(input));
  }

  recordRunAttention(
    input: Parameters<typeof planFridayRunAttention>[0]
  ): FridayNoticeOutboxRecord | null {
    return this.#recordMonitor(planFridayRunAttention(input));
  }

  recordAcquisitionAttention(
    editionId: string,
    reasonCode: string
  ): FridayNoticeOutboxRecord {
    return this.#recordMonitor(
      fridayAcquisitionAttention(editionId, reasonCode)
    )!;
  }

  #recordMonitor(notice: FridayNotice | null): FridayNoticeOutboxRecord | null {
    if (!notice) return null;
    const json =
      notice.kind === "run-attention"
        ? writeFridayRunAttentionNotice(notice)
        : JSON.stringify(notice);
    return write(this.#database, () =>
      this.#record(monitorTable, notice.key, json, noticeFromJson)
    );
  }

  /** Accept only the current, durably acknowledged production release. */
  recordVerifiedPublication(
    input: PublicationEvidence
  ): FridayPublicationNoticeOutboxRecord | null {
    return this.#recordPublication(inspectFridayVerifiedRelease(input));
  }

  recordVerifiedPublicationWithCoverage(
    input: CoverageEvidence
  ): FridayPublicationNoticeOutboxRecord | null {
    return this.#recordPublication(inspectFridayVerifiedReleaseCoverage(input));
  }

  #recordPublication(
    notice: PublicationNotice | null
  ): FridayPublicationNoticeOutboxRecord | null {
    if (!notice) return null;
    return write(this.#database, () => {
      const version = this.#publicationVersion();
      if (notice.coverage !== undefined && version < 3) return invalid();
      const json = JSON.stringify(notice);
      const record = this.#record(
        publicationTable,
        notice.deduplicationKey,
        json,
        (key, saved) => publicationFromJson(key, saved, version === 3)
      );
      if (JSON.stringify(record.notice) !== json)
        throw Error("FRIDAY_PUBLICATION_NOTICE_CONFLICT");
      return record;
    });
  }

  #record<Notice>(
    table: NoticeTable,
    key: string,
    json: string,
    decode: (key: string, json: unknown) => Notice
  ): OutboxRecord<Notice> {
    this.#database
      .prepare(
        `INSERT INTO ${table}(key, notice_json, status) VALUES (?, ?, 'pending') ON CONFLICT(key) DO NOTHING`
      )
      .run(key, json);
    return this.#inspect(table, key, decode) ?? invalid();
  }

  inspect(key: string): FridayNoticeOutboxRecord | null {
    if (!validKey(key)) return invalid();
    return this.#inspect(monitorTable, key, noticeFromJson);
  }

  #publicationVersion(): 2 | 3 {
    const version = outboxVersion(this.#database);
    if (version === 1) return invalid();
    return version;
  }

  inspectPublication(key: string): FridayPublicationNoticeOutboxRecord | null {
    publicationEdition(key);
    const version = this.#publicationVersion();
    return this.#inspect(publicationTable, key, (name, saved) =>
      publicationFromJson(name, saved, version === 3)
    );
  }

  #inspect<Notice>(
    table: NoticeTable,
    key: string,
    decode: (key: string, json: unknown) => Notice
  ): OutboxRecord<Notice> | null {
    const row = this.#database
      .prepare(
        `SELECT notice_json, status, attempt_id, receipt_sha256 FROM ${table} WHERE key = ?`
      )
      .get(key);
    if (!row) return null;
    return readNoticeRecord(key, row, decode);
  }

  claim(key: string): FridayNoticeOutboxRecord | null {
    return write(this.#database, () =>
      this.#claim(monitorTable, key, this.inspect(key))
    );
  }

  /**
   * Recheck the existing pending intent against a fresh authoritative
   * observation. An uncertain attempt is reconciled through its saved claim.
   */
  claimPublication(
    key: string,
    readEvidence: () => PublicationEvidence
  ): FridayPublicationNoticeOutboxRecord | null {
    return this.#claimVerifiedPublication(
      key,
      readEvidence,
      inspectFridayVerifiedRelease
    );
  }

  claimPublicationWithCoverage(
    key: string,
    readEvidence: () => CoverageEvidence
  ): FridayPublicationNoticeOutboxRecord | null {
    return this.#claimVerifiedPublication(
      key,
      readEvidence,
      inspectFridayVerifiedReleaseCoverage
    );
  }

  #claimVerifiedPublication<Evidence>(
    key: string,
    readEvidence: () => Evidence,
    inspect: (evidence: Evidence) => PublicationNotice | null
  ): FridayPublicationNoticeOutboxRecord | null {
    return write(this.#database, () => {
      const previous = this.inspectPublication(key);
      if (previous?.status !== "pending") return null;
      let input: Evidence;
      try {
        input = readEvidence();
      } catch {
        throw Error("FRIDAY_PUBLICATION_NOTICE_EVIDENCE_UNAVAILABLE");
      }
      const notice = inspect(input);
      if (!notice || JSON.stringify(notice) !== JSON.stringify(previous.notice))
        throw Error("FRIDAY_PUBLICATION_NOTICE_CONFLICT");
      return this.#claim(publicationTable, key, previous);
    });
  }

  #claim<Notice>(
    table: NoticeTable,
    key: string,
    previous: OutboxRecord<Notice> | null
  ): OutboxRecord<Notice> | null {
    if (previous?.status !== "pending") return null;
    const attemptId = randomUUID();
    const result = this.#database
      .prepare(
        `UPDATE ${table} SET status='delivery-unknown', attempt_id=? WHERE key=? AND status='pending'`
      )
      .run(attemptId, key);
    if (result.changes !== 1) return invalid();
    return {
      notice: previous.notice,
      status: "delivery-unknown",
      attemptId,
      receiptSha256: null,
    };
  }

  /** Persist a separately verified provider acknowledgement for the exact claim. */
  confirmSent(
    key: string,
    attemptId: string,
    receiptSha256: string
  ): FridayNoticeOutboxRecord {
    if (!validAttempt(attemptId) || !validReceipt(receiptSha256))
      return invalid();
    return write(this.#database, () =>
      this.#confirmSent(
        monitorTable,
        key,
        attemptId,
        receiptSha256,
        this.inspect(key)
      )
    );
  }

  confirmPublicationSent(
    key: string,
    attemptId: string,
    receiptSha256: string
  ): FridayPublicationNoticeOutboxRecord {
    if (!validAttempt(attemptId) || !validReceipt(receiptSha256))
      return invalid();
    return write(this.#database, () =>
      this.#confirmSent(
        publicationTable,
        key,
        attemptId,
        receiptSha256,
        this.inspectPublication(key)
      )
    );
  }

  #confirmSent<Notice>(
    table: NoticeTable,
    key: string,
    attemptId: string,
    receiptSha256: string,
    previous: OutboxRecord<Notice> | null
  ): OutboxRecord<Notice> {
    if (!previous || previous.attemptId !== attemptId) return invalid();
    if (previous.status === "sent") {
      if (previous.receiptSha256 !== receiptSha256) return invalid();
      return previous;
    }
    if (previous.status !== "delivery-unknown") return invalid();
    const result = this.#database
      .prepare(
        `UPDATE ${table} SET status='sent', receipt_sha256=? WHERE key=? AND status='delivery-unknown' AND attempt_id=?`
      )
      .run(receiptSha256, key, attemptId);
    if (result.changes !== 1) return invalid();
    return {
      notice: previous.notice,
      status: "sent",
      attemptId,
      receiptSha256,
    };
  }
}
