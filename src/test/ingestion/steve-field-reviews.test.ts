import { createHash } from "node:crypto";
import { describe, it, expect } from "vitest";
import {
  steveFieldReviews,
  resolveSteveFields,
  assertResolvedSteveFields,
  steveFieldConflictDigest,
} from "../../lib/ingestion/steve-field-reviews.js";
import {
  bootstrapLedger,
  reconcileCandidates,
} from "../../lib/ingestion/ledger.js";
import { prepareSteveBatch } from "../../lib/ingestion/imports.js";
import {
  canonicalJson,
  ledgerDigest,
} from "../../lib/ingestion/sqlite-store.js";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
function fixture(sold = false) {
  const source = "oct 16 2026 Test Band at Test Room, Oakland a/a $20 8pm";
  const empty = bootstrapLedger({ events: [], artists: [], venues: [] }, 1000);
  const before = reconcileCandidates(
    empty,
    prepareSteveBatch(empty, source, 2000)
  ).ledger;
  const input = source.replace("$20", "$25") + (sold ? " (sold out)" : "");
  const result = reconcileCandidates(
    before,
    prepareSteveBatch(before, input, 3000)
  );
  const policy = {
    inputSha256: hash(input),
    ledgerRevision: ledgerDigest(before),
    reportSha256: steveFieldConflictDigest({ ...result.report, replay: false }),
    decisions: result.report.conflicts.map((c) => ({
      conflictSha256: steveFieldConflictDigest(c),
      action: "retain-existing" as "retain-existing" | "accept-incoming",
      reason: "Exact synthetic review",
      evidenceUrl: "https://example.com/fixture",
    })),
  };
  return { before, result, input, policy };
}
const record = (fieldReview: unknown) => ({
  pattern: "(?!)",
  replacement: "",
  fieldReview,
});
describe("closed exact field decisions", () => {
  it.each([["retain-existing"], null, true, {}, 42])(
    "refuses nonstring action %#",
    (action) => {
      const f = fixture();
      expect(() =>
        steveFieldReviews([
          record({
            ...f.policy,
            decisions: f.policy.decisions.map((d) => ({ ...d, action })),
          }),
        ])
      ).toThrow("INVALID_STEVE_FIELD_REVIEW");
    }
  );
  it.each(["retain-existing", "accept-incoming"] as const)(
    "preserves conflicts and reports effective changes for %s",
    (action) => {
      const f = fixture();
      f.policy.decisions.forEach((d) => (d.action = action));
      const before = canonicalJson(f.before),
        original = structuredClone(f.result.report.conflicts);
      expect(
        resolveSteveFields(
          f.before,
          f.result,
          hash(f.input),
          ledgerDigest(f.before),
          steveFieldReviews([record(f.policy)])
        )
      ).toBe(true);
      expect(f.result.report.conflicts).toEqual(original);
      expect(canonicalJson(f.before)).toBe(before);
      expect(f.result.ledger.events[0].priceMin).toBe(
        action === "retain-existing" ? 20 : 25
      );
      expect(
        f.result.report.fieldResolutions?.effectiveUpdatedEventIds
      ).toHaveLength(action === "retain-existing" ? 0 : 1);
      expect(() => assertResolvedSteveFields(f.result.report)).not.toThrow();
      f.result.report.fieldResolutions!.effectiveUpdatedEventIds = [999];
      expect(() => assertResolvedSteveFields(f.result.report)).toThrow();
    }
  );
  it.each([
    ["priceMin", "priceMax"],
    ["date", "dateEpochMs"],
    ["headlinerArtistId", "artistIds"],
  ])("refuses mixed coupled decisions %s/%s", (first, second) => {
    const f = fixture();
    const base = f.result.report.conflicts[0];
    f.result.report.conflicts = [
      { ...base, field: first },
      { ...base, field: second },
    ];
    f.policy.reportSha256 = steveFieldConflictDigest({
      ...f.result.report,
      replay: false,
    });
    f.policy.decisions = f.result.report.conflicts.map((c, i) => ({
      conflictSha256: steveFieldConflictDigest(c),
      action: i === 0 ? "accept-incoming" : "retain-existing",
      reason: "Synthetic coupling test",
      evidenceUrl: "https://example.com/fixture",
    }));
    expect(() =>
      resolveSteveFields(
        f.before,
        f.result,
        hash(f.input),
        ledgerDigest(f.before),
        steveFieldReviews([record(f.policy)])
      )
    ).toThrow();
  });
  it("refuses split status/tags/notes decisions", () => {
    const f = fixture(true);
    const d = f.policy.decisions.find((d) =>
      f.result.report.conflicts.some(
        (c) =>
          c.field === "status" &&
          steveFieldConflictDigest(c) === d.conflictSha256
      )
    );
    expect(d).toBeDefined();
    d!.action = "accept-incoming";
    expect(() =>
      resolveSteveFields(
        f.before,
        f.result,
        hash(f.input),
        ledgerDigest(f.before),
        steveFieldReviews([record(f.policy)])
      )
    ).toThrow();
  });
  it.each(["inputSha256", "ledgerRevision", "reportSha256"] as const)(
    "refuses mismatched %s",
    (key) => {
      const f = fixture();
      f.policy[key] = "0".repeat(64);
      expect(
        resolveSteveFields(
          f.before,
          f.result,
          hash(f.input),
          ledgerDigest(f.before),
          steveFieldReviews([record(f.policy)])
        )
      ).toBe(false);
    }
  );
  it("does not allocate an unused new performer for a retained lineup", () => {
    const f = fixture();
    const changed =
      "oct 16 2026 Test Band, Unverified Support at Test Room, Oakland a/a $20 8pm";
    const result = reconcileCandidates(
      f.before,
      prepareSteveBatch(f.before, changed, 3000)
    );
    const policy = {
      inputSha256: hash(changed),
      ledgerRevision: ledgerDigest(f.before),
      reportSha256: steveFieldConflictDigest({
        ...result.report,
        replay: false,
      }),
      decisions: result.report.conflicts.map((c) => ({
        conflictSha256: steveFieldConflictDigest(c),
        action: "retain-existing" as const,
        reason: "Retain unverified lineup",
        evidenceUrl: "https://example.com/fixture",
      })),
    };
    expect(
      resolveSteveFields(
        f.before,
        result,
        hash(changed),
        ledgerDigest(f.before),
        steveFieldReviews([record(policy)])
      )
    ).toBe(true);
    expect(result.ledger.events[0].artistIds).toEqual(
      f.before.events[0].artistIds
    );
    expect(result.ledger.artists.map((a) => a.id)).toEqual(
      f.before.artists.map((a) => a.id)
    );
  });
  it("refuses incomplete coverage without deleting original conflicts", () => {
    const f = fixture();
    const conflicts = structuredClone(f.result.report.conflicts);
    f.policy.decisions.pop();
    expect(() =>
      resolveSteveFields(
        f.before,
        f.result,
        hash(f.input),
        ledgerDigest(f.before),
        steveFieldReviews([record(f.policy)])
      )
    ).toThrow();
    expect(f.result.report.conflicts).toEqual(conflicts);
  });
});
