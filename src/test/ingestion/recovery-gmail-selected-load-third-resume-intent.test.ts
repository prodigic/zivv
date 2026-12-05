import { createHmac } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  observeThirdSelectedLoadResumeIntentTail,
  readInstalledThirdSelectedLoadResumeIntent,
  signThirdSelectedLoadResumeIntent,
  verifyThirdSelectedLoadResumeIntent,
  type ThirdSelectedLoadResumeGap,
} from "../../lib/ingestion/recovery-gmail-selected-load-third-resume-intent.js";
import { reconstructSelectedLoadAcquiredIntentJournal } from "../../lib/ingestion/recovery-gmail-selected-acquired-intent-journal.js";
import type { RecoveryRuntimeEntry } from "../../lib/ingestion/recovery-runtime.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

const key = Buffer.alloc(32, 31);
const admissionSha256 = sha256("third admission");
const hash = sha256("selected-load/" + admissionSha256);
const owner = [
  hash.slice(0, 8),
  hash.slice(8, 12),
  hash.slice(12, 16),
  hash.slice(16, 20),
  hash.slice(20, 32),
].join("-");
const epoch = 1_700_000_000_000;
const gap: ThirdSelectedLoadResumeGap = {
  runId: sha256("run"),
  admissionSha256,
  executionBaselineSha256: sha256("baseline"),
  completedPrefixSha256: sha256("prefix"),
  journalSha256: sha256("journal"),
  inventorySha256: sha256("inventory"),
  ledgerRevision: sha256("ledger"),
  generation: 4,
  previousOwner: {
    scope: "prodigic/zivv/production",
    owner,
    fence: 12,
    expiresAtEpochMs: epoch,
  },
  backupSha256: sha256("backup"),
  backupSize: 53,
  reportSha256: sha256("report"),
};
const kind = "zivv-selected-third-load-resume-intent";
const invalid = "INVALID_THIRD_SELECTED_LOAD_RESUME_INTENT";
type Envelope = {
  kind: string;
  version: number;
  intent: Record<string, unknown>;
  signature: string;
};
function signed(body: Omit<Envelope, "signature">, domain = kind + "/v1\0") {
  const signature = createHmac("sha256", key)
    .update(domain)
    .update(canonicalJson(body))
    .digest("hex");
  return Buffer.from(canonicalJson({ ...body, signature }) + "\n");
}

