import { validateLedger } from "./ledger.js";
import { createHash } from "node:crypto";
import type {
  IngestionLedger,
  ReconciliationReport,
  ReconciliationResult,
} from "../../types/ingestion.js";
import { canonicalJson } from "./sqlite-store.js";
export interface FieldDecision {
  conflictSha256: string;
  action: "accept-incoming" | "retain-existing";
  reason: string;
  evidenceUrl: string;
}
export interface SteveFieldReview {
  inputSha256: string;
  ledgerRevision: string;
  reportSha256: string;
  decisions: FieldDecision[];
}
export interface ResolvedSteveFields extends SteveFieldReview {
  policySha256: string;
  effectiveUpdatedEventIds: number[];
}
const hash = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");
const fail = (): never => {
  throw Error("INVALID_STEVE_FIELD_REVIEW");
};
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: string[]) {
  if (
    canonicalJson(Object.keys(value).sort()) !== canonicalJson(expected.sort())
  )
    fail();
}
function digest(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail();
}
/** Closed, inert policy records live in the already receipt-bound correction inventory. */
export function steveFieldReviews(rules: unknown): SteveFieldReview[] {
  if (!Array.isArray(rules)) return fail();
  return rules.flatMap((rule) => {
    if (!rule || typeof rule !== "object" || !("fieldReview" in rule))
      return [];
    if (rule.pattern !== "(?!)" || rule.replacement !== "") return fail();
    const r = object(rule.fieldReview);
    keys(r, ["inputSha256", "ledgerRevision", "reportSha256", "decisions"]);
    for (const k of ["inputSha256", "ledgerRevision", "reportSha256"])
      digest(r[k]);
    if (
      !Array.isArray(r.decisions) ||
      !r.decisions.length ||
      r.decisions.length > 10000
    )
      return fail();
    const seen = new Set<string>();
    for (const value of r.decisions) {
      const d = object(value);
      keys(d, ["conflictSha256", "action", "reason", "evidenceUrl"]);
      digest(d.conflictSha256);
      if (
        seen.has(String(d.conflictSha256)) ||
        typeof d.action !== "string" ||
        !["accept-incoming", "retain-existing"].includes(d.action) ||
        typeof d.reason !== "string" ||
        !d.reason.trim() ||
        d.reason.length > 2000 ||
        typeof d.evidenceUrl !== "string"
      )
        return fail();
      seen.add(String(d.conflictSha256));
      let u: URL;
      try {
        u = new URL(d.evidenceUrl);
      } catch {
        return fail();
      }
      if (u.protocol !== "https:" || !u.hostname || u.username || u.password)
        return fail();
    }
    return [structuredClone(r) as unknown as SteveFieldReview];
  });
}
/** Validate report-contained decisions without granting admission or writer authority. */
export function assertResolvedSteveFields(report: ReconciliationReport): void {
  const value = report.fieldResolutions;
  if (!value || report.review.length || !report.conflicts.length) return fail();
  const { fieldResolutions: _resolution, ...original } = report;
  const { policySha256, effectiveUpdatedEventIds, ...policy } = value;
  const validated = steveFieldReviews([
    { pattern: "(?!)", replacement: "", fieldReview: policy },
  ]);
  if (
    hash(validated[0]) !== policySha256 ||
    hash({ ...original, replay: false }) !== policy.reportSha256 ||
    policy.decisions.length !== report.conflicts.length
  )
    return fail();
  const expectedEffective = effectiveUpdates(report, policy.decisions);
  if (
    canonicalJson(effectiveUpdatedEventIds) !== canonicalJson(expectedEffective)
  )
    return fail();
  const actual = report.conflicts.map(hash);
  if (
    new Set(actual).size !== actual.length ||
    policy.decisions.some((d) => !actual.includes(d.conflictSha256))
  )
    return fail();
}
function effectiveUpdates(
  report: ReconciliationReport,
  decisions: readonly FieldDecision[]
): number[] {
  const actions = new Map(decisions.map((d) => [d.conflictSha256, d.action]));
  return report.updatedEventIds.filter((id) => {
    const fields = report.conflicts.filter((c) => c.eventId === id);
    return (
      !fields.length ||
      fields.some((c) => actions.get(hash(c)) === "accept-incoming")
    );
  });
}
/** Apply a complete exact review while retaining every original conflict in the report/history. */
export function resolveSteveFields(
  before: IngestionLedger,
  result: ReconciliationResult,
  inputSha256: string,
  ledgerRevision: string,
  policies: readonly SteveFieldReview[]
): boolean {
  const report = result.report;
  if (!report.conflicts.length || report.review.length || report.replay)
    return false;
  const reportSha256 = hash({ ...report, replay: false });
  const matches = policies.filter(
    (p) =>
      p.inputSha256 === inputSha256 &&
      p.ledgerRevision === ledgerRevision &&
      p.reportSha256 === reportSha256
  );
  if (matches.length !== 1) return false;
  const policy = matches[0];
  const resolved = {
    ...structuredClone(policy),
    policySha256: hash(policy),
    effectiveUpdatedEventIds: effectiveUpdates(report, policy.decisions),
  };
  report.fieldResolutions = resolved;
  try {
    assertResolvedSteveFields(report);
  } catch (e) {
    delete report.fieldResolutions;
    throw e;
  }
  const decisions = new Map(policy.decisions.map((d) => [d.conflictSha256, d]));
  const allowed = new Set([
    "artistIds",
    "headlinerArtistId",
    "notes",
    "status",
    "tags",
    "priceMin",
    "priceMax",
    "venueType",
    "multipleShowTimesEpochMs",
    "startTimeEpochMs",
    "ageRestriction",
    "startTime",
    "date",
    "dateEpochMs",
    "venueId",
  ]);
  for (const id of new Set(
    report.conflicts.filter((c) => c.field === "status").map((c) => c.eventId)
  )) {
    const actions = new Set(
      report.conflicts
        .filter(
          (c) =>
            c.eventId === id && ["status", "tags", "notes"].includes(c.field)
        )
        .map((c) => decisions.get(hash(c))?.action)
    );
    if (actions.size !== 1) return fail();
  }
  const groups = [
    ["priceMin", "priceMax"],
    [
      "date",
      "dateEpochMs",
      "startTime",
      "startTimeEpochMs",
      "multipleShowTimesEpochMs",
    ],
    ["headlinerArtistId", "artistIds"],
  ];
  for (const id of new Set(report.conflicts.map((c) => c.eventId)))
    for (const group of groups) {
      const actions = new Set(
        report.conflicts
          .filter((c) => c.eventId === id && group.includes(c.field))
          .map((c) => decisions.get(hash(c))?.action)
      );
      if (actions.size > 1) return fail();
    }
  for (const conflict of report.conflicts) {
    if (
      !allowed.has(conflict.field) ||
      conflict.reason === "ambiguous-match" ||
      conflict.reason === "venue-authority"
    )
      return fail();
    if (decisions.get(hash(conflict))?.action !== "retain-existing") continue;
    const old = before.events.find((e) => e.id === conflict.eventId),
      event = result.ledger.events.find((e) => e.id === conflict.eventId);
    if (!old || !event) return fail();
    const from = old as unknown as Record<string, unknown>,
      to = event as unknown as Record<string, unknown>;
    if (Object.hasOwn(from, conflict.field))
      to[conflict.field] = structuredClone(from[conflict.field]);
    else delete to[conflict.field];
  }
  for (const id of report.updatedEventIds.filter(
    (id) => !resolved.effectiveUpdatedEventIds.includes(id)
  )) {
    const old = before.events.find((e) => e.id === id),
      event = result.ledger.events.find((e) => e.id === id);
    if (!old || !event) return fail();
    event.updatedAtEpochMs = old.updatedAtEpochMs;
  }
  const artistIds = new Set(result.ledger.events.flatMap((e) => e.artistIds));
  const venueIds = new Set(result.ledger.events.map((e) => e.venueId));
  const priorArtists = new Set(before.artists.map((a) => a.id)),
    priorVenues = new Set(before.venues.map((v) => v.id));
  result.ledger.artists = result.ledger.artists.filter(
    (a) => priorArtists.has(a.id) || artistIds.has(a.id)
  );
  result.ledger.venues = result.ledger.venues.filter(
    (v) => priorVenues.has(v.id) || venueIds.has(v.id)
  );
  validateLedger(result.ledger);
  return true;
}
export const steveFieldConflictDigest = hash;
