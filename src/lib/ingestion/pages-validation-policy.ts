/** Closed source-versioned validation contracts; never infer topology from available green runs. */
export const LEGACY_PARTITIONS = Object.freeze([
  "native-1",
  "native-2",
  "native-3",
  "native-4",
  "core-1",
  "core-2",
]);
export const CURRENT_PARTITIONS = Object.freeze([
  ...LEGACY_PARTITIONS.slice(0, 4),
  "recovery-1",
  "recovery-2",
  "recovery-3",
  "recovery-4",
  ...LEGACY_PARTITIONS.slice(4),
]);
export type PagesValidationPolicy = {
  kind: "legacy-six" | "dual-ten" | "same-run-v2";
  partitions: readonly string[];
};
export function parsePagesValidationPolicy(
  status: number,
  value?: unknown
): PagesValidationPolicy {
  if (status === 404)
    return { kind: "legacy-six", partitions: LEGACY_PARTITIONS };
  if (
    status !== 200 ||
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  )
    throw Error("PAGES_VALIDATION_POLICY_REFUSED");
  const data = value as Record<string, unknown>;
  if (JSON.stringify(data.partitions) !== JSON.stringify(CURRENT_PARTITIONS))
    throw Error("PAGES_VALIDATION_POLICY_REFUSED");
  if (data.schemaVersion === 1)
    return { kind: "dual-ten", partitions: CURRENT_PARTITIONS };
  if (
    data.schemaVersion === 2 &&
    data.topology === "same-run" &&
    Object.keys(data).sort().join(",") === "partitions,schemaVersion,topology"
  )
    return { kind: "same-run-v2", partitions: CURRENT_PARTITIONS };
  throw Error("PAGES_VALIDATION_POLICY_REFUSED");
}
export function sameRunPagesArtifactName(runId: number, attempt: number) {
  if (
    !Number.isSafeInteger(runId) ||
    runId < 1 ||
    !Number.isSafeInteger(attempt) ||
    attempt < 1
  )
    throw Error("PAGES_VALIDATION_POLICY_REFUSED");
  return `github-pages-${runId}-${attempt}`;
}
export function sameRunProducerArtifactName(runId: number, attempt: number) {
  sameRunPagesArtifactName(runId, attempt);
  return `pages-proof-${runId}-${attempt}`;
}