describe("signed third-load resume intent", () => {
  it("round trips canonical bytes, bound to the owner and next fence", () => {
    const bytes = signThirdSelectedLoadResumeIntent(gap, epoch + 1, key);
    const envelope = JSON.parse(bytes.toString("utf8")) as Envelope;
    expect(envelope.kind).toBe(kind);
    expect(envelope.version).toBe(1);
    expect(bytes.toString("utf8")).toBe(canonicalJson(envelope) + "\n");
    expect(verifyThirdSelectedLoadResumeIntent(bytes, key)).toEqual({
      ...gap,
      owner,
      fence: 13,
      startedAtEpochMs: epoch + 1,
      deadlineEpochMs: epoch + 180001,
    });
    expect(() =>
      verifyThirdSelectedLoadResumeIntent(bytes, Buffer.alloc(32, 32))
    ).toThrow(invalid);
    expect(() =>
      verifyThirdSelectedLoadResumeIntent(
        Buffer.from(bytes.toString("utf8").trim()),
        key
      )
    ).toThrow(invalid);
    expect(() =>
      verifyThirdSelectedLoadResumeIntent(
        Buffer.from(bytes.toString("utf8").replace("third-load", "third-Load")),
        key
      )
    ).toThrow(invalid);
  });
  it("rejects authenticated malformed claims, domain and envelope", () => {
    const { signature: _signature, ...body } = JSON.parse(
      signThirdSelectedLoadResumeIntent(gap, epoch + 1, key).toString("utf8")
    ) as Envelope;
    for (const change of [
      { generation: 3 },
      { reportSha256: "A".repeat(64) },
      { completedPrefixSha256: "bad" },
      { backupSize: 0 },
      { backupSize: 512 * 1024 * 1024 + 1 },
      { backupSize: 1.5 },
      { owner: "wrong" },
      { fence: 14 },
      { startedAtEpochMs: epoch },
      { deadlineEpochMs: epoch + 180002 },
      { extra: true },
      { previousOwner: { ...gap.previousOwner, scope: "other" } },
      { previousOwner: { ...gap.previousOwner, owner: "wrong" } },
      { previousOwner: { ...gap.previousOwner, fence: 0 } },
    ])
      expect(() =>
        verifyThirdSelectedLoadResumeIntent(
          signed({ ...body, intent: { ...body.intent, ...change } }),
          key
        )
      ).toThrow(invalid);
    expect(() =>
      verifyThirdSelectedLoadResumeIntent(
        signed(body, "another-domain/v1\0"),
        key
      )
    ).toThrow(invalid);
    expect(() =>
      verifyThirdSelectedLoadResumeIntent(
        signed({ ...body, kind: "other" }),
        key
      )
    ).toThrow(invalid);
    expect(() =>
      verifyThirdSelectedLoadResumeIntent(signed({ ...body, version: 2 }), key)
    ).toThrow(invalid);
    expect(() => signThirdSelectedLoadResumeIntent(gap, epoch, key)).toThrow(
      invalid
    );
    expect(() =>
      signThirdSelectedLoadResumeIntent(
        {
          ...gap,
          previousOwner: {
            ...gap.previousOwner,
            fence: Number.MAX_SAFE_INTEGER,
          },
        },
        epoch + 1,
        key
      )
    ).toThrow(invalid);
    expect(() =>
      signThirdSelectedLoadResumeIntent(gap, epoch + 1, Buffer.alloc(31))
    ).toThrow(invalid);
  });
  it("reads only the installed file with its empty fixed stage", () => {
    const loadPath = "recovery-gmail-load/third",
      path = loadPath + "/resume-intent.json",
      stage = path + "-stage";
    const bytes = signThirdSelectedLoadResumeIntent(gap, epoch + 1, key);
    const read = vi.fn(() => bytes);
    const file: RecoveryRuntimeEntry = {
      path,
      kind: "file",
      size: bytes.length,
      sha256: sha256(bytes),
    };
    const directory: RecoveryRuntimeEntry = { path: stage, kind: "directory" };
    expect(
      readInstalledThirdSelectedLoadResumeIntent(loadPath, [], read, key)
    ).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(
      readInstalledThirdSelectedLoadResumeIntent(
        loadPath,
        [file, directory],
        read,
        key
      )
    ).toMatchObject({ path, stage, bytes });
    expect(read).toHaveBeenCalledWith(path, 8192);
    for (const entries of [
      [file],
      [directory],
      [
        file,
        directory,
        { path: stage + "/extra", kind: "file", size: 0, sha256: sha256("") },
      ],
      [file, directory, { path: path + ".extra", kind: "directory" }],
    ] as RecoveryRuntimeEntry[][]) {
      read.mockClear();
      expect(() =>
        readInstalledThirdSelectedLoadResumeIntent(loadPath, entries, read, key)
      ).toThrow(invalid);
      expect(read).not.toHaveBeenCalled();
    }
  });
});

