import { createHash } from "node:crypto";
import type { Event } from "../../types/events.js";
import type { IngestionBatch, IngestionLedger } from "../../types/ingestion.js";
import { canonicalJson, ledgerDigest } from "./sqlite-store.js";
export interface SteveIdentityReview {
  inputSha256: string;
  ledgerRevision: string;
  matches: {
    candidateSha256: string;
    existingEventId: number;
    allowHeadlinerChange?: boolean;
    reason: string;
    evidenceUrl: string;
  }[];
}
export interface SteveIdentityProof extends SteveIdentityReview {
  policySha256: string;
}
const boundTargets = new WeakMap<
  object,
  {
    ledgerRevision: string;
    batchSha256: string;
    targetsSha256: string;
    entries: [number, number][];
    headlinerChanges: number[];
  }
>();
const fail = (): never => {
  throw Error("INVALID_STEVE_IDENTITY_REVIEW");
};
export const identityReviewHash = (v: unknown) =>
  createHash("sha256").update(canonicalJson(v)).digest("hex");
export function candidateIdentityHash(event: Event): string {
  const {
    id: _id,
    slug: _slug,
    createdAtEpochMs: _created,
    updatedAtEpochMs: _updated,
    ...material
  } = event;
  return identityReviewHash(material);
}
/** Closed source-specific decisions; never invent a provider ID or URL. */
export function steveIdentityReviews(rules: unknown): SteveIdentityReview[] {
  if (!Array.isArray(rules)) return fail();
  return rules.flatMap((rule) => {
    if (!rule || typeof rule !== "object" || !("identityReview" in rule))
      return [];
    if (rule.pattern !== "(?!)" || rule.replacement !== "") return fail();
    const p = rule.identityReview;
    if (
      !p ||
      typeof p !== "object" ||
      Array.isArray(p) ||
      canonicalJson(Object.keys(p).sort()) !==
        canonicalJson(["inputSha256", "ledgerRevision", "matches"].sort()) ||
      typeof p.inputSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(p.inputSha256) ||
      typeof p.ledgerRevision !== "string" ||
      !/^[a-f0-9]{64}$/.test(p.ledgerRevision) ||
      !Array.isArray(p.matches) ||
      !p.matches.length ||
      p.matches.length > 1000
    )
      return fail();
    const candidates = new Set<string>(),
      targets = new Set<number>();
    for (const m of p.matches) {
      if (
        !m ||
        typeof m !== "object" ||
        Array.isArray(m) ||
        canonicalJson(Object.keys(m).sort()) !==
          canonicalJson(
            [
              "candidateSha256",
              "existingEventId",
              "reason",
              "evidenceUrl",
              ...(m.allowHeadlinerChange === undefined
                ? []
                : ["allowHeadlinerChange"]),
            ].sort()
          ) ||
        (m.allowHeadlinerChange !== undefined &&
          typeof m.allowHeadlinerChange !== "boolean") ||
        typeof m.candidateSha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(m.candidateSha256) ||
        typeof m.existingEventId !== "number" ||
        !Number.isSafeInteger(m.existingEventId) ||
        m.existingEventId < 0 ||
        typeof m.reason !== "string" ||
        !m.reason.trim() ||
        m.reason.length > 2000 ||
        typeof m.evidenceUrl !== "string" ||
        candidates.has(m.candidateSha256) ||
        targets.has(m.existingEventId)
      )
        return fail();
      let u: URL;
      try {
        u = new URL(m.evidenceUrl);
      } catch {
        return fail();
      }
      if (u.protocol !== "https:" || !u.hostname || u.username || u.password)
        return fail();
      candidates.add(m.candidateSha256);
      targets.add(m.existingEventId);
    }
    return [structuredClone(p) as SteveIdentityReview];
  });
}
export function selectSteveIdentityReview(
  rules: unknown,
  inputSha256: string
): SteveIdentityReview | undefined {
  const matches = steveIdentityReviews(rules).filter(
    (p) => p.inputSha256 === inputSha256
  );
  if (matches.length > 1) return fail();
  return matches[0];
}
/** Produce matching hints only for the exact owned baseline and exact complete candidate. */
export function bindSteveIdentityReview(
  ledger: IngestionLedger,
  batch: IngestionBatch,
  policy: SteveIdentityReview
): Map<number, number> {
  if (
    batch.origin !== "steveslist" ||
    batch.sourceId !== "steveslist" ||
    ledgerDigest(ledger) !== policy.ledgerRevision
  )
    return fail();
  const targets = new Map<number, number>();
  const headlinerChanges: number[] = [];
  for (const m of policy.matches) {
    const candidates = batch.events
      .map((x, index) => ({ event: "event" in x ? x.event : x, index }))
      .filter((x) => candidateIdentityHash(x.event) === m.candidateSha256);
    const old = ledger.events.find((e) => e.id === m.existingEventId);
    if (candidates.length !== 1 || !old) return fail();
    const { event, index } = candidates[0];
    if (
      "event" in batch.events[index] ||
      old.sources.some(
        (link) =>
          link.kind === "steveslist" &&
          link.sourceId === "steveslist" &&
          (link.session !== null ||
            link.externalEventId !== null ||
            link.canonicalUrl !== null)
      )
    )
      return fail();
    if (
      event.date !== old.date ||
      event.venueId !== old.venueId ||
      (event.headlinerArtistId !== old.headlinerArtistId &&
        m.allowHeadlinerChange !== true)
    )
      return fail();
    targets.set(index, old.id);
    if (m.allowHeadlinerChange === true) headlinerChanges.push(index);
  }
  boundTargets.set(targets, {
    ledgerRevision: ledgerDigest(ledger),
    batchSha256: identityReviewHash(batch),
    targetsSha256: identityReviewHash([...targets]),
    entries: [...targets],
    headlinerChanges,
  });
  return targets;
}
export function assertSteveIdentityProof(value: unknown): void {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  const { policySha256, ...p } = value as SteveIdentityProof;
  const policies = steveIdentityReviews([
    { pattern: "(?!)", replacement: "", identityReview: p },
  ]);
  if (identityReviewHash(policies[0]) !== policySha256) return fail();
}

/** The core accepts only unchanged maps bound by the reviewed source adapter. */
export function assertBoundSteveIdentityTargets(
  ledger: IngestionLedger,
  batch: IngestionBatch,
  targets: ReadonlyMap<number, number>
): void {
  const binding = boundTargets.get(targets);
  if (
    !binding ||
    binding.ledgerRevision !== ledgerDigest(ledger) ||
    binding.batchSha256 !== identityReviewHash(batch) ||
    binding.targetsSha256 !==
      identityReviewHash([...Map.prototype.entries.call(targets)])
  )
    return fail();
}

/** Consume only the authenticated data, never caller-controlled lookup/iterator methods. */
export function consumeSteveIdentityTargets(
  ledger: IngestionLedger,
  batch: IngestionBatch,
  targets: ReadonlyMap<number, number>
): {
  targets: ReadonlyMap<number, number>;
  headlinerChanges: ReadonlySet<number>;
} {
  assertBoundSteveIdentityTargets(ledger, batch, targets);
  const binding = boundTargets.get(targets);
  if (!binding) return fail();
  return {
    targets: new Map(binding.entries),
    headlinerChanges: new Set(binding.headlinerChanges),
  };
}
