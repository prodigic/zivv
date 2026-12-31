# Private operator recovery checkpoint

The encrypted catalog snapshot remains useful, but does not include the Friday
worker journal, raw email evidence, candidate files or dispatch intentions. This
checkpoint captures those together. It restores into a new offline staging root;
it does not replace an installation, restore an old catalog over newer writes,
roll back a public release, enable scheduling or acknowledge a weekly cutoff.

## Capture and verify

Use the maintained runtime and the authoritative SQLite installation described in
[shared-ledger.md](shared-ledger.md). Keep the permanent operator path short on
Windows so nested evidence paths fit the native ACL APIs. The existing separately
exported portable recovery key is required on another machine. The user-bound
Windows DPAPI working key is deliberately excluded from a capsule.

```text
npm run operator:recovery -- capture --root CHECKOUT --out PRIVATE_CAPSULE.enc
npm run operator:recovery -- verify --file PRIVATE_CAPSULE.enc --key PRIVATE_PORTABLE_KEY
npm run operator:recovery -- stage --file PRIVATE_CAPSULE.enc --key PRIVATE_PORTABLE_KEY --destination NEW_PRIVATE_STAGING_ROOT
```

Capture uses the installation's existing working key, without generating a
replacement. Output must be a new private file outside Git. Verify/stage use the
existing portable base64 key file. Key and capsule input files must be regular,
unlinked files within the size limits. CLI diagnostics contain only bounded
codes and public-safe counts/revision; never email or upload the private evidence
as part of a support log. Keep the portable key separately from off-machine
capsule storage.

## Coordinated contents

Capture obtains the production journal lease, then the journal operation guard,
then the catalog transaction, following the worker's established lock order.
Catalog and journal are exported logically from their transactions rather than
copying a live SQLite file independently of its WAL. A second exact filesystem
inventory detects ordinary file/configuration drift before capture finishes.

The capsule retains:

- Validated catalog content and its revision digest.
- Journal ownership counters, exact canonical run payloads, every stage/attempt
  artifact and schema-v3 intake/correction evidence, with original hashes.
- Authenticated canonical `email-acquisition/batches/<batchId>.json` files,
  including messages not yet captured into intake. Preserve their original
  signatures, operator identity and observation times. Capture normalizes only
  unique complete authenticated stages or exact hard-link aliases before taking
  its writer locks; partial, ambiguous, foreign-link or late stages block capture
  before an archive or retirement fence is written.
- `email-intake`, `weekly-candidates`, `weekly-publication` and `rollback` trees,
  including empty attempt directories, source MIME/text, receipts, claim plans,
  dispatch records, candidate snapshots/configuration and public files.
- Checkout import reports; the complete export configuration and import policy
  files, including historical-batches/migration and explicit absence; store
  configuration, package/lockfile and compiled worker lib/types/utils trees.
- Original checkout/operator paths, Node/ICU versions, executable hash, compiled
  worker inventory digest and lockfile digest.
- An optional explicit v2 bootstrap npm package identity, captured without tool
  execution and reverified under writer locks. See
  [runtime preparation](recovery-runtime-preparation.md) for the `--npm-cli`
  capture option and exact replacement-tool requirements.

Batch HMAC, inventory and captured-message evidence are checked during capture,
encryption, authenticated decryption and staging. Empty acquisition directories
remain compatible with batch-free checkpoints and do not create a working key.
The existing 256 MiB clear-JSON capsule limit includes all base64 file contents,
journal and catalog; a registry below its own storage limit can still exceed the
capsule limit. Capture refuses that overflow before retirement rather than
discarding messages or increasing the limit.

After completing `prepare-runtime`, inspect retained Gmail obligations with the
same archive, retirement receipt, recovery key and reviewed replacement npm tool:

```text
npm run operator:recovery -- inspect-gmail --file PRIVATE_CAPSULE.enc --key PRIVATE_PORTABLE_KEY --receipt PRIVATE_CAPSULE.enc.retirement.json --destination PREPARED_PRIVATE_ROOT --npm-cli REVIEWED_NPM_CLI
```

