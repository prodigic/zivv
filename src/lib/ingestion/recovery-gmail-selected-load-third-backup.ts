import { decryptLedgerSnapshot } from "./encrypted-backup.js";
import { selectedLoadBackupPath } from "./recovery-gmail-selected-load-historical-predecessor.js";
import {
  assertNextSelectedLoadBackupEnvelope,
  observeNextSelectedLoadBackupStage,
} from "./recovery-gmail-selected-load-next-backup.js";
import type { RecoveryRuntimeEntry } from "./recovery-runtime.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import type { IngestionLedger } from "../../types/ingestion.js";

function invalid(): never {
  throw Error("INVALID_THIRD_SELECTED_LOAD_BACKUP_REFRESH");
}

/** Recognize the exact authenticated snapshot without changing its files. */
export function observeThirdSelectedLoadBackupRefresh(input: {
  root: string;
  entries: RecoveryRuntimeEntry[];
  inheritedBackup: Extract<RecoveryRuntimeEntry, { kind: "file" }>;
  backup: Buffer;
  catalog: IngestionLedger;
  key: Buffer;
}) {
  const { inheritedBackup, backup } = input;
  const target = input.entries.find(
    ({ path }) => path === selectedLoadBackupPath
  );
  if (
    inheritedBackup.path !== selectedLoadBackupPath ||
    target?.kind !== "file" ||
    target.size !== backup.length ||
    target.sha256 !== sha256(backup)
  )
    return invalid();
  const inherited =
    target.size === inheritedBackup.size &&
    target.sha256 === inheritedBackup.sha256;
  const staged = observeNextSelectedLoadBackupStage({
    root: input.root,
    entries: input.entries,
    catalog: input.catalog,
    key: input.key,
    inheritedBackup: inherited,
  });
  if (!staged) {
    if (inherited) return invalid();
    assertNextSelectedLoadBackupEnvelope(backup);
    if (
      canonicalJson(decryptLedgerSnapshot(backup, input.key)) !==
      canonicalJson(input.catalog)
    )
      return invalid();
  }
  const snapshot = staged?.entry ?? target;
  return {
    state: staged ? ("flushed" as const) : ("installed" as const),
    staged,
    stagedBackupPath: staged?.entry.path ?? null,
    snapshotSha256: snapshot.sha256,
    snapshotSize: snapshot.size,
    normalizedEntries: input.entries
      .filter(({ path }) => path !== staged?.entry.path)
      .map((entry) =>
        entry.path === selectedLoadBackupPath ? inheritedBackup : entry
      ),
  };
}