describe("third resume installation tail", () => {
  const loadPath = "recovery-gmail-load/" + gap.runId;
  const path = loadPath + "/resume-intent.json";
  const stage = path + "-stage";
  const candidate = stage + "/resume-intent.json.123.0123456789abcdef.tmp";
  const bytes = signThirdSelectedLoadResumeIntent(gap, epoch + 1, key);
  const dir: RecoveryRuntimeEntry = { path: stage, kind: "directory" };
  const file = (
    path: string,
    value = bytes
  ): Extract<RecoveryRuntimeEntry, { kind: "file" }> => ({
    path,
    kind: "file",
    size: value.length,
    sha256: sha256(value),
  });
  function fixture(run: (root: string) => void) {
    const root = mkdtempSync(join(tmpdir(), "third-resume-tail-"));
    try {
      mkdirSync(join(root, loadPath), { recursive: true });
      run(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  const observe = (root: string, entries: RecoveryRuntimeEntry[]) =>
    observeThirdSelectedLoadResumeIntentTail(
      root,
      loadPath,
      entries,
      bytes,
      key
    );
  it("recognizes pristine, empty, staged, linked, and settled states", () => {
    fixture((root) => {
      expect(observe(root, [])).toMatchObject({ path, stage });
      mkdirSync(join(root, stage));
      expect(observe(root, [dir])).toMatchObject({ path, stage });
      writeFileSync(join(root, candidate), bytes);
      expect(
        observe(root, [dir, file(candidate)]).observed.candidate?.bytes
      ).toEqual(bytes);
      linkSync(join(root, candidate), join(root, path));
      const linked = observe(root, [dir, file(candidate), file(path)]).observed;
      expect(linked.target?.ino).toBe(linked.candidate?.ino);
      expect(linked.target?.nlink).toBe(2);
      rmSync(join(root, candidate));
      expect(observe(root, [dir, file(path)]).observed.target?.bytes).toEqual(
        bytes
      );
    });
  });
  it("rejects partial, different, and independently copied candidates", () => {
    fixture((root) => {
      mkdirSync(join(root, stage));
      for (const value of [
        bytes.subarray(0, bytes.length - 1),
        Buffer.from("different"),
      ]) {
        writeFileSync(join(root, candidate), value);
        expect(() => observe(root, [dir, file(candidate, value)])).toThrow();
      }
      writeFileSync(join(root, candidate), bytes);
      writeFileSync(join(root, path), bytes);
      expect(() => observe(root, [dir, file(candidate), file(path)])).toThrow();
    });
  });
  it("rejects unknown and prefix-neighbor entries and mismatched inventory", () => {
    fixture((root) => {
      mkdirSync(join(root, stage));
      writeFileSync(join(root, candidate), bytes);
      const entries = [dir, file(candidate)];
      expect(() =>
        observe(root, [
          ...entries,
          { path: stage + "/unknown", kind: "directory" },
        ])
      ).toThrow();
      expect(() =>
        observe(root, [
          ...entries,
          { path: path + ".neighbor", kind: "directory" },
        ])
      ).toThrow();
      expect(() => observe(root, [dir])).toThrow();
      expect(() =>
        observe(root, [dir, { ...file(candidate), sha256: sha256("wrong") }])
      ).toThrow();
    });
  });
});

describe("third resume acquired journal proof", () => {
  it("rewinds only the verified intent's exact acquired owner row", () => {
    const journal = (ownership: (typeof gap.previousOwner)[]) => {
      const body = {
        format: "zivv-weekly-journal-recovery",
        version: 1,
        journalSchemaVersion: 3,
        ownership,
        runState: [],
        stageArtifacts: [],
        intakeEvidence: [],
      };
      return Buffer.from(
        canonicalJson({ ...body, digest: sha256(canonicalJson(body)) }) + "\n"
      );
    };
    const original = journal([gap.previousOwner]);
    const intent = verifyThirdSelectedLoadResumeIntent(
      signThirdSelectedLoadResumeIntent(
        { ...gap, journalSha256: sha256(original) },
        epoch + 1,
        key
      ),
      key
    );
    const acquired = {
      ...gap.previousOwner,
      owner: intent.owner,
      fence: intent.fence,
      expiresAtEpochMs: intent.deadlineEpochMs,
    };
    const proof = reconstructSelectedLoadAcquiredIntentJournal({
      observedJournal: journal([acquired]),
      intent,
    });
    expect(proof.previousJournal).toEqual(original);
    expect(sha256(proof.previousJournal)).toBe(intent.journalSha256);
    expect(proof.observedOwner).toEqual(acquired);
    expect(proof.loadAllowed).toBe(false);
    expect(proof.activationAllowed).toBe(false);
    expect(() =>
      reconstructSelectedLoadAcquiredIntentJournal({
        observedJournal: journal([{ ...acquired, fence: acquired.fence + 1 }]),
        intent,
      })
    ).toThrow("INVALID_SELECTED_LOAD_ACQUIRED_INTENT_JOURNAL");
    expect(() =>
      reconstructSelectedLoadAcquiredIntentJournal({
        observedJournal: journal([
          acquired,
          { ...acquired, scope: "prodigic/zivv/rehearsal" },
        ]),
        intent,
      })
    ).toThrow("INVALID_SELECTED_LOAD_ACQUIRED_INTENT_JOURNAL");
  });
});
