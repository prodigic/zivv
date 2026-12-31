import { fridayDeliveryTimes } from "./weekly.js";

const reasons = [
  "GMAIL_TRANSPORT_FAILED",
  "GMAIL_RETRYABLE_FAILURE",
  "GMAIL_AUTH_TRANSPORT_FAILED",
  "GMAIL_AUTH_RETRYABLE_FAILURE",
  "GMAIL_CREDENTIAL_STORAGE_BUSY",
  "FRIDAY_GMAIL_WORKER_FAILED",
] as const;
export type FridayAcquisitionReason = (typeof reasons)[number];
export interface FridayAcquisitionAttentionNotice {
  schemaVersion: 1;
  kind: "acquisition-attention";
  key: string;
  editionId: string;
  reasonCode: FridayAcquisitionReason;
}
/** Keep provider details out of operator diagnostics and notice identities. */
export function safeFridayAcquisitionReason(
  code: string
): FridayAcquisitionReason {
  return (
    reasons.find((reason) => reason === code) ?? "FRIDAY_GMAIL_WORKER_FAILED"
  );
}
/** One durable notice per edition and actionable failure category. */
export function fridayAcquisitionAttention(
  editionId: string,
  code: string
): FridayAcquisitionAttentionNotice {
  fridayDeliveryTimes(editionId);
  const reasonCode = safeFridayAcquisitionReason(code);
  return {
    schemaVersion: 1,
    kind: "acquisition-attention",
    key: `friday/${editionId}/acquisition/${reasonCode}`,
    editionId,
    reasonCode,
  };
}
export function readFridayAcquisitionAttention(
  key: string,
  value: unknown
): FridayAcquisitionAttentionNotice {
  if (typeof value !== "string")
    throw Error("INVALID_FRIDAY_ACQUISITION_NOTICE");
  const data: unknown = JSON.parse(value);
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw Error("INVALID_FRIDAY_ACQUISITION_NOTICE");
  const { editionId, reasonCode } =
    data as Partial<FridayAcquisitionAttentionNotice>;
  if (typeof editionId !== "string" || typeof reasonCode !== "string")
    throw Error("INVALID_FRIDAY_ACQUISITION_NOTICE");
  const expected = fridayAcquisitionAttention(editionId, reasonCode);
  if (expected.key !== key || JSON.stringify(expected) !== value)
    throw Error("INVALID_FRIDAY_ACQUISITION_NOTICE");
  return expected;
}
