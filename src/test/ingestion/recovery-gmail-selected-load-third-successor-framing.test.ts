import { expect, it, vi } from "vitest";
import {
  encodeThirdSelectedLoadSuccessorFrame as encode,
  decodeThirdSelectedLoadSuccessorFrame as decode,
  maxThirdSelectedLoadSuccessorFrameBytes,
  recoveryGmailThirdSuccessorFramingVersion,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-successor-framing.js";
import {
  encodeThirdSelectedLoadResumeFrame,
  maxThirdSelectedLoadResumeFrameBytes,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-framing.js";
import { maxThirdSelectedLoadRetrySuccessorBytes } from "../../lib/ingestion/recovery-gmail-selected-load-third-retry-successor.js";
const fixture = () => ({
  input: {
    family: {
      prior: {
        archive: Buffer.from("archive"),
        retirementReceipt: Buffer.from("receipt"),
        recoveryKey: Buffer.alloc(32, 7),
        destination: "/fixture/runtime",
        npmCli: "/fixture/npm-cli.js",
        selector: {
          batchId: "a".repeat(64),
          messageId: "a1",
          rawSha256: "b".repeat(64),
          receiptId: "c".repeat(64),
        },
      },
      next: {
        batchId: "a".repeat(64),
        messageId: "a2",
        rawSha256: "d".repeat(64),
        receiptId: "e".repeat(64),
      },
      admission: Buffer.from("second admission"),
    },
    third: {
      batchId: "a".repeat(64),
      messageId: "a3",
      rawSha256: "f".repeat(64),
      receiptId: "1".repeat(64),
    },
    admission: Buffer.from("third admission"),
  },
  executionBaseline: Buffer.from("baseline"),
  resumeIntent: Buffer.from("intent"),
  successor: Buffer.from("successor"),
});

it("nests the resume frame and owns every private buffer", () => {
  const value = fixture();
  const wire = encode(value);
  expect(wire.subarray(0, 4).toString()).toBe("ZGLX");
  expect(wire[4]).toBe(recoveryGmailThirdSuccessorFramingVersion);
  expect(wire[4]).toBe(1);
  const length = wire.readUInt32BE(5);
  expect(wire.subarray(13, 13 + length)).toEqual(
    encodeThirdSelectedLoadResumeFrame({
      input: value.input,
      executionBaseline: value.executionBaseline,
      resumeIntent: value.resumeIntent,
    })
  );
  const decoded = decode(wire);
  expect(decoded).toEqual(value);
  value.successor.fill(0);
  value.resumeIntent.fill(0);
  value.executionBaseline.fill(0);
  value.input.family.prior.recoveryKey.fill(0);
  wire.fill(0);
  expect(decoded.successor.toString()).toBe("successor");
  expect(decoded.resumeIntent.toString()).toBe("intent");
  expect(decoded.executionBaseline.toString()).toBe("baseline");
  expect(decoded.input.family.prior.recoveryKey).toEqual(Buffer.alloc(32, 7));
});

it("rejects malformed, oversized, and inconsistent frames without logging secrets", () => {
  const log = vi.spyOn(console, "log");
  const error = vi.spyOn(console, "error");
  try {
    const wire = encode(fixture());
    for (const offset of [0, 4, 13]) {
      const bad = Buffer.from(wire);
      bad[offset] ^= 1;
      expect(() => decode(bad)).toThrow();
    }
    for (const [offset, sizes] of [
      [5, [0, maxThirdSelectedLoadResumeFrameBytes + 1, 0xffffffff]],
      [9, [0, maxThirdSelectedLoadRetrySuccessorBytes + 1, 0xffffffff]],
    ] as const)
      for (const size of sizes) {
        const bad = Buffer.from(wire);
        bad.writeUInt32BE(size, offset);
        expect(() => decode(bad)).toThrow();
      }
    for (const bad of [
      wire.subarray(0, 12),
      wire.subarray(0, wire.length - 1),
      Buffer.concat([wire, Buffer.from([0])]),
      Buffer.alloc(maxThirdSelectedLoadSuccessorFrameBytes + 1),
    ])
      expect(() => decode(bad)).toThrow();
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});

it("bounds the successor and refuses accessors and extra properties", () => {
  const value = fixture();
  expect(
    decode(
      encode({
        ...value,
        successor: Buffer.alloc(maxThirdSelectedLoadRetrySuccessorBytes, 1),
      })
    ).successor.length
  ).toBe(maxThirdSelectedLoadRetrySuccessorBytes);
  for (const size of [0, maxThirdSelectedLoadRetrySuccessorBytes + 1])
    expect(() => encode({ ...value, successor: Buffer.alloc(size) })).toThrow();
  const extra = { ...value, extra: true };
  expect(() => encode(extra)).toThrow();
  expect(() => encode({ ...value, [Symbol("extra")]: true })).toThrow();
  for (const name of [
    "input",
    "executionBaseline",
    "resumeIntent",
    "successor",
  ]) {
    const getter = vi.fn();
    expect(() =>
      encode(Object.defineProperty(fixture(), name, { get: getter }))
    ).toThrow();
    expect(getter).not.toHaveBeenCalled();
  }
});
