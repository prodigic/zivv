import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hasSteveNormalizationReview,
  steveNormalizationReviews,
} from "../../lib/ingestion/steve-normalization-reviews.js";
import { prepareSteveBatch } from "../../lib/ingestion/imports.js";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import { normalizeLatestContent } from "../../lib/etl/latest-content.js";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const input = "jan 2 2027 U2 at Test Room, Oakland a/a $20 8pm\n";
const row = input.trim();
const message = 'Artist name contains numbers: "U2" - verify this is correct';
const warning = { rawText: row, message, type: "data-quality" };
const decision = {
  inputSha256: hash(normalizeLatestContent(input)),
  rowSha256: hash(row),
  message,
  reason:
    "Explicit synthetic fixture verifies the named performer and full bill.",
  evidenceUrl: "https://example.com/fixture",
};
const record = {
  pattern: "(?!)",
  replacement: "",
  normalizationReview: decision,
};
describe("exact normalization review decisions", () => {
  afterEach(() => vi.restoreAllMocks());
  it("accepts an inert source-versioned record and only its exact warning", () => {
    const reviews = steveNormalizationReviews([record]);
    expect(
      hasSteveNormalizationReview(
        normalizeLatestContent(input),
        warning,
        reviews
      )
    ).toBe(true);
    for (const w of [
      { ...warning, message: message + " changed" },
      { ...warning, rawText: row + " changed" },
      { ...warning, type: "parse" },
    ])
      expect(
        hasSteveNormalizationReview(normalizeLatestContent(input), w, reviews)
      ).toBe(false);
    expect(
      hasSteveNormalizationReview(
        normalizeLatestContent(input + "\nchanged"),
        warning,
        reviews
      )
    ).toBe(false);
  });
  it.each([
    { ...record, pattern: ".*" },
    { ...record, replacement: "changed" },
    { ...record, normalizationReview: { ...decision, reason: "" } },
    { ...record, normalizationReview: { ...decision, rowSha256: "bad" } },
    {
      ...record,
      normalizationReview: { ...decision, evidenceUrl: "http://example.com" },
    },
    {
      ...record,
      normalizationReview: {
        ...decision,
        evidenceUrl: "https://user:pass@example.com",
      },
    },
    {
      ...record,
      normalizationReview: { ...decision, message: "Duplicate event removed" },
    },
    { ...record, normalizationReview: { ...decision, unknown: true } },
    { ...record, normalizationReview: { ...decision, rowSha256: 12 } },
  ])("rejects malformed or rewriting authority %#", (bad) =>
    expect(() => steveNormalizationReviews([bad])).toThrow(
      "INVALID_NORMALIZATION_REVIEW"
    )
  );
  it("rejects duplicate records", () =>
    expect(() => steveNormalizationReviews([record, record])).toThrow());
  it("requires review for the original unknown-name heuristic and changes no candidate semantics", () => {
    vi.spyOn(Date, "now").mockReturnValue(2000);
    const ledger = bootstrapLedger(
      { events: [], artists: [], venues: [] },
      1000
    );
    expect(() =>
      prepareSteveBatch(
        ledger,
        input,
        2000,
        {},
        { requireCompleteNormalization: true }
      )
    ).toThrow("CORE_RECONCILIATION_REQUIRED");
    const result = prepareSteveBatch(
      ledger,
      input,
      2000,
      {},
      {
        requireCompleteNormalization: true,
        normalizationReviews: steveNormalizationReviews([record]),
      }
    );
    const ordinary = prepareSteveBatch(ledger, input, 2000);
    expect(result).toEqual(ordinary);
    expect(result.events).toHaveLength(1);
    expect(result.artists[0].name).toBe("U2");
  });
  it("cannot authorize duplicate bill normalization loss", () => {
    const source = input + input;
    const ledger = bootstrapLedger(
      { events: [], artists: [], venues: [] },
      1000
    );
    expect(() =>
      prepareSteveBatch(
        ledger,
        source,
        2000,
        {},
        {
          requireCompleteNormalization: true,
          normalizationReviews: steveNormalizationReviews([record]),
        }
      )
    ).toThrow("CORE_RECONCILIATION_REQUIRED");
  });
});
