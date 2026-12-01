import {
  inspectFridayRunObservation,
  safeFridayRunStageError,
} from "./friday-run-observation.js";
import { fridayDeliveryTimes } from "./weekly.js";
import { WEEKLY_RUN_STAGES, type WeeklyRunStage } from "./weekly-run-state.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";

type RunObservationInput = Parameters<typeof inspectFridayRunObservation>[0];
type RunAttentionInput = RunObservationInput & {
  nowEpochMs: number;
  maxEvidenceAgeMs: number;
};

const stageAttention = {
  blocked: {
    action: "review-stage",
    reason: "WEEKLY_STAGE_REVIEW_REQUIRED",
  },
  failed: {
    action: "inspect-failure-and-resume",
    reason: "WEEKLY_STAGE_FAILED",
  },
  running: {
    action: "reconcile-interrupted-stage",
    reason: "WEEKLY_STAGE_LEASE_INACTIVE",
  },
} as const;

type AttentionStatus = keyof typeof stageAttention;
interface RunAttentionFields {
  runId: string;
  revision: number;
  stage: WeeklyRunStage;
  stageStatus: AttentionStatus;
  reasonCode: string;
}

export interface FridayRunAttentionNotice extends RunAttentionFields {
  schemaVersion: 1;
  key: string;
  kind: "run-attention";
  editionId: string;
  action: (typeof stageAttention)[AttentionStatus]["action"];
}

function runAttentionNotice(
  editionId: string,
  { runId, revision, stage, stageStatus, reasonCode }: RunAttentionFields
): FridayRunAttentionNotice {
  const identity = { editionId, runId, revision, stage, stageStatus };
  return {
    schemaVersion: 1,
    key: `friday/${editionId}/stage/${sha256(canonicalJson(identity))}`,
    kind: "run-attention",
    ...identity,
    reasonCode,
    action: stageAttention[stageStatus].action,
  };
}

/** Restore the fields that cannot be derived from the stored key and status. */
export function readFridayRunAttentionNotice(
  key: string,
  json: string
): FridayRunAttentionNotice {
  const data: unknown = JSON.parse(json);
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw Error("INVALID_FRIDAY_RUN_ATTENTION_NOTICE");
  const { runId, revision, stage, stageStatus, reasonCode } =
    data as Partial<RunAttentionFields>;
  const [, editionId] = key.split("/");
  if (
    !editionId ||
    typeof runId !== "string" ||
    !/^[a-f0-9]{64}$/.test(runId) ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !stage ||
    !WEEKLY_RUN_STAGES.includes(stage) ||
    (stageStatus !== "running" &&
      stageStatus !== "failed" &&
      stageStatus !== "blocked") ||
    typeof reasonCode !== "string" ||
    reasonCode !==
      (safeFridayRunStageError(stageStatus, reasonCode) ??
        stageAttention[stageStatus].reason)
  )
    throw Error("INVALID_FRIDAY_RUN_ATTENTION_NOTICE");
  fridayDeliveryTimes(editionId);
  const fields = { runId, revision, stage, stageStatus, reasonCode };
  const notice = runAttentionNotice(editionId, fields);
  if (notice.key !== key || JSON.stringify(fields) !== json)
    throw Error("INVALID_FRIDAY_RUN_ATTENTION_NOTICE");
  return notice;
}

/** Preserve the existing outbox row size and derive duplicate fields on read. */
export function writeFridayRunAttentionNotice(
  notice: FridayRunAttentionNotice
): string {
  const { runId, revision, stage, stageStatus, reasonCode } = notice;
  const json = JSON.stringify({
    runId,
    revision,
    stage,
    stageStatus,
    reasonCode,
  });
  const verified = readFridayRunAttentionNotice(notice.key, json);
  if (canonicalJson(verified) !== canonicalJson(notice))
    throw Error("INVALID_FRIDAY_RUN_ATTENTION_NOTICE");
  return json;
}

function validTime(value: number): boolean {
  return (
    Number.isSafeInteger(value) &&
    value >= 0 &&
    Number.isFinite(new Date(value).getTime())
  );
}

/**
 * Plan attention for a fresh, named run snapshot after its production lease
 * stopped being active. A separate observer is needed for missed starts.
 */
export function planFridayRunAttention({
  nowEpochMs,
  maxEvidenceAgeMs,
  ...input
}: RunAttentionInput) {
  if (
    !validTime(nowEpochMs) ||
    !validTime(input.observedAtEpochMs) ||
    input.observedAtEpochMs > nowEpochMs ||
    !Number.isSafeInteger(maxEvidenceAgeMs) ||
    maxEvidenceAgeMs < 0
  )
    throw Error("INVALID_FRIDAY_RUN_ATTENTION_WINDOW");

  if (nowEpochMs - input.observedAtEpochMs > maxEvidenceAgeMs) return null;
  const observation = inspectFridayRunObservation(input);
  if (
    observation.status !== "recorded" ||
    observation.lease.status === "active" ||
    observation.stageStatus === "pending" ||
    observation.stageStatus === "succeeded"
  )
    return null;

  const { editionId, runId, revision, stage, stageStatus } = observation;
  return runAttentionNotice(editionId, {
    runId,
    revision,
    stage,
    stageStatus,
    reasonCode: observation.errorCode ?? stageAttention[stageStatus].reason,
  });
}