Inspection authenticates the archive, retirement and prepared receipt, current
runtime/tool and complete unchanged prepared tree. It reports hashed message
identities with `capture-pending`, `review-required`, `load-pending` or `loaded`
status. A successful load requires an exact canonical production run matching
the ready receipt's edition, delivery, source hash and original observation.
The report includes no email address, MIME, source text or original root paths.
It creates no working key, journal entry or writer permission. Batch registration
times are reported for later cutoff selection; this command does not approve a
cutoff or assert that freezing is allowed.

Restoring batch bytes does not grant access to a mailbox or authorize replay from
the new location. Ordinary batch readers still reject the changed operator root,
and the staged installation remains quarantined. Closed capture/load authority
and their acceptance requirements remain tracked in
[the batch recovery plan](gmail-batch-recovery-plan.md), [#106](https://github.com/prodigic/zivv/issues/106),
[#109](https://github.com/prodigic/zivv/issues/109) and [#110](https://github.com/prodigic/zivv/issues/110).

Working keys and `recovery/backup-recovery.key` are never embedded. Dependency
and npm cache trees are omitted; exact locked dependencies need reinstalling in
the reviewed runtime. Unknown operator-root artifacts or unknown contents in the
designated recovery-key directory stop capture for classification. Arbitrary
standalone review directories outside these roots are not silently treated as
recoverable worker state: referenced external work directories stop validation.

The [classification audit](operator-recovery-classification-audit.md) records the
source-contract boundaries and missing evidence for historical families. It does
not admit unknown names or authorize production inspection/capture.

Every admitted source needs its retained raw MIME, text and exact receipt;
correction approval files must match journal evidence. Successful loads need the
original report digest, not merely a report filename. Successful exports need
one matching completed candidate with its sealed inventory, ledger, paired
snapshot, build and configuration. Encryption/decryption reauthenticate the seal
using the supplied key. Missing evidence stops recovery rather than being omitted.

The distinct versioned format authenticates its header and whole compressed
payload with AES-256-GCM and a fresh random nonce. Decode authenticates before
bounded decompression and validates schemas, canonical journal evidence, safe
relative paths, case collisions, checksums and references. Clear checkpoint size
is limited to 256 MiB, with at most 50,000 files and 50,000 directories. Larger
installations need an explicitly designed streaming format rather than raising
limits casually.

## Offline staging and remaining cutover work

For planned source retirement, the optional
[final-capture and cooperative writer fence](operator-retirement.md) retains a
separate portable receipt. It does not activate staged recovery or revoke old
credentials, and is not a substitute for lost-host shutdown/revocation evidence.
The optional [runtime preparation](recovery-runtime-preparation.md) installs and
probes an exact v2 runtime in quarantine after authenticating that receipt.
The optional [same-run import admission](recovery-import-admission.md) can then
resume one captured before-load run through load while keeping quarantine and
publication restrictions in place.
For a run already validated before retirement,
[candidate admission](recovery-candidate-admission.md) resumes its original sealed
bundle through dispatch using separately authenticated Git authority.
For a separately captured running deployment with an accepted native intention,
[dispatch reconciliation](recovery-dispatch-admission.md) observes only its
original attempt through GET requests; it never creates a replacement attempt.

Destination must not exist and must be private/local/outside Git. A failed
restore leaves an `incomplete` marker; inspect/preserve that staging and choose a
new destination for retry. A successful restore leaves:

```text
NEW_PRIVATE_STAGING_ROOT/
  operator/          # rebuilt SQLite stores and exact retained evidence
  checkout/          # configuration, reports and compiled worker inventory
  recovery-state.json
```

The journal restore is atomic and refuses nonempty tables. It preserves fence
counters and immutable evidence, while clearing ownership expiry so recovery
must acquire fresh ownership. That does not fence an old installation on another
machine. After installation, file hashes, catalog revision and compiled worker
inventory are checked again. No working key is installed automatically.

The staging marker grants no activation permission. Weekly import, email intake
and checkpoint capture reject operator directories beside any such marker, even
if its JSON claims activation. Other manual library/repair interfaces are not
sandboxed by this marker. Do not point production tools at staging or remove the
marker to bypass cutover review.

Absolute paths inside immutable source/build/export artifacts remain unchanged.
The optional [location inspection command](recovery-location-inspection.md)
authenticates and verifies their staged inventory without changing receipt bytes
or granting activation. It reports runtime mismatches and missing tool admission.
Restoring bytes at a different location does not establish compatible runtime or
path bindings. A validated relocation resolver and exact-runtime resume rehearsal
remain required before operational restoration. Do not edit hashed receipts or
substitute a newer compiler/runtime to bypass `RUN_CONTEXT_CHANGED`.

Before activation, separately prove compatible paths/runtime and candidate/browser
recovery, fence the old installation, install the separately saved portable key,
and reconcile canonical remote control/history, retained public artifacts and
dispatch intentions. Never reset remote authority to the capsule's older state.
A local capsule can predate a dispatched effect; missing or uncertain dispatch
proof must stop publication. A complete machine-loss guarantee also requires
off-machine durability of new effect intentions before those effects occur.
These are remaining acceptance work in [#36](https://github.com/prodigic/zivv/issues/36)
and [#38](https://github.com/prodigic/zivv/issues/38), not completed by staging.

The existing [manual Friday path](journaled-weekly-import.md#run-and-resume)
continues to work in the normal installation. This optional checkpoint installs
no scheduler and changes no live catalog, publisher flags, production ref or key.

## Inspect and install selected Gmail load evidence

For a prepared recovery checkout, select one authenticated
ready Gmail receipt using its exact cached batch ID, message ID, raw SHA-256, and
receipt ID. Keep the selector alongside the other private recovery inputs. The
selector file contains one canonical UTF-8 JSON object in this order. A final LF
is optional.

```json
{
  "batchId": "<batch-id>",
  "messageId": "<message-id>",
  "rawSha256": "<raw-sha256>",
  "receiptId": "<receipt-id>"
}
```

Use the existing verified retirement receipt, prepared destination, and relocated
npm executable. Run the production CLI from a checkout that has passed
`npm run build:etl`.

```text
node scripts/operator-recovery.js inspect-selected-load --file <capsule> --key <private-key-file> --receipt <retirement-receipt> --destination <prepared-root> --npm-cli <relocated-npm-cli> --selector-file <private-selector>
node scripts/operator-recovery.js install-selected-load --file <capsule> --key <private-key-file> --receipt <retirement-receipt> --destination <prepared-root> --npm-cli <relocated-npm-cli> --selector-file <private-selector>
node scripts/operator-recovery.js inspect-selected-load-interruption --file <capsule> --key <private-key-file> --receipt <retirement-receipt> --destination <prepared-root> --npm-cli <relocated-npm-cli> --selector-file <private-selector>
```

The first command verifies installed load evidence. The installation command
uses the authenticated retained worker, then rechecks the exact evidence on the
host. An identical installation retry returns the verified existing report.
After a load attempt has durable execution evidence, the interruption command
independently reports the proven state and lease without applying effects.
Use `execute-selected-load` after exact first-load evidence has been installed.
The authenticated retained executor selects the stored receipt and applies its
bounded load. Use `resume-selected-load` to resolve an interrupted attempt or
replay its durable result. Both commands accept the same private arguments.
The host independently validates the exact completed journal and catalog, signed
result and released lease before reporting the first load as complete.

A stopped worker can leave a durable attempt. Inspect that attempt before
retrying after an unconfirmed stop or a lost response. Keep the installation
quarantined. A second selected receipt requires its own signed successor admission.

### Load a distinct second receipt

Keep the first selector file as the predecessor and create a second private
selector for the next ready receipt. Use the same capsule, key, retirement
receipt, prepared root and relocated npm arguments as the first load.

- `inspect-next-selected-load` takes the first `--selector-file` and the
  `--next-selector-file`. It verifies the released first load and the distinct
  second selection.
- `prepare-next-selected-load` also takes `--admission-file`, the path to a
  private output file outside the prepared tree. It writes one authenticated
  predecessor-bound admission. Repeating preparation before execution uses
  the exact previously signed bytes.
- `install-next-selected-load` uses both selectors and the same admission file.
  It verifies and installs the signed intent under the retained writer guards.
- `execute-next-selected-load` and `resume-next-selected-load` use that installed
  admission. Preserve the same file after interruption. The host verifies the
  signed result, full predecessor and successor history, catalog, journal and
  released lease before reporting completion.

Use one stable admission path for each selected successor. A signed admission
remains private alongside the other recovery inputs.

After the first and second results are independently verified, use
`inspect-composed-gmail-obligations` with both selectors, the same private
admission, and a canonical UTC `--cutoff` such as
`2026-11-20T20:00:00.000Z`. The report lists the authenticated batches,
redacted message identities, matching successful loads, and the number of
batches saved before the cutoff with unresolved messages. The prepared
installation stays quarantined, including when the count is zero.

### Observe the cooperative fence on an available retired installation

`inspectRetiredOperatorLeaseFence` authenticates the portable retirement
archive, then reads the original installation at its recorded physical paths.
It rechecks the retirement marker, protected key, runtime, catalog and files.
The archived production lease must retain the same owner and fence, with the
live lease expiry set to zero after retirement. The report contains digests
and the numeric fence.

A portable receipt can still establish the historical retirement after the
original directory is gone. Current physical fence observation requires the
original host identity, paths and protected key. An operational cutover also
requires independently verified host shutdown or fencing, credential ownership,
and reconciliation with the current canonical production release. SQLite may
create ordinary read-side journal files while the logical snapshot stays
unchanged.

### Observe a replacement publication watermark in rehearsal

The replacement preflight uses the canonical acknowledgement reader. It
requires an idle production control whose current release matches the latest
acknowledgement, the exact retained artifact, and its source ancestry on
current main. The archived original ledger revision must match the decrypted
publication snapshot. The archived weekly edition must be published with the
same edition, cutoff, dataset and membership as the frozen weekly edition in the verified manifest. The site export has its own dataset version. A private ledger
with later unproven changes needs separate reconciliation.

The fixture uses an isolated bare authority. Rechecking its binding reads main,
the control head and the retained artifact ref again. It can fetch Git objects
into the scratch reader while leaving local and remote refs unchanged. A
successful observation is a point-in-time watermark. The composed cutoff audit
accepts a separate read-only audit bound and cannot establish publication on
its own.

The composed replacement rehearsal checks a still-available old fence, an exact
prepared successor from the same retirement evidence, and the canonical
published watermark in an isolated bare Git authority. It authenticates
both local installations again and rechecks the remote heads before returning
one read-only report.

For a loaded successor, the rehearsal binds its exact signed selected-load
result and released lease to the prepared installation. It checks the recovered
catalog, matches the successor's archived weekly edition to the canonical
published watermark, and reports any remaining capture obligations. The
acknowledged cutoff must have zero unresolved obligations before it. A separate
later read-only bound can expose unresolved parents. The native fixture loads
two recovered corrections and proves their two original messages remain
unresolved at the later bound. Changed successor weekly evidence refuses the
observation. Host shutdown and credential fencing remain operational
prerequisites.

### Inspect and prepare a third retained receipt

Use the first and second selector files and the signed second admission from
the completed runs. Supply a separate private, canonical selector for the
third receipt. The operator report includes the planned run and prefix hashes.

```powershell
node scripts/operator-recovery.js inspect-third-selected-load `
  --file '<archive>' --key '<private recovery key file>' --receipt '<retirement receipt>' `
  --destination '<prepared root>' --npm-cli '<relocated npm-cli.js>' `
  --selector-file '<first selector>' --next-selector-file '<second selector>' `
  --admission-file '<second admission>' --third-selector-file '<third selector>'
```

To preserve the exact plan, use `prepare-third-selected-load` with the same
arguments plus `--third-admission-file '<private output outside the prepared root>'`.
A retry authenticates and preserves the saved intent. The third receipt stays
pending and the two predecessor results stay in place.

Use `install-third-selected-load` with the exact same selector and admission
arguments to install that signed intent through the retained worker. Both
local writer guards recheck the catalog, journal and full inventory before
the worker can settle the named admission and its stage. A retry recognizes
the same installed bytes. This command installs the admission only. Third
execution still requires a separate proof and entry point.
