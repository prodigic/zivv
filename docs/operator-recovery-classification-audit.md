# Operator capsule classification audit (#36)

## Evidence boundary

The retained redacted engineering record dated 2026-12-30T23:23:45.896Z reports
13 unknown historical directory families and explicitly says their source
contracts were not established. It contains an aggregate, not the names,
file-type inventory, producing versions or independent receipt bindings for
those families. It cannot establish their current state or authorize any one
of them. This audit reads only that retained metadata and reviewed source; it
does not inspect the production operator tree, payloads, keys or backup.

The maintained fixture entry point reproduces the exact
`UNCLASSIFIED_OPERATOR_ARTIFACT` refusal while a positive synthetic capsule
can still capture, encrypt and stage. The refusal is a working safety boundary,
not evidence that unknown contents are corrupt or disposable. No additional
historical family is admitted by this change. The limited catalog/weekly backup
remains distinct from complete operator recovery.

## Existing source contracts

These are explicit capture-policy namespaces, not a blanket assertion that
arbitrary bytes in them authorize execution or restoration. The capsule's
reference, digest, runtime, journal, source, candidate and staging validation
still applies. See [operator-recovery.ts](../src/lib/ingestion/operator-recovery.ts)
and [the capture contract](operator-recovery.md).

| Family                                                        | Existing treatment and independent boundary                                                                                                                                                                            |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ledger.sqlite and weekly-runs.sqlite, including WAL/SHM names | Infrastructure; catalog/journal exported logically under transactions and the production lease, not copied as loose SQLite files.                                                                                      |
| email-acquisition/batches/<digest>.json                       | Exact canonical path; original batch signatures, operator identity and captured-message relationships are validated by recovery-gmail-batch-proof.ts. Partial/foreign/ambiguous staging blocks.                        |
| email-intake                                                  | Existing retained namespace; journal source/correction evidence must match original receipts, MIME/text digests and account/message identity.                                                                          |
| weekly-candidates                                             | Existing retained namespace; succeeded exports require an exact candidate, ledger/snapshot/configuration/build inventory and existing seal validation.                                                                 |
| weekly-publication and rollback                               | Existing retained namespaces; private intentions/public-byte evidence are retained. Their presence alone does not grant dispatch, ACK or rollback authority.                                                           |
| web-source-admissions                                         | Explicit web-source capture namespace and versioned checkout admission files. A web source remains separate from Gmail provenance and canonical email cutoff; ordinary web admission/ACK validation is still required. |
| backup-key.bin / backup-key.dpapi                             | Deliberately excluded working keys. A matching filename is not permission to include key bytes.                                                                                                                        |
| recovery/backup-recovery.key                                  | Deliberately excluded separately stored portable key. Unknown siblings stop capture.                                                                                                                                   |
| operator-retired.json                                         | Accepted only in the final retirement path with the independently supplied exact receipt; ordinary capture cannot adopt an arbitrary marker.                                                                           |

The source-controlled Friday wake creates
`friday-mailbox-wake-active` as an exclusive ownership marker. Knowing its
producer does **not** make it historical evidence that may be archived, omitted
or removed by capture. Its owner/exit must be reconciled through the maintained
wake/supervisor protocol. Age or an empty directory is not exit proof. Capture
continues to refuse it. Similarly, a prefix resembling email-intake or a dated
Friday directory does not inherit that namespace's contract.

The 13 families in the retained aggregate cannot be assigned to this table
without their missing metadata/provenance. They remain unclassified; no wildcard,
path relocation, deletion, generic JSON acceptance or size/deadline increase is
an acceptable workaround. The fixture names in the regression table are
synthetic examples, not a claim about the real 13 family names.

## Required next evidence before a classification patch

1. Obtain an already retained or separately authorized **metadata-only** mapping
   for each unknown family: private stable family identifier, exact root/type,
   relative-path shape, file/directory/link counts and bounded sizes. Preserve
   redaction; do not include message bodies, credentials, keys or payload bytes.
   This task does not authorize collecting new production metadata.
2. Map each candidate family to a source-controlled producer and schema/version,
   original receipt and independently trusted journal/candidate/source binding.
   A name, a self-reported checksum or a plausible JSON envelope is insufficient.
3. Decide whether it is authoritative resumable state, passive historical
   evidence or a live/uncertain owner. Unknown provenance stays blocked. A
   future passive-history format would need a separately reviewed quarantined
   representation; it must not silently become active worker input.
4. For a defensible family, add its exact validation in capture, authenticated
   decode and staging, with fixtures for missing/forged bindings, path/link/case
   collisions, drift, interruptions and historical replay. Preserve original
   identities and all bounded limits. Do not restore an old ledger over newer
   writes or mint new owner/source authority.
5. Only after review and exact checks, separately authorize and run the maintained
   real capture/verify/stage procedure using the existing key. This fixture-only
   audit neither reads that key nor performs the real backup. Classification
   alone would not prove the complete capsule fits its 256 MiB clear-JSON bound
   or passes a fresh-environment recovery drill.

## Regression entry point

`npm run test:ingestion -- src/test/ingestion/operator-recovery.test.ts --maxWorkers 1`

The actual capture CLI refuses synthetic historical-looking roots, known-prefix
lookalikes, a wake ownership marker and unknown recovery-directory siblings.
It emits only the bounded error, creates no archive, preserves all fixture
bytes/catalog state and releases only its own journal lease. These tests lock
down the existing refusal; they do not claim the real capsule is unblocked.
