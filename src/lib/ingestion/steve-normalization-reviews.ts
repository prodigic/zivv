import { createHash } from "node:crypto";

/** Exact prepared-input and row binding for a reviewed data-quality heuristic. */
export interface SteveNormalizationReview {
  inputSha256: string;
  rowSha256: string;
  message: string;
  reason: string;
  evidenceUrl: string;
}
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const heuristic =
  /^(?:Artist name contains numbers: |Unusual capitalization in artist name: |Unusually long single-word artist name: |Possible concatenated artist name: |Event has \d+ artists - verify parsing is correct$)/;

/** Validate inert versioned decisions; duplicate/count-loss diagnostics remain unreviewable. */
export function steveNormalizationReviews(
  rules: unknown
): SteveNormalizationReview[] {
  if (!Array.isArray(rules)) throw new Error("INVALID_NORMALIZATION_REVIEW");
  const result: SteveNormalizationReview[] = [];
  const seen = new Set<string>();
  for (const rule of rules) {
    if (!rule || typeof rule !== "object" || !("normalizationReview" in rule))
      continue;
    const value: unknown = rule.normalizationReview;
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("INVALID_NORMALIZATION_REVIEW");
    const v = value as Record<string, unknown>;
    const keys = [
      "inputSha256",
      "rowSha256",
      "message",
      "reason",
      "evidenceUrl",
    ];
    if (
      rule.pattern !== "(?!)" ||
      rule.replacement !== "" ||
      Object.keys(v).length !== keys.length ||
      Object.keys(v).some((k) => !keys.includes(k)) ||
      keys.some((k) => typeof v[k] !== "string") ||
      !/^[a-f0-9]{64}$/.test(String(v.inputSha256)) ||
      !/^[a-f0-9]{64}$/.test(String(v.rowSha256)) ||
      !heuristic.test(String(v.message)) ||
      String(v.message).length > 2000 ||
      !String(v.reason).trim() ||
      String(v.reason).length > 2000
    )
      throw new Error("INVALID_NORMALIZATION_REVIEW");
    let url: URL;
    try {
      url = new URL(String(v.evidenceUrl));
    } catch {
      throw new Error("INVALID_NORMALIZATION_REVIEW");
    }
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password
    )
      throw new Error("INVALID_NORMALIZATION_REVIEW");
    const review = v as unknown as SteveNormalizationReview;
    const key = JSON.stringify([
      review.inputSha256,
      review.rowSha256,
      review.message,
    ]);
    if (seen.has(key)) throw new Error("INVALID_NORMALIZATION_REVIEW");
    seen.add(key);
    result.push(review);
  }
  return result;
}

/** Recognize only the retained decision without changing names, rows or counts. */
export function hasSteveNormalizationReview(
  input: string,
  warning: { rawText: string; message: string; type: string },
  reviews: readonly SteveNormalizationReview[]
): boolean {
  return (
    warning.type === "data-quality" &&
    heuristic.test(warning.message) &&
    reviews.some(
      (r) =>
        r.inputSha256 === digest(input) &&
        r.rowSha256 === digest(warning.rawText) &&
        r.message === warning.message
    )
  );
}
