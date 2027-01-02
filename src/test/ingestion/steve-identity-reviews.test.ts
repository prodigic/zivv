import { createHash } from "node:crypto";
import { describe, it, expect } from "vitest";
import {
  bootstrapLedger,
  reconcileCandidates,
} from "../../lib/ingestion/ledger.js";
import { prepareSteveBatch } from "../../lib/ingestion/imports.js";
import { ledgerDigest } from "../../lib/ingestion/sqlite-store.js";
import {
  candidateIdentityHash,
  identityReviewHash,
  steveIdentityReviews,
  bindSteveIdentityReview,
  assertSteveIdentityProof,
  assertBoundSteveIdentityTargets,
} from "../../lib/ingestion/steve-identity-reviews.js";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function fixture() {
  const empty = bootstrapLedger({ events: [], artists: [], venues: [] }, 1000),
    source = "jan 30 2027 Test Band, Known Support at Test Room, Oakland a/a";
  const ledger = reconcileCandidates(
    empty,
    prepareSteveBatch(empty, source, 2000)
  ).ledger;
  const input = source.replace(
      "Known Support",
      "Known Support, Verified Support"
    ),
    batch = prepareSteveBatch(ledger, input, 3000);
  const raw = batch.events[0],
    event = "event" in raw ? raw.event : raw;
  const policy = {
    inputSha256: hash(input),
    ledgerRevision: ledgerDigest(ledger),
    matches: [
      {
        candidateSha256: candidateIdentityHash(event),
        existingEventId: ledger.events[0].id,
        reason:
          "Exact primary fixture confirms support revision, not a new session",
        evidenceUrl: "https://example.com/ticket",
      },
    ],
  };
  return { ledger, input, batch, policy };
}
const record = (identityReview: unknown) => ({
  pattern: "(?!)",
  replacement: "",
  identityReview,
});
describe("exact reviewed Steve identity", () => {
  it("preserves existing ID/firstseen for the reviewed unknown-time support revision", () => {
    const f = fixture();
    expect(
      reconcileCandidates(f.ledger, f.batch).report.newEventIds
    ).toHaveLength(1);
    const policy = steveIdentityReviews([record(f.policy)])[0],
      targets = bindSteveIdentityReview(f.ledger, f.batch, policy),
      r = reconcileCandidates(f.ledger, f.batch, targets);
    expect(r.report.newEventIds).toHaveLength(0);
    expect(r.ledger.events).toHaveLength(1);
    expect(r.ledger.events[0].id).toBe(f.ledger.events[0].id);
    expect(r.ledger.events[0].firstObservedAtEpochMs).toBe(
      f.ledger.events[0].firstObservedAtEpochMs
    );
    expect(r.ledger.events[0].artistIds).toHaveLength(3);
    expect(r.ledger.events[0].sources[0].externalEventId).toBe(null);
  });
  it("rejects arbitrary or mutated matching maps", () => {
    const f = fixture();
    expect(() =>
      reconcileCandidates(
        f.ledger,
        f.batch,
        new Map([[0, f.ledger.events[0].id]])
      )
    ).toThrow();
    const targets = bindSteveIdentityReview(f.ledger, f.batch, f.policy);
    targets.set(1, f.ledger.events[0].id);
    expect(() =>
      assertBoundSteveIdentityTargets(f.ledger, f.batch, targets)
    ).toThrow();
  });
  it("refuses unbound empty-map lookup tricks and ignores bound lookup overrides", () => {
    const f = fixture();
    const empty = new Map<number, number>();
    empty.get = () => f.ledger.events[0].id;
    expect(() => reconcileCandidates(f.ledger, f.batch, empty)).toThrow();
    const bound = bindSteveIdentityReview(f.ledger, f.batch, f.policy);
    bound.get = () => 123456;
    const r = reconcileCandidates(f.ledger, f.batch, bound);
    expect(r.ledger.events[0].id).toBe(f.ledger.events[0].id);
    expect(r.ledger.events).toHaveLength(1);
  });
  it.each(["tags", "multipleShowTimesEpochMs", "venueType"])(
    "refuses changed material %s before binding",
    (field) => {
      const f = fixture();
      const raw = f.batch.events[0],
        event = "event" in raw ? raw.event : raw;
      if (field === "tags") event.tags = ["sold-out"];
      if (field === "multipleShowTimesEpochMs")
        event.multipleShowTimesEpochMs = [123];
      if (field === "venueType") event.venueType = "diy";
      expect(() =>
        bindSteveIdentityReview(f.ledger, f.batch, f.policy)
      ).toThrow();
    }
  );
  it("cannot redirect a reviewed match to another existing same-day session by overriding get", () => {
    const f = fixture();
    const second = structuredClone(f.ledger.events[0]);
    second.id = (second.id + 1000) as typeof second.id;
    second.slug += "-second";
    second.startTimeEpochMs = 123;
    f.ledger.events.push(second);
    f.policy.ledgerRevision = ledgerDigest(f.ledger);
    const targets = bindSteveIdentityReview(f.ledger, f.batch, f.policy);
    targets.get = () => second.id;
    const result = reconcileCandidates(f.ledger, f.batch, targets);
    expect(
      result.ledger.events.find((e) => e.id === f.ledger.events[0].id)
        ?.artistIds
    ).toHaveLength(3);
    expect(
      result.ledger.events.find((e) => e.id === second.id)?.artistIds
    ).toHaveLength(2);
  });
  it("requires an explicit boolean reviewed headliner correction", () => {
    const f = fixture();
    f.ledger.events[0].headlinerArtistId = f.ledger.events[0].artistIds[1];
    f.policy.ledgerRevision = ledgerDigest(f.ledger);
    expect(() =>
      bindSteveIdentityReview(f.ledger, f.batch, f.policy)
    ).toThrow();
    const policy = {
      ...f.policy,
      matches: [{ ...f.policy.matches[0], allowHeadlinerChange: true }],
    };
    const parsed = steveIdentityReviews([record(policy)])[0];
    const targets = bindSteveIdentityReview(f.ledger, f.batch, parsed);
    expect(
      reconcileCandidates(f.ledger, f.batch, targets).report.newEventIds
    ).toHaveLength(0);
    expect(() =>
      steveIdentityReviews([
        record({
          ...policy,
          matches: [{ ...policy.matches[0], allowHeadlinerChange: [true] }],
        }),
      ])
    ).toThrow();
  });
  it.each(["ledgerRevision", "candidateSha256", "existingEventId"])(
    "rejects stale/wrong %s",
    (key) => {
      const f = fixture();
      if (key === "ledgerRevision") f.policy.ledgerRevision = "0".repeat(64);
      if (key === "candidateSha256")
        f.policy.matches[0].candidateSha256 = "0".repeat(64);
      if (key === "existingEventId") f.policy.matches[0].existingEventId = 123;
      expect(() =>
        bindSteveIdentityReview(f.ledger, f.batch, f.policy)
      ).toThrow();
    }
  );
  it("checks exact closed policy/proof and rejects duplicates or unsafe evidence", () => {
    const f = fixture();
    expect(() =>
      assertSteveIdentityProof({
        ...f.policy,
        policySha256: identityReviewHash(f.policy),
      })
    ).not.toThrow();
    expect(() =>
      assertSteveIdentityProof({ ...f.policy, policySha256: "0".repeat(64) })
    ).toThrow();
    expect(() =>
      steveIdentityReviews([
        record({
          ...f.policy,
          matches: [f.policy.matches[0], f.policy.matches[0]],
        }),
      ])
    ).toThrow();
    expect(() =>
      steveIdentityReviews([
        record({
          ...f.policy,
          matches: [
            {
              ...f.policy.matches[0],
              existingEventId: String(f.policy.matches[0].existingEventId),
            },
          ],
        }),
      ])
    ).toThrow();
    expect(() =>
      steveIdentityReviews([
        record({
          ...f.policy,
          matches: [
            { ...f.policy.matches[0], evidenceUrl: "http://example.com" },
          ],
        }),
      ])
    ).toThrow();
  });
});
