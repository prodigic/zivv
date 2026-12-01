import {
  decodeThirdSelectedLoadBackupContinuationFrame,
  encodeThirdSelectedLoadBackupContinuationFrame,
  type RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput,
} from "./recovery-gmail-selected-load-third-backup-continuation-framing.js";
import {
  maxThirdSelectedLoadBackupContinuationFrameBytes,
  maxThirdSelectedLoadBackupNextFenceBytes,
  maxThirdSelectedLoadBackupNextFenceFrameBytes,
  thirdBackupNextFenceHeaderBytes as headerBytes,
} from "./recovery-gmail-selected-load-frame-limits.js";

export { maxThirdSelectedLoadBackupNextFenceFrameBytes } from "./recovery-gmail-selected-load-frame-limits.js";

const magic = Buffer.from("ZGLN", "ascii");
export const recoveryGmailThirdBackupNextFenceFramingVersion = 1;
export interface RecoveryGmailThirdSelectedLoadBackupNextFenceFrameInput extends RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput {
  nextFence: Buffer;
}
function invalid(): never {
  throw Error("INVALID_RECOVERY_GMAIL_THIRD_BACKUP_NEXT_FENCE_FRAME");
}
/** This frame transports bytes; it does not authenticate or authorize them. */
export function encodeThirdSelectedLoadBackupNextFenceFrame(
  supplied: RecoveryGmailThirdSelectedLoadBackupNextFenceFrameInput
): Buffer {
  if (!supplied || typeof supplied !== "object") return invalid();
  const prototype: unknown = Object.getPrototypeOf(supplied);
  const hasResume = Object.hasOwn(supplied, "resumeIntent");
  const hasSuccessor = Object.hasOwn(supplied, "successor");
  const names = [
    "input",
    "executionBaseline",
    "continuation",
    "nextFence",
    ...(hasResume ? ["resumeIntent"] : []),
    ...(hasSuccessor ? ["successor"] : []),
  ];
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    (hasSuccessor && !hasResume) ||
    Reflect.ownKeys(supplied).length !== names.length ||
    names.some((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(supplied, name);
      return !descriptor?.enumerable || !Object.hasOwn(descriptor, "value");
    }) ||
    !Buffer.isBuffer(supplied.nextFence) ||
    !supplied.nextFence.length ||
    supplied.nextFence.length > maxThirdSelectedLoadBackupNextFenceBytes
  )
    return invalid();
  let inner: Buffer | undefined;
  try {
    const predecessor: RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput =
      {
        input: supplied.input,
        executionBaseline: supplied.executionBaseline,
        continuation: supplied.continuation,
        ...(hasResume ? { resumeIntent: supplied.resumeIntent } : {}),
        ...(hasSuccessor ? { successor: supplied.successor } : {}),
      };
    inner = encodeThirdSelectedLoadBackupContinuationFrame(predecessor);
    const header = Buffer.alloc(headerBytes);
    magic.copy(header);
    header.writeUInt8(recoveryGmailThirdBackupNextFenceFramingVersion, 4);
    header.writeUInt32BE(inner.length, 5);
    header.writeUInt32BE(supplied.nextFence.length, 9);
    return Buffer.concat([header, inner, supplied.nextFence]);
  } finally {
    inner?.fill(0);
  }
}
export function decodeThirdSelectedLoadBackupNextFenceFrame(
  wire: Buffer
): RecoveryGmailThirdSelectedLoadBackupNextFenceFrameInput {
  if (
    !Buffer.isBuffer(wire) ||
    wire.length < headerBytes ||
    wire.length > maxThirdSelectedLoadBackupNextFenceFrameBytes ||
    !wire.subarray(0, 4).equals(magic) ||
    wire.readUInt8(4) !== recoveryGmailThirdBackupNextFenceFramingVersion
  )
    return invalid();
  const innerBytes = wire.readUInt32BE(5);
  const fenceBytes = wire.readUInt32BE(9);
  if (
    !innerBytes ||
    innerBytes > maxThirdSelectedLoadBackupContinuationFrameBytes ||
    !fenceBytes ||
    fenceBytes > maxThirdSelectedLoadBackupNextFenceBytes ||
    wire.length !== headerBytes + innerBytes + fenceBytes
  )
    return invalid();
  const end = headerBytes + innerBytes;
  const predecessor = decodeThirdSelectedLoadBackupContinuationFrame(
    wire.subarray(headerBytes, end)
  );
  return { ...predecessor, nextFence: Buffer.from(wire.subarray(end)) };
}
