import {
  decodeThirdSelectedLoadStartFrame,
  encodeThirdSelectedLoadStartFrame,
  type RecoveryGmailThirdSelectedLoadStartFrameInput,
} from "./recovery-gmail-selected-load-third-start-framing.js";
import {
  decodeThirdSelectedLoadResumeFrame,
  encodeThirdSelectedLoadResumeFrame,
} from "./recovery-gmail-selected-load-third-resume-framing.js";
import {
  decodeThirdSelectedLoadSuccessorFrame,
  encodeThirdSelectedLoadSuccessorFrame,
} from "./recovery-gmail-selected-load-third-successor-framing.js";
import {
  thirdBackupContinuationHeaderBytes as headerBytes,
  maxThirdSelectedLoadStartFrameBytes,
  maxThirdSelectedLoadResumeFrameBytes,
  maxThirdSelectedLoadSuccessorFrameBytes,
  maxThirdSelectedLoadBackupContinuationBytes,
  maxThirdSelectedLoadBackupContinuationFrameBytes,
} from "./recovery-gmail-selected-load-frame-limits.js";

export { maxThirdSelectedLoadBackupContinuationFrameBytes } from "./recovery-gmail-selected-load-frame-limits.js";

const magic = Buffer.from("ZGLB", "ascii");
export const recoveryGmailThirdBackupContinuationFramingVersion = 1;
export interface RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput extends RecoveryGmailThirdSelectedLoadStartFrameInput {
  resumeIntent?: Buffer;
  successor?: Buffer;
  continuation: Buffer;
}
function invalid(): never {
  throw Error("INVALID_RECOVERY_GMAIL_THIRD_BACKUP_CONTINUATION_FRAME");
}
/** Transport only; authentication and authority belong to the caller. */
export function encodeThirdSelectedLoadBackupContinuationFrame(
  supplied: RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput
): Buffer {
  if (!supplied || typeof supplied !== "object") return invalid();
  const prototype: unknown = Object.getPrototypeOf(supplied);
  const hasResume = Object.hasOwn(supplied, "resumeIntent");
  const hasSuccessor = Object.hasOwn(supplied, "successor");
  const names = [
    "input",
    "executionBaseline",
    "continuation",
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
    !Buffer.isBuffer(supplied.continuation) ||
    !supplied.continuation.length ||
    supplied.continuation.length > maxThirdSelectedLoadBackupContinuationBytes
  )
    return invalid();
  let inner: Buffer | undefined;
  try {
    const start = {
      input: supplied.input,
      executionBaseline: supplied.executionBaseline,
    };
    let mode: number;
    if (hasSuccessor) {
      if (
        !Buffer.isBuffer(supplied.resumeIntent) ||
        !Buffer.isBuffer(supplied.successor)
      )
        return invalid();
      mode = 2;
      inner = encodeThirdSelectedLoadSuccessorFrame({
        ...start,
        resumeIntent: supplied.resumeIntent,
        successor: supplied.successor,
      });
    } else if (hasResume) {
      if (!Buffer.isBuffer(supplied.resumeIntent)) return invalid();
      mode = 1;
      inner = encodeThirdSelectedLoadResumeFrame({
        ...start,
        resumeIntent: supplied.resumeIntent,
      });
    } else {
      mode = 0;
      inner = encodeThirdSelectedLoadStartFrame(start);
    }
    const header = Buffer.alloc(headerBytes);
    magic.copy(header);
    header.writeUInt8(recoveryGmailThirdBackupContinuationFramingVersion, 4);
    header.writeUInt8(mode, 5);
    header.writeUInt32BE(inner.length, 6);
    header.writeUInt32BE(supplied.continuation.length, 10);
    return Buffer.concat([header, inner, supplied.continuation]);
  } finally {
    inner?.fill(0);
  }
}
export function decodeThirdSelectedLoadBackupContinuationFrame(
  wire: Buffer
): RecoveryGmailThirdSelectedLoadBackupContinuationFrameInput {
  if (
    !Buffer.isBuffer(wire) ||
    wire.length < headerBytes ||
    wire.length > maxThirdSelectedLoadBackupContinuationFrameBytes ||
    !wire.subarray(0, 4).equals(magic) ||
    wire.readUInt8(4) !== recoveryGmailThirdBackupContinuationFramingVersion
  )
    return invalid();
  const mode = wire.readUInt8(5);
  const innerBytes = wire.readUInt32BE(6);
  const continuationBytes = wire.readUInt32BE(10);
  const limit =
    mode === 0
      ? maxThirdSelectedLoadStartFrameBytes
      : mode === 1
        ? maxThirdSelectedLoadResumeFrameBytes
        : mode === 2
          ? maxThirdSelectedLoadSuccessorFrameBytes
          : 0;
  if (
    !innerBytes ||
    innerBytes > limit ||
    !continuationBytes ||
    continuationBytes > maxThirdSelectedLoadBackupContinuationBytes ||
    wire.length !== headerBytes + innerBytes + continuationBytes
  )
    return invalid();
  const end = headerBytes + innerBytes;
  const inner = wire.subarray(headerBytes, end);
  const decoded =
    mode === 0
      ? decodeThirdSelectedLoadStartFrame(inner)
      : mode === 1
        ? decodeThirdSelectedLoadResumeFrame(inner)
        : decodeThirdSelectedLoadSuccessorFrame(inner);
  return { ...decoded, continuation: Buffer.from(wire.subarray(end)) };
}
