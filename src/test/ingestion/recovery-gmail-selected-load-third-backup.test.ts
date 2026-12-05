import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { encryptLedgerSnapshot } from "../../lib/ingestion/encrypted-backup.js";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import { selectedLoadBackupPath } from "../../lib/ingestion/recovery-gmail-selected-load-historical-predecessor.js";
import { observeThirdSelectedLoadBackupRefresh } from "../../lib/ingestion/recovery-gmail-selected-load-third-backup.js";
import type { RecoveryRuntimeEntry } from "../../lib/ingestion/recovery-runtime.js";
import { sha256 } from "../../lib/ingestion/steve-preflight.js";

const key = Buffer.alloc(32, 17);
const catalog = bootstrapLedger({ events: [], artists: [], venues: [] }, 1000);
const otherCatalog = bootstrapLedger(
  { events: [], artists: [], venues: [] },
  2000
);
const inheritedBytes = encryptLedgerSnapshot(otherCatalog, key);
const refreshedBytes = encryptLedgerSnapshot(catalog, key);
const candidatePath = selectedLoadBackupPath + ".123.0123456789abcdef.tmp";
type FileEntry = Extract<RecoveryRuntimeEntry, { kind: "file" }>;
const entry = (path: string, bytes: Buffer): FileEntry => ({
  path,
  kind: "file",
  size: bytes.length,
  sha256: sha256(bytes),
});
const inheritedBackup = entry(selectedLoadBackupPath, inheritedBytes);
const before: RecoveryRuntimeEntry = { path: "checkout/a", kind: "directory" };
const after: RecoveryRuntimeEntry = { path: "checkout/z", kind: "directory" };

function fixture(
  run: (root: string, write: (path: string, bytes: Buffer) => FileEntry) => void
) {
  const root = mkdtempSync(join(tmpdir(), "third-backup-proof-"));
  const write = (path: string, bytes: Buffer) => {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, bytes);
    return entry(path, bytes);
  };
  try {
    run(root, write);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("third selected load backup refresh proof", () => {
  it("accepts a complete authenticated candidate and normalizes it to inherited inventory", () => {
    fixture((root, write) => {
      const target = write(selectedLoadBackupPath, inheritedBytes);
      const candidate = write(candidatePath, refreshedBytes);
      const result = observeThirdSelectedLoadBackupRefresh({
        root,
        entries: [before, target, candidate, after],
        inheritedBackup,
        backup: inheritedBytes,
        catalog,
        key,
      });
      expect(result).toMatchObject({
        state: "flushed",
        snapshotSha256: sha256(refreshedBytes),
        snapshotSize: refreshedBytes.length,
        normalizedEntries: [before, inheritedBackup, after],
      });
    });
  });

  it("accepts the installed exact catalog snapshot and restores the original inventory entry", () => {
    fixture((root, write) => {
      const target = write(selectedLoadBackupPath, refreshedBytes);
      const result = observeThirdSelectedLoadBackupRefresh({
        root,
        entries: [before, target, after],
        inheritedBackup,
        backup: refreshedBytes,
        catalog,
        key,
      });
      expect(result).toMatchObject({
        state: "installed",
        snapshotSha256: sha256(refreshedBytes),
        snapshotSize: refreshedBytes.length,
        normalizedEntries: [before, inheritedBackup, after],
      });
    });
  });

  it("rejects wrong catalog, wrong key, incomplete or additional candidates, and an unchanged target", () => {
    fixture((root, write) => {
      const target = write(selectedLoadBackupPath, inheritedBytes);
      const observe = (entries: RecoveryRuntimeEntry[], actualKey = key) =>
        observeThirdSelectedLoadBackupRefresh({
          root,
          entries,
          inheritedBackup,
          backup: inheritedBytes,
          catalog,
          key: actualKey,
        });
      expect(() => observe([before, target, after])).toThrow();
      const wrongCatalog = write(
        candidatePath,
        encryptLedgerSnapshot(otherCatalog, key)
      );
      expect(() => observe([before, target, wrongCatalog, after])).toThrow();
      const wrongKey = write(
        candidatePath,
        encryptLedgerSnapshot(catalog, Buffer.alloc(32, 18))
      );
      expect(() => observe([before, target, wrongKey, after])).toThrow();
      const truncated = write(
        candidatePath,
        refreshedBytes.subarray(0, refreshedBytes.length - 1)
      );
      expect(() => observe([before, target, truncated, after])).toThrow();
      const candidate = write(candidatePath, refreshedBytes);
      const extra = write(
        selectedLoadBackupPath + ".124.0123456789abcdef.tmp",
        refreshedBytes
      );
      expect(() =>
        observe([before, target, candidate, extra, after])
      ).toThrow();
    });
  });
});
