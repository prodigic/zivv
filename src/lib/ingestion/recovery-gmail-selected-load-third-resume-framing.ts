import {
  decodeThirdSelectedLoadStartFrame,
  encodeThirdSelectedLoadStartFrame,
  type RecoveryGmailThirdSelectedLoadStartFrameInput,
} from "./recovery-gmail-selected-load-third-start-framing.js";
import {
  thirdSelectedLoadEvidenceHeaderBytes as headerBytes,
  maxThirdSelectedLoadStartFrameBytes,
  maxThirdSelectedLoadResumeIntentBytes,
  maxThirdSelectedLoadResumeFrameBytes,
} from "./recovery-gmail-selected-load-frame-limits.js";

export { maxThirdSelectedLoadResumeFrameBytes } from "./recovery-gmail-selected-load-frame-limits.js";

const magic = Buffer.from("ZGLR", "ascii");
export const recoveryGmailThirdResumeFramingVersion = 1;
export interface RecoveryGmailThirdSelectedLoadResumeFrameInput extends RecoveryGmailThirdSelectedLoadStartFrameInput {
  resumeIntent: Buffer;
}
function invalid(): never {
  throw Error("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_RESUME_FRAME");
}
export function encodeThirdSelectedLoadResumeFrame(
  supplied: RecoveryGmailThirdSelectedLoadResumeFrameInput
): Buffer {
  if (!supplied || typeof supplied !== "object") return invalid();
  const prototype: unknown = Object.getPrototypeOf(supplied);
  const names = ["input", "executionBaseline", "resumeIntent"];
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Reflect.ownKeys(supplied).length !== names.length ||
    names.some((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(supplied, name);
      return !descriptor?.enumerable || !Object.hasOwn(descriptor, "value");
    }) ||
    !Buffer.isBuffer(supplied.resumeIntent) ||
    !supplied.resumeIntent.length ||
    supplied.resumeIntent.length > maxThirdSelectedLoadResumeIntentBytes
  )
    return invalid();
  let start: Buffer | undefined;
  try {
    start = encodeThirdSelectedLoadStartFrame({
      input: supplied.input,
      executionBaseline: supplied.executionBaseline,
    });
    const header = Buffer.alloc(headerBytes);
    magic.copy(header);
    header.writeUInt8(recoveryGmailThirdResumeFramingVersion, 4);
    header.writeUInt32BE(start.length, 5);
    header.writeUInt32BE(supplied.resumeIntent.length, 9);
    return Buffer.concat([header, start, supplied.resumeIntent]);
  } finally {
    start?.fill(0);
  }
}
/** Own private input buffers; the retained installer verifies the intent. */
export function decodeThirdSelectedLoadResumeFrame(
  wire: Buffer
): RecoveryGmailThirdSelectedLoadResumeFrameInput {
  if (
    !Buffer.isBuffer(wire) ||
    wire.length < headerBytes ||
    wire.length > maxThirdSelectedLoadResumeFrameBytes ||
    !wire.subarray(0, 4).equals(magic) ||
    wire.readUInt8(4) !== recoveryGmailThirdResumeFramingVersion
  )
    return invalid();
  const startBytes = wire.readUInt32BE(5);
  const intentBytes = wire.readUInt32BE(9);
  if (
    !startBytes ||
    startBytes > maxThirdSelectedLoadStartFrameBytes ||
    !intentBytes ||
    intentBytes > maxThirdSelectedLoadResumeIntentBytes ||
    wire.length !== headerBytes + startBytes + intentBytes
  )
    return invalid();
  const end = headerBytes + startBytes;
  const start = decodeThirdSelectedLoadStartFrame(
    wire.subarray(headerBytes, end)
  );
  return { ...start, resumeIntent: Buffer.from(wire.subarray(end)) };
}
