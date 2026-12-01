import { expect, it, vi } from "vitest";
import {
  encodeThirdSelectedLoadBackupContinuationFrame as encode,
  decodeThirdSelectedLoadBackupContinuationFrame as decode,
  maxThirdSelectedLoadBackupContinuationFrameBytes,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-continuation-framing.js";
import { maxThirdSelectedLoadBackupContinuationBytes } from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-continuation.js";
import {
  decodeThirdSelectedLoadBackupNextFenceFrame as decodeNextFence,
  encodeThirdSelectedLoadBackupNextFenceFrame as encodeNextFence,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-backup-next-fence-framing.js";
import { maxThirdSelectedLoadBackupNextFenceBytes } from "../../lib/ingestion/recovery-gmail-selected-load-frame-limits.js";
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
  continuation: Buffer.from("continuation"),
});

it("round trips all three canonical modes with independently owned buffers", () => {
  for (const extra of [
    {},
    { resumeIntent: Buffer.from("intent") },
    {
      resumeIntent: Buffer.from("intent"),
      successor: Buffer.from("successor"),
    },
  ]) {
    const value = { ...fixture(), ...extra };
    const wire = encode(value);
    expect(wire.subarray(0, 4).toString()).toBe("ZGLB");
    expect(wire[4]).toBe(1);
    expect(wire[5]).toBe(
      "successor" in extra ? 2 : "resumeIntent" in extra ? 1 : 0
    );
    const decoded = decode(wire);
    expect(decoded).toEqual(value);
    value.continuation.fill(0);
    value.input.family.prior.recoveryKey.fill(0);
    wire.fill(0);
    expect(decoded.continuation.toString()).toBe("continuation");
    expect(decoded.input.family.prior.recoveryKey).toEqual(Buffer.alloc(32, 7));
  }
});
it("rejects invalid modes, nested frames, lengths and trailing bytes", () => {
  const wire = encode(fixture());
  for (const [offset, value] of [
    [0, 0],
    [4, 2],
    [5, 1],
    [5, 3],
    [14, 0],
  ] as const) {
    const bad = Buffer.from(wire);
    bad[offset] = value;
    expect(() => decode(bad)).toThrow();
  }
  for (const offset of [6, 10])
    for (const size of [0, 0xffffffff]) {
      const bad = Buffer.from(wire);
      bad.writeUInt32BE(size, offset);
      expect(() => decode(bad)).toThrow();
    }
  for (const bad of [
    wire.subarray(0, 13),
    wire.subarray(0, wire.length - 1),
    Buffer.concat([wire, Buffer.from([0])]),
    Buffer.alloc(maxThirdSelectedLoadBackupContinuationFrameBytes + 1),
  ])
    expect(() => decode(bad)).toThrow();
});
it("bounds fields and rejects hostile shapes without invoking accessors", () => {
  const value = fixture();
  expect(
    decode(
      encode({
        ...value,
        continuation: Buffer.alloc(
          maxThirdSelectedLoadBackupContinuationBytes,
          1
        ),
      })
    ).continuation.length
  ).toBe(maxThirdSelectedLoadBackupContinuationBytes);
  for (const size of [0, maxThirdSelectedLoadBackupContinuationBytes + 1])
    expect(() =>
      encode({ ...value, continuation: Buffer.alloc(size) })
    ).toThrow();
  expect(() =>
    encode({ ...value, successor: Buffer.from("orphan") })
  ).toThrow();
  expect(() => encode({ ...value, resumeIntent: Buffer.alloc(0) })).toThrow();
  const extra = { ...value, extra: true };
  expect(() => encode(extra)).toThrow();
  expect(() => encode({ ...value, [Symbol("extra")]: true })).toThrow();
  for (const name of [
    "input",
    "executionBaseline",
    "continuation",
    "resumeIntent",
    "successor",
  ]) {
    const getter = vi.fn();
    const object = {
      ...value,
      resumeIntent: Buffer.from("intent"),
      successor: Buffer.from("successor"),
    };
    expect(() =>
      encode(Object.defineProperty(object, name, { get: getter }))
    ).toThrow();
    expect(getter).not.toHaveBeenCalled();
  }
});

it("transports the bounded successor and keeps independent private copies", () => {
  const input = {
    ...fixture(),
    resumeIntent: Buffer.from("resume"),
    successor: Buffer.from("successor"),
    nextFence: Buffer.alloc(maxThirdSelectedLoadBackupNextFenceBytes, 8),
  };
  const wire = encodeNextFence(input);
  expect(wire.subarray(0, 5)).toEqual(Buffer.from([90, 71, 76, 78, 1]));
  const decoded = decodeNextFence(wire);
  expect(decoded).toEqual(input);
  input.input.family.prior.recoveryKey.fill(0);
  input.nextFence.fill(0);
  wire.fill(0);
  expect(decoded.input.family.prior.recoveryKey).toEqual(Buffer.alloc(32, 7));
  expect(decoded.nextFence).toEqual(
    Buffer.alloc(maxThirdSelectedLoadBackupNextFenceBytes, 8)
  );
});

it("rejects invalid next-fence lengths and hostile fields", () => {
  const input = { ...fixture(), nextFence: Buffer.from("fence") };
  const wire = encodeNextFence(input);
  for (const [offset, length] of [
    [5, 0],
    [9, 0],
    [9, maxThirdSelectedLoadBackupNextFenceBytes + 1],
  ] as const) {
    const bad = Buffer.from(wire);
    bad.writeUInt32BE(length, offset);
    expect(() => decodeNextFence(bad)).toThrow();
  }
  expect(() => decodeNextFence(wire.subarray(0, -1))).toThrow();
  expect(() =>
    decodeNextFence(Buffer.concat([wire, Buffer.from([0])]))
  ).toThrow();
  const getter = vi.fn();
  expect(() =>
    encodeNextFence(Object.defineProperty(input, "nextFence", { get: getter }))
  ).toThrow();
  expect(getter).not.toHaveBeenCalled();
});
