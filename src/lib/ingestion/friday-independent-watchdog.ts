import { sign, verify, type KeyObject } from "node:crypto";
import type { FridayMonitorEvaluation } from "./friday-monitor-evidence.js";
import { canonicalJson } from "./sqlite-store.js";
import { fridayDeliveryTimes } from "./weekly.js";

interface WatchdogInput {
  bytes: Buffer;
  publicKey: KeyObject;
  editionId: string;
  expectedStartEpochMs: number;
  nowEpochMs: number;
  maxEvidenceAgeMs: number;
}

const kind = "zivv-friday-independent-watchdog";
const domain = kind + "/v1\0";

function invalid(): never {
  throw Error("FRIDAY_WATCHDOG_OBSERVATION_UNVERIFIED");
}

function validInstant(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    Number.isFinite(new Date(value).getTime())
  );
}

export interface FridayWatchdogTarget {
  editionId: string;
  expectedStartEpochMs: number;
}

type StartRegistryCoverage =
  | { status: "started" | "not-started"; coveredThroughEpochMs: number }
  | { status: "unknown"; coveredThroughEpochMs: null };

export type FridayStartRegistryObservation = FridayWatchdogTarget &
  StartRegistryCoverage;

/** Sign a single exact observation made through the independently configured registry. */
export async function collectSignedFridayWatchdogObservation({
  editionId,
  expectedStartEpochMs,
  signer,
  readRegistry,
  clock = Date.now,
}: FridayWatchdogTarget & {
  signer: KeyObject;
  readRegistry: (
    target: FridayWatchdogTarget
  ) => Promise<FridayStartRegistryObservation>;
  clock?: () => number;
}): Promise<Buffer> {
  const fail = (): never => {
    throw Error("FRIDAY_WATCHDOG_OBSERVATION_CANNOT_SIGN");
  };
  fridayDeliveryTimes(editionId);
  if (
    !validInstant(expectedStartEpochMs) ||
    signer.type !== "private" ||
    signer.asymmetricKeyType !== "ed25519" ||
    typeof readRegistry !== "function"
  )
    return fail();

  let observation: FridayStartRegistryObservation;
  try {
    observation = await readRegistry({ editionId, expectedStartEpochMs });
  } catch {
    observation = {
      editionId,
      expectedStartEpochMs,
      status: "unknown",
      coveredThroughEpochMs: null,
    };
  }
  const observedAtEpochMs = clock();
  if (
    !observation ||
    Object.keys(observation).length !== 4 ||
    observation.editionId !== editionId ||
    observation.expectedStartEpochMs !== expectedStartEpochMs ||
    !validInstant(observedAtEpochMs) ||
    (observation.status !== "started" &&
      observation.status !== "not-started" &&
      observation.status !== "unknown") ||
    (observation.status === "unknown"
      ? observation.coveredThroughEpochMs !== null
      : !validInstant(observation.coveredThroughEpochMs) ||
        observation.coveredThroughEpochMs > observedAtEpochMs)
  )
    return fail();

  const body = {
    kind,
    version: 1,
    editionId,
    expectedStartEpochMs,
    observedAtEpochMs,
    coveredThroughEpochMs: observation.coveredThroughEpochMs,
    status: observation.status,
  };
  const signature = sign(
    null,
    Buffer.from(domain + canonicalJson(body)),
    signer
  ).toString("hex");
  return Buffer.from(canonicalJson({ ...body, signature }) + "\n");
}

/** Authenticate one exact observation from the separately configured watchdog.
 * The issuer is responsible for observing the start registry independently. */
export function readVerifiedFridayWatchdogEvidence({
  bytes,
  publicKey,
  editionId,
  expectedStartEpochMs,
  nowEpochMs,
  maxEvidenceAgeMs,
}: WatchdogInput): FridayMonitorEvaluation {
  try {
    if (
      !Buffer.isBuffer(bytes) ||
      bytes.length === 0 ||
      bytes.length > 4096 ||
      publicKey.type !== "public" ||
      publicKey.asymmetricKeyType !== "ed25519"
    )
      return invalid();
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    );
    if (!value || typeof value !== "object" || Array.isArray(value))
      return invalid();
    const fields = value as Record<string, unknown>;
    const { status, observedAtEpochMs, coveredThroughEpochMs, signature } =
      fields;
    if (
      fields.kind !== kind ||
      fields.version !== 1 ||
      fields.editionId !== editionId ||
      fields.expectedStartEpochMs !== expectedStartEpochMs ||
      !validInstant(expectedStartEpochMs) ||
      !validInstant(observedAtEpochMs) ||
      !validInstant(nowEpochMs) ||
      observedAtEpochMs > nowEpochMs ||
      !Number.isSafeInteger(maxEvidenceAgeMs) ||
      maxEvidenceAgeMs < 0 ||
      (status !== "started" &&
        status !== "not-started" &&
        status !== "unknown") ||
      (status === "unknown"
        ? coveredThroughEpochMs !== null
        : !validInstant(coveredThroughEpochMs) ||
          coveredThroughEpochMs > observedAtEpochMs) ||
      typeof signature !== "string" ||
      signature.length !== 128 ||
      !/^[a-f0-9]{128}$/.test(signature)
    )
      return invalid();

    const body = {
      kind,
      version: 1,
      editionId,
      expectedStartEpochMs,
      observedAtEpochMs,
      coveredThroughEpochMs,
      status,
    };
    const payload = canonicalJson(body);
    if (
      !bytes.equals(
        Buffer.from(canonicalJson({ ...body, signature }) + "\n")
      ) ||
      !verify(
        null,
        Buffer.from(domain + payload),
        publicKey,
        Buffer.from(signature, "hex")
      )
    )
      return invalid();

    return {
      editionId,
      nowEpochMs,
      maxEvidenceAgeMs,
      evidence: {
        kind: "independent-watchdog",
        status,
        expectedStartEpochMs,
        observedAtEpochMs: validInstant(coveredThroughEpochMs)
          ? coveredThroughEpochMs
          : observedAtEpochMs,
      },
    };
  } catch {
    return invalid();
  }
}
