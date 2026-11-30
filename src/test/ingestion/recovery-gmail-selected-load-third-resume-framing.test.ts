import { expect, it, vi } from "vitest";
import {
  encodeThirdSelectedLoadResumeFrame as encode,
  decodeThirdSelectedLoadResumeFrame as decode,
  maxThirdSelectedLoadResumeFrameBytes,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-framing.js";
import { encodeThirdSelectedLoadStartFrame } from "../../lib/ingestion/recovery-gmail-selected-load-third-start-framing.js";
import { maxThirdSelectedLoadResumeIntentBytes } from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js";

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
});

it("composes the start frame and owns private buffers", () => {
  const value = fixture();
  const wire = encode(value);
  expect(wire.subarray(0, 4).toString()).toBe("ZGLR");
  expect(wire[4]).toBe(1);
  const startLength = wire.readUInt32BE(5);
  expect(wire.subarray(13, 13 + startLength)).toEqual(
    encodeThirdSelectedLoadStartFrame({
      input: value.input,
      executionBaseline: value.executionBaseline,
    })
  );
  const decoded = decode(wire);
  expect(decoded).toEqual(value);
  value.resumeIntent.fill(0);
  value.executionBaseline.fill(0);
  value.input.family.prior.recoveryKey.fill(0);
  wire.fill(0);
  expect(decoded.resumeIntent.toString()).toBe("intent");
  expect(decoded.executionBaseline.toString()).toBe("baseline");
  expect(decoded.input.family.prior.recoveryKey).toEqual(Buffer.alloc(32, 7));
});

it("rejects malformed outer frames and nested frames", () => {
  const wire = encode(fixture());
  for (const offset of [0, 4, 13]) {
    const bad = Buffer.from(wire);
    bad[offset] ^= 1;
    expect(() => decode(bad)).toThrow();
  }
  for (const offset of [5, 9])
    for (const size of [0, 0xffffffff]) {
      const bad = Buffer.from(wire);
      bad.writeUInt32BE(size, offset);
      expect(() => decode(bad)).toThrow();
    }
  for (const bad of [
    wire.subarray(0, 12),
    wire.subarray(0, wire.length - 1),
    Buffer.concat([wire, Buffer.from([0])]),
    Buffer.alloc(maxThirdSelectedLoadResumeFrameBytes + 1),
  ])
    expect(() => decode(bad)).toThrow();
});

it("bounds the intent and refuses hostile input shapes without invoking getters", () => {
  const value = fixture();
  expect(
    decode(
      encode({
        ...value,
        resumeIntent: Buffer.alloc(maxThirdSelectedLoadResumeIntentBytes, 1),
      })
    ).resumeIntent.length
  ).toBe(maxThirdSelectedLoadResumeIntentBytes);
  for (const size of [0, maxThirdSelectedLoadResumeIntentBytes + 1])
    expect(() =>
      encode({ ...value, resumeIntent: Buffer.alloc(size) })
    ).toThrow();
  const extra = { ...value, extra: true };
  expect(() => encode(extra)).toThrow();
  expect(() => encode({ ...value, [Symbol("extra")]: true })).toThrow();
  const getter = vi.fn();
  expect(() =>
    encode(Object.defineProperty(fixture(), "resumeIntent", { get: getter }))
  ).toThrow();
  expect(getter).not.toHaveBeenCalled();
});
