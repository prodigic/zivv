import {
  decodeThirdSelectedLoadResumeFrame,
  encodeThirdSelectedLoadResumeFrame,
  type RecoveryGmailThirdSelectedLoadResumeFrameInput,
} from "./recovery-gmail-selected-load-third-resume-framing.js";
import {
  thirdSelectedLoadEvidenceHeaderBytes as headerBytes,
  maxThirdSelectedLoadResumeFrameBytes,
  maxThirdSelectedLoadRetrySuccessorBytes,
  maxThirdSelectedLoadSuccessorFrameBytes,
} from "./recovery-gmail-selected-load-frame-limits.js";

export { maxThirdSelectedLoadSuccessorFrameBytes } from "./recovery-gmail-selected-load-frame-limits.js";

const magic = Buffer.from("ZGLX", "ascii");
export const recoveryGmailThirdSuccessorFramingVersion = 1;
export interface RecoveryGmailThirdSelectedLoadSuccessorFrameInput extends RecoveryGmailThirdSelectedLoadResumeFrameInput {
  successor: Buffer;
}
function invalid(): never {
  throw Error("INVALID_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_SUCCESSOR_FRAME");
}
export function encodeThirdSelectedLoadSuccessorFrame(
  supplied: RecoveryGmailThirdSelectedLoadSuccessorFrameInput
): Buffer {
  if (!supplied || typeof supplied !== "object") return invalid();
  const prototype: unknown = Object.getPrototypeOf(supplied);
  const names = ["input", "executionBaseline", "resumeIntent", "successor"];
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Reflect.ownKeys(supplied).length !== names.length ||
    names.some((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(supplied, name);
      return !descriptor?.enumerable || !Object.hasOwn(descriptor, "value");
    }) ||
    !Buffer.isBuffer(supplied.successor) ||
    !supplied.successor.length ||
    supplied.successor.length > maxThirdSelectedLoadRetrySuccessorBytes
  )
    return invalid();
  let resume: Buffer | undefined;
  try {
    resume = encodeThirdSelectedLoadResumeFrame({
      input: supplied.input,
      executionBaseline: supplied.executionBaseline,
      resumeIntent: supplied.resumeIntent,
    });
    const header = Buffer.alloc(headerBytes);
    magic.copy(header);
    header.writeUInt8(recoveryGmailThirdSuccessorFramingVersion, 4);
    header.writeUInt32BE(resume.length, 5);
    header.writeUInt32BE(supplied.successor.length, 9);
    return Buffer.concat([header, resume, supplied.successor]);
  } finally {
    resume?.fill(0);
  }
}
/** Own private input buffers; the retained installer verifies the successor. */
export function decodeThirdSelectedLoadSuccessorFrame(
  wire: Buffer
): RecoveryGmailThirdSelectedLoadSuccessorFrameInput {
  if (
    !Buffer.isBuffer(wire) ||
    wire.length < headerBytes ||
    wire.length > maxThirdSelectedLoadSuccessorFrameBytes ||
    !wire.subarray(0, 4).equals(magic) ||
    wire.readUInt8(4) !== recoveryGmailThirdSuccessorFramingVersion
  )
    return invalid();
  const resumeBytes = wire.readUInt32BE(5);
  const successorBytes = wire.readUInt32BE(9);
  if (
    !resumeBytes ||
    resumeBytes > maxThirdSelectedLoadResumeFrameBytes ||
    !successorBytes ||
    successorBytes > maxThirdSelectedLoadRetrySuccessorBytes ||
    wire.length !== headerBytes + resumeBytes + successorBytes
  )
    return invalid();
  const end = headerBytes + resumeBytes;
  const resume = decodeThirdSelectedLoadResumeFrame(
    wire.subarray(headerBytes, end)
  );
  return { ...resume, successor: Buffer.from(wire.subarray(end)) };
}
