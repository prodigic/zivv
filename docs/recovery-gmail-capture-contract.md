# Closed cached Gmail capture admission (#109)

Contract based on PR114. Closed executor implementation is in progress and its
acceptance is unproven. No activation, live catalog load, Gmail request or
credential provisioning is authorized by this packet.

## Fixed active-capture authority probes

The fixed `authority-nested-executor-after-admission` selection calls the actual
exported capture executor recursively with the same genuine full recovery input
inside its active scope, after admission but before key or lease acquisition.
Its existing installation-writer preflight must reject with the exact scope
error. That preflight runs before the later explicit scope-presence check;
neither guard is bypassed to reach a preferred refusal. A fixed read-only
journal observer and whole logical/physical snapshots prove unchanged state
around the nested invocation. The observer always closes, and normal outer
cleanup still revokes the scope and wipes its key before the caller receives a
verified diagnostic. A fresh ordinary invocation must complete and replay.

The fixed `lease-expires-before-source` probe requests a shorter real lease
before acquisition and leaves the private scope deadline unchanged. It waits
for the recorded lease to expire, then calls the normal source-evidence writer.
The ordinary journal ownership check runs before the capture source hook, so
the expected refusal is `Expired or fenced weekly run owner`, not a fabricated
capture-hook error. Normal release must still be attempted and the journal
closed. An observation diagnostic requires proof of both actual refusals,
successful close, unchanged full logical/physical state across the failed
source call, and no source evidence. Final journal bytes may reflect legitimate
lease acquisition and close bookkeeping; final acceptance instead pins the
exact expired owner/fence, unchanged non-ownership evidence and all non-journal
files. No cleanup permission, deadline restoration or expiry reset is granted.
A fresh normal retry must complete using a new fence and real admission time.

The separate `startRecoveryGmailCaptureDriftProbeForTest` launcher adds a fixed
IPC pause/resume seam without changing production launch or binary framing.
Its protocol-probe companion exposes only fixed unexpected-command,
disconnect-before-GO, delivered-duplicate and racing-duplicate selections through
the same closed session.
It returns no process, message sender or arbitrary transport control. Invalid
selections must refuse before launching a child. Tests observe the actual child
diagnostic and join termination before inspecting retained state. Withholding
GO tests the existing real timeout rather than changing either deadline.
After READY, an unresumed child's disconnect has a bounded two-second diagnostic
drain period; the existing pause and overall deadlines remain active. A safe
child failure received before close takes precedence over a generic disconnect
classification. Explicit cancellation still joins termination and settlement.
On Windows, a parent-initiated IPC disconnect can deliver native `exit` without
the later Node `close` event. The launcher may settle from that actual exit only
after both captured output streams have ended, stdin has finished (or a recorded
input/stop failure accounts for its destruction), and IPC is disconnected.
This path is labelled `exit-drained`, preserves the actual exit status and
diagnostic, and uses the same report authentication as ordinary close. PID
absence or a destroyed output stream alone is insufficient completion evidence.
The delivered-duplicate fixture uses a fixed refusal-only test pause: the first
GO is accepted but does not release the continuation. The ordinary message
handler must receive and reject the actual second GO before any key effect; the
original timeout remains active. No arbitrary callback, command or release of
that held continuation is exposed. This does not alter normal GO handling.
An invalid command received before GO must leave only the admission delta.
The separate racing driver has no such delivery barrier: a queued duplicate may
arrive after legitimate progress or after completion. Authenticate the actual
partial/complete family, then prove normal retry and replay; never claim that an
undelivered command could have prevented earlier authorized work.
It exposes only `paused`, `result`, `resume()` and joined `stop()` controls;
no callback, process handle, message sender, path or data mutation is accepted.
The child requires IPC before admission effects. After admission it enters the
key phase, completes normal outer validation, sends its fixed READY signal and
awaits one fixed GO signal. The pause is bounded by twenty seconds and the
existing scope deadline; it never extends authority. The next actual
`installRecoveredBackupKey` guard must revalidate the changed evidence directly.

The parent test owns a change to an authenticated synthetic batch data file
after READY. It never patches retained worker code or asks the facade to mutate
data. A no-drift control must complete through the same pause/resume path; a
separate tampered-data fixture must refuse before key, intake, result or lease
effects. Compare the full tree around the intentional data change, preserving
all other bytes and logical journal state. Do not restore the changed bytes
before assertions. Stop/timeout/disconnect paths must drain and join the child,
clear protocol listeners/timers and settle both promises. Selecting the mode
without IPC refuses before effects; old workers reject the unknown selection.

The fixed `authority-escaped-after-admission` selection creates one real async
descendant inside the private ALS capture scope after durable admission, before
key installation or lease acquisition. The descendant waits on a private gate.
Normal finalization first deactivates the scope and wipes its in-memory key, then
releases that gate. The descendant attempts the exact admission write through
the real durable writer and must receive `RECOVERY_GMAIL_CAPTURE_EXPIRED` from
its guard before filesystem effects. The coordinator awaits and bounds that
outcome outside the revoked ALS context, compares logical and full physical
state, and returns its safe verified diagnostic only after refusal and unchanged
state are proved. No task or rejection may remain detached when it returns.
This is revocation of an actual inherited scope, not a forged or missing scope
test, and it does not establish active-lease expiry or process-death acceptance.
The observation holds one fixed read-only journal connection from after
admission through the final comparison. Standalone SQLite read connections can
otherwise change SHM timestamps when opening and closing. The observer prevents
that measurement churn while retaining every file, byte, inode and modification
field in the comparison; it grants no journal writer and is always closed.

The fixed `expire-after-admission` selection only shortens the private deadline
after durable admission and before key installation. It then lets the actual
next key-installation guard reject the expired scope; it does not inject an
expiry-shaped error, replace the clock or restore authority. No intake lease has
been acquired, so normal finalization can revoke the scope and wipe its key
without an expired scope blocking lease release. The rehearsal retains the
admission, proves no key/result/intake or ownership change, then requires normal
capture and unchanged saved-result replay on retry. This is before-key expiry
coverage, not proof of expiry during an active intake transaction or lease.
Admission verification can materialize its ordinary read-only journal sidecars:
the rehearsal inventories them explicitly, requires an empty WAL and the normal
bounded SHM file, and compares all pre-existing files before further inspection.

The retained test facade uses the fixed `authority-negatives-before-source`
selection. It runs compiled probes after normal production lease acquisition and
receipt construction, before the first source journal save. The selector exposes
no scope, permit, callback, path override or CLI option. Ordinary capture does
not select or run these probes. Older workers reject the unknown test selection;
their production capture protocol is unchanged.

The probes compare exact logical journal bytes and a bounded physical prepared
tree inventory immediately around each operation, including WAL/SHM bytes,
inode/link identity and modification metadata. Unstable reads are inconclusive
failures. Only after every fixed refusal and unchanged-state check succeeds does
the child return the safe `AUTHORITY_NEGATIVES_VERIFIED` diagnostic. That error
is not a signed completion result. A subsequent normal invocation still has to
complete capture and prove unchanged seeded run/artifact history and saved replay.

For the nested journal-guard probe, the physical snapshots surround the allowed
outer transaction. Inside that transaction the matching-lease borrowed journal
snapshot proves unchanged logical state around the nested refusal. This avoids
raw reads of SQLite byte ranges locked by Windows without excluding those files
from the before/after physical comparison.

Ordinary positive controls establish valid create/save/artifact arguments, valid
snapshot restoration into an empty journal, and catalog initialization and
revision-aware writes. In capture, restore targets its necessarily populated
journal: its exact scope refusal proves the early gate, not an otherwise valid
restore destination. Likewise the unversioned existing-catalog write probes the
entry gate; a separate valid new-catalog initialization probes an operation that
would succeed normally. The import probe proves its entry gate before parsing or
loading, not a successful ordinary import of the synthetic fixture text.

Wrong-scope acquisition and wrong-owner/fence guards retain the distinct Gmail
lease-identity error. Renew/release retain their ordinary fencing rejection;
these are labelled fencing controls rather than Gmail-gate coverage. Nested
journal guard misuse retains its existing error. Snapshot export inside a
matching outer journal guard remains an intentional borrowed read; the export
probe exercises the unguarded transaction path, which must refuse.

This packet does not complete #109: expired/escaped scope, runtime/data drift,
nested retained execution, multi-batch/prospective-parent composition, Monday and
invalid-message cases, hard death, stale lease and lost-response acceptance
remain required alongside the other contract gates below.

The pure evidence checkpoint in
`src/lib/ingestion/recovery-gmail-capture-admission-proof.ts` implements bounded,
domain-separated signed intent/result records and exact original/prior/current
inventory and journal projections. It recognizes journal-before-file restart
states without relaxing the ordinary batch proof. A completed prefix is bound by
an ordered count/digest; all supplied predecessor pairs are still revalidated.
The unfinished admission family must be explicitly supplied and cannot select a
different batch or correction on retry.

These are detached evidence functions, not an executor or permission grant. The
future closed executor must prove complete physical enumeration, runtime and DB
identities, exact lease provenance, and normal MIME/receiver admission before
effects. A saved signed result must be observed before acquiring a new lease and
returned unchanged after a lost response. The admission timestamp records intent;
it never substitutes for the source's actual first observation. Extract and reuse
normal intake's preparation when validating journal-first repair, including every
receiver-profile and sender-date field. `prepareSteveEmailCapture` now exposes
that shared content validation and receipt identity calculation without opening
files or a journal. Ordinary capture uses it too, owns its inputs before parsing
awaits, and retains the real journal admission clock. FULL-message traversal is
bounded to 100 visited parts. This helper does not authenticate Gmail acquisition
or authorize persistence. Draft executor and effect guards are being validated
against the requirements below; their presence is not an acceptance claim.
Detached evidence and returned reports grant no recovery capture/load or
activation permission.

The executor's intent additionally binds `preparedImmutableTreeSha256`: the exact
initial prepared inventory excluding only journal main/WAL/SHM bytes and the exact
platform working-key path. Later selected intake additions are removed from that
comparison only after their individual authenticated delta is proved; the fixed
intent/result/key family is checked separately. Catalog and runtime files remain
included. Before any admission exists, inspection proves the complete original
prepared tree and uses its authenticated journal snapshot with preparation's
specified expiry reset. It does not open SQLite: even a read-only SQLite open can
materialize WAL/SHM files. After durable intent, actual journal snapshots and
separately checked database/sidecar identities govern the permitted logical delta.

## Implementation checkpoint, October 22

The draft closed executor and parent/CLI handoff now pass a genuine retained-worker
fixture with deleted original roots and relocated npm. It exercises read-only
inspection, direct-execution refusal, journal-first interruption, exact repair,
explicit correction, preserved observation and completion replay without a new
lease. The targeted intake/retirement/proof/framing/lease/CLI batch passed 125
checks; the final retained-worker and ordinary installer batch passed eight.
These checks do not prove the complete acceptance matrix below.

Still required for #109: authenticated adoption of complete saved installer/intake
stages, every canonical-file interruption, active-scope SQL/catalog/escaped/expired
and drift probes, multiple selected batches, and Monday/invalid-MIME refusal
rehearsals. Saved stages currently refuse rather than being silently removed.
This checkpoint does not complete #109, #106, #78 or the Friday delivery goal.

The production CLI entry is `operator-recovery.js capture-gmail` with `--file`,
`--key`, `--receipt`, `--destination`, `--npm-cli` and `--batch-id`. Optional
`--corrections-file` points to a private JSON message-ID-to-parent-receipt map.
It accepts no repository, run, workflow, token or activation option. These are
recovery-fixture/operator interfaces, not approval for a live recovery operation.

```ts
interface RecoveryGmailCaptureInput extends RecoveryRuntimeInput {
  batchId: string;
  correctionOfByMessageId?: Record<string, string>;
}
interface RecoveryGmailCaptureReport {
  status: "capture-complete";
  activationAllowed: false;
  captureAllowed: false; // The report grants no subsequent capability.
  batchId: string;
  admissionSha256: string;
  resultSha256: string;
  receipts: Array<{
    receiptId: string;
    sourceSha256: string;
    firstObservedAtEpochMs: number;
    disposition: "ready" | "review-required";
  }>;
}
function resumeOperatorRecoveryGmailBatch(
  input: RecoveryGmailCaptureInput
): Promise<RecoveryGmailCaptureReport>;
// Retained module entry: independently authenticates inputs; never mints from a report.
function executeRecoveredGmailBatchCapture(
  input: RecoveryGmailCaptureInput
): Promise<RecoveryGmailCaptureReport>;
// Dedicated test facade, fixed interruption enum only; no injected executor/permit.
type CaptureInterruption =
  | "admission-saved"
  | "key-installed"
  | "source-committed"
  | "capture-files-written"
  | "result-saved"
  | "admission-stage-flushed"
  | "admission-linked"
  | "key-stage-flushed"
  | "key-linked"
  | "result-stage-flushed"
  | "result-linked"
  | "intake-stage-flushed"
  | "intake-raw-stage-flushed"
  | "intake-raw-published"
  | "intake-source-stage-flushed"
  | "intake-source-published"
  | "intake-receipt-stage-flushed"
  | "intake-receipt-published"
  | "intake-approval-stage-flushed"
  | "intake-approval-published"
  | "intake-manifest-stage-flushed"
  | "intake-manifest-published";
```

The parent and retained coordinator share one fixed interruption whitelist.
The test facade cannot inject a callback or permission. Flushed-stage and linked
checkpoints preserve files only for the private fixed-point interruption error;
arbitrary caller errors retain the ordinary cleanup behavior. These focused
exception-based checks establish exact orphan/alias repair, not supervisor
termination, power-loss durability or stale-lease recovery. Those rehearsals
remain separate acceptance requirements.

Intake file checkpoints distinguish flushed staging bytes from publication of
the canonical RAW message, source text, receipt, correction approval and message
manifest. A publication checkpoint follows normal rename and directory flush,
or the exclusive link when adopting a previously flushed stage. The latter can
leave the one exact canonical/stage alias pair for the next normal leased retry
to clean. File-specific checkpoints still require the private active capture
scope and exact selected path; they are not callbacks or a scope constructor.
The generic `intake-stage-flushed` checkpoint retains its original behavior.

Approval-file acceptance needs a genuinely review-required existing receipt.
A new receipt captured with an explicit correction parent is immediately ready
and does not create a separate approval row/file. Exercise RAW/source/receipt/
manifest interruption on the pending-message fixture; exercise approval on a
second fixture normally replayed without a correction choice before retirement.
Its original review-only source row and first observation stay immutable while
the recovery invocation records and repairs the explicit approval.

1. **Compatibility is a real gate.** Base114 retained workers lack the new entry and the effect guards. They remain stage/inspect capable but cannot execute #109. Refuse `RECOVERY_GMAIL_CAPTURE_UNSUPPORTED_RUNTIME` before admission/key/intake writes. Support starts with newly captured v2 capsules whose exact retained worker contains the reviewed implementation and guards. No copying a new module into an old prepared tree, changing a prepared receipt, resigning original batch bytes, or importing host code into the retained worker. Recovering an already retired older capsule requires a separately reviewed runtime migration, not this feature.

   Authenticated stage repair additionally requires capture executor version 2.
   PR121's executor version 1 does not implement this protocol; the parent and
   coordinator reject that older worker before executing repair. Capture a new
   compatible runtime rather than upgrading a prepared worker in place. This
   executor version is distinct from the capsule format's version.

2. Reuse `openPreparedRuntimeForAdmission`, archive/retirement verification, original-root byte authentication, and exact logical npm relocation proof. Initial admission requires the entire unchanged prepared tree, signed prepared receipt, current Node/ICU/executable/worker/lock/package, existing physical path/link/Git-root validation, and matching physical destination/npm. Preserve the prepared-runtime contract's already allowed internal relative dependency symlinks without widening it. Copy only bounded Buffers after size/type checks. Repeat runtime/receipt/physical checks around computation and effects; never dereference original root/tool paths.

3. Parent and retained child both prove the selection. Parent spawns only the archived `checkout/dist/.../recovery-gmail-capture-admission.js` entry with the existing signed bootstrap module boundary, cwd/worker-root checks and sanitized environment. A distinct executor marker may identify the invocation; it grants nothing. The existing static checkout/npm resolution boundary suffices: no new generated-build module allowance or bootstrap rewrite is needed. Exact expected exports/capability must exist before spawning; an old loader cannot be patched in place.

4. Use a small fixed binary stdin frame: version/magic, bounded canonical metadata, raw archive and retirement Buffers, 32-byte key. Enforce existing envelope limit `256MiB*1.4`, retirement16KiB, metadata64KiB and exact aggregate/trailing-byte rejection before concatenation/JSON parsing. Bind the ordered recipe by canonical digests referencing the immutable batch; do not duplicate RAW/FULL bodies in metadata or admission. Verify worst-case bounds for all100 allowed snapshots, correction entries and4096-byte physical paths before effects; explicitly refuse capacity overflow without truncation. Accept no token, fetcher, Gmail callback, caller account/edition/source, run ID, repository, workflow, or publication flag. Derive account/edition and every RAW/FULL byte from the one authenticated archived batch.

5. Persist and fsync a domain-separated signed immutable admission **before installing a working key or opening a writable journal**. Bind capsule/retirement/checkpoint/prepared-receipt/tree hashes; exact physical root/operator/npm and original logical root; key ID; batch path/hash/ID/account/edition/window/first-save time; ordered snapshot/raw/FULL/source hashes; explicit correction map; exact preexisting canonical receipt/approval evidence and prior completed admission/result digest. Sign intent/selection, not a fabricated future receipt observation.

6. Use a fixed private bounded `recovery-gmail-capture/<batchId>/admission.json` and `result.json` family, outside the operator/checkout subtrees but within the authenticated prepared root; private exact installer stages only. Reuse `installRecoveryIntent`/`readRecoveryInstalledFile` for small exclusive flushed metadata and `installRecoveredBackupKey` with a dedicated exact staging directory. Authenticate before adopting unique complete stages/exact aliases; conflicts, unknown or partial stages remain preserved/refused. Never overwrite a different admission or mint a new timestamp/nonce on retry.

7. One unfinished admission blocks a different batch/correction selection. Completed per-batch pairs remain authenticated evidence; subsequent selected batches require validation of all earlier completed deltas against the original baseline, bounded by the archived batch set (at most1000). Existing receipts shared across batches keep their original observation. This is a fixed per-batch evidence family, not a new general journal or mutable completion registry; do not silently restrict support to the first batch or treat a post-capture tree as a fresh unproved baseline.

8. A new coordinator owns its own private ALS: exact context, selected snapshot descriptors, phases, current message, production lease/fence, deadline and `active`. Only its closed executor establishes it; export guard/query functions, never a mint/with-scope callback, permission Boolean, or original-root allowlist. Reject overlap/nesting with import/retirement/capture contexts. Set inactive in `finally`; escaped tasks and expired invocations fail every effect check. Durable intent is not an expiring permission: a retry establishes a fresh bounded invocation only after full revalidation, without rewriting intent. Keep lease lifetime within invocation budget; expired scopes cannot make new intake writes.

9. `private-artifacts.ts`: add only an effect-specific `"steve-email-capture"` operation, accepted for the exact active capture context. Default operations and `"weekly-import"` stay blocked by quarantine. Never make `hasRecoveredImportAuthority` true for this scope. `assertRecoveredImportInvocation` must reject when a capture scope is active, so no nested normal import/build/freeze/dispatch can begin.

10. `operator-installation.ts`: retain unconditional retirement refusal for this feature; a staged replacement has a quarantine marker, not an own-retirement exception. Add a capture-context effect check to the generic writable assertion. **While capture is active, untagged/general writer calls fail**; narrowly tag only exact intake invocation and journal open/intake/own-lease paths. Existing sqlite-store mutators call the untagged assertion, so they fail before opening/committing catalog SQL. If tagging cannot close every catalog write entry, add an explicit deny hook in those entries; post-hoc catalog comparison is not enough. Outside capture, existing behavior stays unchanged.

11. `weekly-run-journal.ts`: constructor must require the exact existing schema3 prepared journal and guarded main/WAL/SHM identities, never initialize/migrate another DB. Add effect checks **before every SQL mutation**, including paths bypassing `transaction` (`renew` under `guardedLease`). Only production acquire/renew/release for this context's exact owner/fence, and exact selected `source`/`correction` rows are permitted. Central transaction defaults deny under capture; `create`, `save`, stage/artifact writes, restore/import/schema paths, other scopes and unrelated evidence all reject before SQL. A generic installation/quarantine bypass is insufficient.

12. `steve-email-intake.ts`: preserve actual receiver/MIME/edition checks and share their existing pure preparation where useful; never treat batch HMAC as email admission. Guard the exact invocation before and after async MIME parsing, immediately before each source/approval journal commit, and before each directory/file effect. Gate `privateDirectory`/`once` and the durable helper's stage/install/rename boundaries, not merely the outer capture call; a narrow `encrypted-backup.ts` hook is needed for those inner effects and key installer cleanup. Bind original snapshot account/message/RAW/FULL/received/observed hashes, selected correction, derived receipt/delivery/source identities and exact output bytes. Only `message.eml`, `capture.json`, `source.txt`, `receipt.json`, optional exact approval, and their necessary parents for selected messages/bodies may be written; duplicates may reuse a validated original receipt.

13. Keep intake's `admittedAt = Date.now()` and Monday refusal unchanged. Batch save/observation/admission-intent time never becomes first capture time. A new Monday source still refuses; an already journal-committed Friday source can repair files later while preserving its exact first observation. Explicit correction approval retains its actual commit time; never infer newest-message approval. Empty parent values and unrelated, conflicting or competing correction selections fail before widening effects; an empty map requests no new approval. A recipe may reference an earlier unambiguous source in the same batch when no receipt existed at the checkpoint; this is a prospective parent, never an admitted one. Normal intake must actually admit that source as ready before the child's effect. Refuse forward, cyclic, self, ambiguous and known review-only prospective parents.

14. Journal-first restart is a distinct allowed state, not "uncaptured". Authenticate the original baseline plus the exact own added source/approval rows and selected snapshot recipe even if corresponding canonical files are not yet complete. The ordinary full pure proof remains strict and must not be weakened to accept partial evidence. Reinvoke the normal intake path with the same selected snapshot to finish only missing exact files; existing different bytes fail. No new first-observed time, duplicate receipt, or source refetch is permitted after journal commit.

15. Intakes use `writeDurableFile`, which may leave crash-stage files before rename; `once()` alone does not authenticate/adopt them. Stage repair must use a narrowly owned exact-path check: unique complete expected-byte stages/exact aliases may be adopted under the same lease; unknown/partial/conflicting artifacts are retained and fail closed. Installer metadata candidates use the exact target basename followed by one or two `.pid.hex16.tmp` suffixes; intake candidates use exactly one suffix and only the selected account/message/body recipe paths. Authenticate the signed admission, completed prefix and exact prospective bytes before interpreting a candidate as evidence. An admission candidate does not permit SQL/key effects until it is installed canonically. Reuse its exact signed bytes and timestamp; reuse authenticated key encoding rather than generating new ciphertext. Permit two hard links only when the canonical target and its one owned stage are the same inode; a third link refuses. Ordinary unrelated filenames in a shared installer stage directory stay untouched; the capture coordinator separately validates its entire owned metadata namespace. This is not a broad tmp-file omission/deletion rule, and arbitrary partial-file crashes remain outside automatic repair.

16. Each assertion validates the **allowed delta**, not a mutable-directory exemption. Original archive/batches/receipts/approvals and original run rows/artifacts remain byte-identical; all nonproduction ownership remains at the prepared baseline; only known own production lease bookkeeping may change. All added intake rows/files must derive from authenticated admissions and the current exact selected recipe. Check snapshot logical digest and identities, sidecar/DB inode/link safety, and actual physical files before/after each durable effect and before reporting success.

17. Catalog files/sidecars, configuration, weekly state, retained runtime/dependencies/bootstrap, physical npm, prepared/quarantine markers and unrelated intake remain exact. #109 need not open catalog SQL at all: unchanged prepared physical catalog plus original ledger revision is sufficient. Journal logical delta is checked through the existing readonly snapshot mechanism; guard readers inside an active journal transaction must use a consistent visible snapshot without recursively writing/acquiring leases. Never omit whole SQLite/intake trees from proof.

18. Key installation is its own private phase, pinned to the archive key ID and exact destination/stages; no key generation/export or caller-selected key path. Check installed DPAPI/plaintext key equals supplied authenticated key on every retry. Signed terminal result binds admission, exact canonical receipt/approval/capture hashes and its original+prior+own logical evidence projection, normalizing only permitted production lease bookkeeping. Later known completed admissions extend that projection; arbitrary later rows cannot be ignored. It is not a general prepared-tree replacement. Result repair reuses exact bytes. A valid result candidate or canonical result with an owned alias remains `capture-partial` until the retained child installs/cleans it; the parent must not return early. Completion-only cleanup of current or prior authenticated families must not acquire a new capture lease. Lost response after result must verify current own completion and return it without replaying capture effects.

19. Invalid/spoofed RAW/FULL snapshots can legitimately be archived pending evidence. Normal intake must still refuse them, leaving immutable admission and already completed selected messages available for diagnosis/retry. Return safe errors/redacted hashes only; no result claims complete if any selected message remains unadmitted or partial. Do not delete failed admissions to unlock a different selection.

20. Existing PR114 `inspect-gmail` requires an unchanged prepared tree and should continue to refuse post-admission deltas. #109's coordinator/result observer must authenticate its own admission-aware progress instead; do not quietly widen the ordinary inspector or batch reader. Returned success has `activationAllowed:false`, `captureAllowed:false`; it authorizes neither #110 source-to-load nor a freeze/remote operation.

21. Delivery order: (a) reviewed effect-specific journal/installation/intake guard tests with ordinary paths unchanged; (b) pure selection/admission/delta and journal-first repair validators; (c) closed retained executor plus exclusive durable intent/key/result handling; (d) parent facade/CLI and composed fixture. Do not add the quarantine exception before the guards and exact delta validator exist. Root owns integration/CLI/docs; authority owner handles coordinator and scope; bounded fixture work stays separate. A new compatible capsule/runtime is needed for effect rehearsals.

22. Required tests: real multi-message signed acquisition, first message previously captured, delete old roots/tool, prepare relocated exact npm; offline capture with HTTP/token callbacks unavailable; stable duplicates/first observations; explicit correction and review; actual new Monday refusal; interruption after intent/key/source journal commit/each canonical file/result and exact replay/lost-response repair. Include valid complete installer orphans, partial/ambiguous refusal, unchanged catalog/runs/artifacts/config/npm, and multiple selected batches with one unfinished admission blocking another.

23. Authority negatives: direct/forged/expired/escaped/nested scope, wrong capsule/key/preparation/runtime/npm/physical mappings, old worker lacking capability, substituted snapshot/account/edition/RAW/FULL/message/source/receipt/parent, changed admission/result and stage links. Attempt normal import, every journal run/artifact/restore/other-scope mutator, direct catalog transaction/write and arbitrary file path inside capture; each must fail before its effect. Inject drift between outer verification and inner SQL/file check, and retain failed fixtures/process diagnostics.

24. No current capability grants #110 loading or activation. Source-to-load still needs its own selected-ready-receipt admission, fresh canonical context and exact catalog/run delta. This packet intentionally does not solve runtime migration for Base114, automatic partial-file recovery, OAuth provisioning, schedules or live cutover; those boundaries must remain visible in acceptance claims.

## Invalid MIME retained-worker checkpoint, October 28

The focused `recovery-gmail-capture-invalid-mime-runtime.test.ts` acquires a
signed two-message batch through ordinary synthetic Gmail acquisition. Its first
message is captured normally; the second has consistent RAW/FULL
`application/octet-stream` content and ordinary intake refuses it with
`AMBIGUOUS_STEVE_TEXT`. No authenticated batch is edited after acquisition.

After retirement, deletion of the original checkout/operator/npm roots and
preparation with relocated npm, the real retained worker refuses that same
message twice. The pure selection retains its null plaintext hash; the invalid
message remains a capture obligation. Both attempts preserve the original
source/run/artifact rows and all original non-journal files, retain identical
admission bytes, produce no completion result, and remain `capture-partial`.
The test enumerates the entire new physical delta: admission directories/file,
working-key installation and ordinary SQLite sidecars only. Lease bookkeeping
may change journal bytes; it does not authorize source, catalog or run changes.

This proves the no-plaintext MIME case through the native retained executor. It
does not prove every malformed MIME variant, Monday source rejection, process
hard-death, stale-lease takeover, lost-response recovery, or selected-receipt
loading (#110). Those remain separate requirements of the complete plan.

## Canonical record byte identity checkpoint, October 28

Capture admission/result authentication now compares the original signed Buffer
with its exact canonical JSON/newline encoding. A targeted red test demonstrated
that UTF-8 decoding previously stripped a leading BOM and accepted that altered
byte representation. BOM-prefixed admission and completed-result records now
refuse without rewriting them. Canonical payload schemas, fields and signature
domains remain unchanged. The host-binding validator is shared with detached
selected-load intent proof; this creates no new capture or load capability.

### Selected-source first-load prototype

The selected-load executor is a private, bounded first-load path for an authenticated ready receipt. It derives the normal preflight, reviewed reconciliation, catalog delta and stage evidence before allowing the normal runner to load that source. The catalog write and final result are checked under the real fenced journal lease; the signed result binds the catalog and the expected journal after release. The recovery installation remains quarantined. First load and resume require the retained
executor module, checkout working directory, and fixed bootstrap arguments. Both
refuse extra Node options and environment overrides that can inject modules. The first-load plan rejects
an already-committed catalog run before writing execution evidence or installing
the backup key.

This is not yet a complete #110 recovery flow. Supported selected-load interruptions are reconciled against their authenticated execution baseline and guarded physical state; broader crash reconciliation, lost-response cases and later-load family composition still need to prove the full original-to-current delta. It grants no scheduler activation, publication, cutoff, or live-operator authority. Failure fixtures and immutable worker artifacts must be preserved for diagnosis.

New execution baselines authenticate the original start time, initial generation, admission and evidence digests, and ordered physical inventory. The strict canonical/HMAC codec is detached evidence; it does not by itself authorize a retry or prove a catalog delta. Earlier baselines without that time cannot be used as timestamp evidence.

The detached catalog-delta proof derives the normal source plan from the selected baseline and classifies only an unchanged generation-one catalog or its exact generation-two commit. It returns no load permission. Before any retry, a physical adapter still must authenticate the original archive and admission, inventory, SQLite identity and normalized rows, complete journal and artifacts, and the full load family.

The detached selected-load result verifier authenticates canonical receipt bytes and compares the admission, execution baseline, catalog, released journal, run state, and report identities supplied by the caller. The guarded-journal digest remains signed evidence requiring its own history proof. A valid signature alone does not prove physical state or authorize replay.

A version 2 completed result additionally binds the exact latest authenticated
version 2 successor. The read-only inspector reconstructs the journal before the
effective attempt, then the initial baseline, and excludes only the authenticated
settled successor namespace from the prior inventory. A version 1 result cannot
stand in for a successor-bound result. Active or chronologically invalid leases,
mismatched successor hashes and incomplete physical evidence refuse. A complete
authenticated unsettled version 2 tail can be settled under both writer guards
only when its pinned inode transition and exact pre-acquisition journal match;
a fresh full inspection precedes retry. Native linked-alias and candidate-only
crash, settlement and replay tests passed; adversarial native races and death
during settlement remain outstanding.
A guarded pending-intent retry can install a version 2
successor only after the previous signed deadline and observed lease expire. It
revalidates the predecessor chain and physical evidence under journal and catalog
writer guards before installation, then binds the result to that successor. A
private native tests exercise one and two interrupted leases, active-lease
refusal, expired retries and replay of the completed result. A signed chain alone
supplies no anti-rollback witness; other interruption points and partial
successor installs still require independent acceptance.

The detached first-attempt journal proof compares original and observed intake evidence, unrelated runs and artifacts, ownership fence, selected run stages and exact artifact bytes against the normal selected-source plan. It recognizes a synthetic committed-catalog/load-running gap and a completed retained-worker journal; it refuses unproved retries and grants no load permission. Physical file and canonical SQL validation, process-kill acceptance, and replay composition remain required.

A retained-worker interruption test observes a private fixture catalog commit, stops that exact child, and checks the generation-two catalog and load-running journal against the saved baseline and selected journal proof. Native interruption and replay tests also exercise supported resume paths and compare retained physical inventory; they do not establish all interruption points or later-load family composition.

The detached read-only canonical SQLite observation verifies schema, normalized rows, integrity, generation, and regular unlinked file identities in a single read transaction. The real commit-gap fixture now uses it after the child exits. This observation is not a writer lock or permission; any future recovery mutation must recheck under its own transaction.

The detached first-attempt physical-delta comparison anchors the signed original inventory and permits only the selected execution baseline, fixed report, working key, encrypted snapshot, and fixed staging directories to differ. It validates changed file bytes and rejects unknown files or missing original entries. It passed against a real killed-worker commit-gap fixture; residual temporary files and completed-result files are presently refused. The caller must still authenticate actual enumeration and SQLite identities and hold the proper writer guard before mutation.

The first-attempt interruption inspector restores the authenticated original capture baseline from retained evidence, including preparation’s ownership-expiry normalization, and composes canonical SQLite, selected journal, and fixed physical-tree comparisons from actual files. It reobserves the tree, catalog, and journal and returns no writer authority. A genuine killed-worker commit-gap fixture passed and an unexpected file was refused. Concurrent mutation, staged aliases, multiple load families, writer-locked resumption and replay still require separate proof.

Interruption inspection reports whether the observed production lease is active, expired, or released at the actual observation time; it grants no takeover authority. A read-only SQLite BEGIN IMMEDIATE does not exclude a writer. The existing journal guard nested around an owned canonical catalog transaction was tested to exclude competing writers on both databases. A resume coordinator must reacquire and recheck under those real locks after lease expiry.

A closed first-attempt commit-gap resume now refuses an active lease, records a signed resume intent, obtains the next fence after expiry, and rechecks the unchanged inspected journal plus canonical catalog while holding both journal and catalog writer guards. It invokes the normal runner to recover the existing committed import and signs its result. A genuine killed-worker fixture passed active-lease refusal, natural expiry, guarded resume, fence increment, receipt authentication, unchanged catalog generation, and duplicate refusal. A crash during this resume, a lost response, staged aliases, and later-load composition remain fail-closed and require additional recovery proof. This does not activate scheduling or grant live-operator authority.

A version 3 rollback replay intent binds the generation-one catalog and its
original ledger revision. Retry requires the authenticated load-running journal,
no load artifact, an expired owner, and a matching physical inventory. Any
retained precommit snapshot must decrypt to the original ledger. Completion
requires the exact planned generation-two catalog, the matching final backup,
and the ordinary signed result and journal proof. A native test killed the
fenced worker before commit and verified rollback, active-lease refusal, one
successful retry, and an unchanged subsequent replay.

A second worker death after replay commits and before the load journal advances
can resume from a settled rollback intent. Inspection proves the exact committed
catalog, reconstructs the original inventory and journal from the signed intent,
and checks the retained original encrypted backup separately from the observed
backup. After both the signed deadline and observed lease expire, the successor
uses the committed import to finish the journal without writing the catalog again.
The native two-worker test verifies both interruptions, refusal during the lease,
a matching final encrypted backup, and an unchanged repeated result. Later
journal interruption points and additional load families require separate proof.

A version 3 completed result binds a private history manifest and the exact
selected-load identity. Under the completion fence the worker installs bounded
chunks for the final encrypted backup, guarded journal, and pre-result physical
inventory. The result is installed after all chunks settle. The worker checks
the files again after journal release. Inspection independently verifies the
retained bytes and current catalog and journal, with a distinct proof for a
direct load and the existing intent and successor checks for a resumed load.

Before installing history, the worker signs a completion intent for the exact
chunks, manifest, guarded and released journal, and final result. Inspection can
verify an interrupted installation and identify the first missing file or owned
stage without changing it. Once the recorded lease expires, settlement acquires
the journal writer lock and then the canonical catalog writer lock. Under both
locks it rechecks the intent and physical prefix before installing the remaining
signed bytes. It preserves the journal and its recorded fence. A subsequent
request verifies and returns the same signed result.

Read-only next-receipt inspection requires one completed result with authenticated
history and a released journal. It verifies that the next receipt was already
ready in the anchored capture family, checks its exact canonical files, and
derives a fresh import plan from the verified post-load catalog. The inspection
commits the predecessor result, history manifest, catalog, generation and journal
to the ordered load-family digest.

The version 2 selected-load admission signs that ordered predecessor digest,
the generation and exact catalog, journal and physical inventory commitments,
and the new selector, runtime and prospective import plan. Authentication
reobserves the original prepared host and derives those commitments again.
The saved time and bytes are reused on retry.

The retained worker installs the next admission under the journal writer guard
and then the canonical catalog writer guard. It rechecks the released predecessor
and the full physical inventory under both locks before the first write. On retry
it verifies the exact admission-only subtree and its owned stage, with every
other path still included in predecessor verification. The installer preserves
the catalog and journal and settles only the signed admission.

Execution for a second selected receipt reuses the normal fenced runner. The
worker signs the predecessor family, effective generation-two catalog, released
journal, and full physical inventory in its v2 execution baseline. The worker
installs that baseline under both writer guards, then admits only the second
run and its planned effects. Evidence and journal rows from the first load stay
pinned. The new result signs history for the resulting catalog and binds the
admitted predecessor. The fresh execution entry refuses a repeat once the
second execution baseline exists.

Completed second-load replay reconstructs the released first-load view from its
retained encrypted catalog, guarded journal and physical-history commitments.
It verifies that result again against the archived capture baseline and original
run delta. It then checks the live catalog, journal, encrypted backup, import
report, and physical delta for the second run before returning the original
signed result without changing either load.

Second-load interruption inspection verifies a running load with no load
artifact. It distinguishes the exact generation-two predecessor catalog from
the exact generation-three committed delta. The inspection checks the original
journal rows, current owner, reviewed report if present, and the allowed
encrypted backup transition. It reports lease state and preserved evidence.
A guarded retry waits for the observed lease to expire, then signs a resume
intent for the exact interrupted catalog, journal and file inventory. It
installs the intent under the journal and catalog writer guards, advances the
deterministic owner fence, and checks the same state in the normal fenced runner.
A rolled-back load reruns its reviewed import. A committed load completes its
journal from the committed import. The result binds the resume intent, and
completed replay reconstructs the prior interrupted journal and inventory
before accepting that result.

If a retry worker stops with one exact signed intent stage, inspection retains
the original expiry and fence. The guarded installer rechecks the intent and
stage identities before adoption or unlink. It permits disappearance of that
stage only when its exact file remains installed at the canonical intent path.

### Inspect a third retained receipt

The read-only third-receipt inspector verifies the first two completed loads
and their released journal at catalog generation three. It binds the ordered
first-load family, second admission, execution baseline, result and history,
together with the current catalog, journal and physical inventory. It verifies
the third receipt inside the original capture family and derives its normal
import plan against the generation-three catalog. The report carries hashes
and run identifiers. It preserves the two previous results, the encrypted
backup and the third receipt's pending status.

The original and second-load formats remain valid. A future third execution
needs its own authenticated baseline and evidence for interruption, replay and
settlement after generation four. The inspector keeps the replacement
quarantined and grants no capture, load, freeze or activation permission.

The detached v3 admission binds that plan to the exact retired archive,
retirement receipt, prepared host, both predecessor selectors and the signed
second admission. It also binds the third source, runtime and original intent
time. A replay verifies the versioned signature first and then re-derives the
entire current plan. It returns the exact retained bytes. Keep the signed
intent private. The retained installer consumes only this signed admission. Its
scope stops at the fixed admission evidence and grants no third writer access.

The installed-intent observer authenticates the v3 format before examining the
exact third run directory and its admission stage. It binds the archive,
retirement, prepared host and both predecessor selectors. It can recognize
an absent intent, a partial directory or the exact installed bytes while
rechecking the original generation-three family and unchanged live catalog
and journal. An unrelated file or directory refuses the observation. The
ordinary second-load path still requires its exact inventory.

Before third execution, the start-evidence builder requires its exact settled
admission and the released generation-three catalog and journal. The v3
baseline signs the intended start time, prepared receipt, two-load prefix and
complete physical inventory. It binds the projected predecessor inventory and
the installed third admission separately. Authentication reads the original
signature first and compares every field against the current host. This
checkpoint prepares detached evidence and does not install a baseline or
start an import.

The separate installed-start observer authenticates the detached baseline and
recognizes only its fixed target and staging directory. Empty staging, a
flushed candidate and the exact two-link transition report staging. A settled
file reports installed. Before replaying the two-load proof, the observer
checks that removing only this baseline prefix yields the entire signed
pre-effect inventory. The prior inspection and installer continue to refuse
the extra files. This observation opens no writer and changes no files or SQL.

The Windows operator fixture exercised all four start states, a changed signed
baseline and an unexpected stage file. It verified that the two earlier loads,
the released generation-three journal and its exact encrypted backup remained
intact. Generation-four execution and post-effect replay require further proof.

The signed predecessor-history reader binds that installed third baseline to
the complete authenticated first-load proof and the second load's settled
completion. It reads the second load's signed journal, exact encrypted backup,
manifest and result from retained history. The canonical earlier load
directories and installed third admission remain pinned to the actual tree.
The fixture changes the shared backup and proves the older bytes are recovered
without reading the replacement as history. It refuses a changed baseline, a
missing admission stage or an extra predecessor file.

The returned catalog and released journal are historical. This witness leaves
the current SQL and shared backup untouched. Re-derive the third plan and
check the full live generation-four delta before authorizing execution or
claiming settlement.

The historical plan path replays the full second-load catalog, run and
settlement verification against this witness. It then re-derives the same
third receipt and import report from the original authenticated capture
family. The complete v3 admission and signed start must equal the re-derived
values, including the exact source digest, expected report, original start
time and ordered predecessor commitments. The result identifies itself as
historical evidence that still requires a live delta proof.

The native fixture verifies this path with a changed shared backup. It
preserves that backup and proves the third receipt, run identity, pre-effect
catalog and journal from signed evidence. Substituting a prior receipt
refuses. There is no generation-four execution or settlement in this path.

### Fresh third execution profile

The third execute command consumes a private detached copy of the exact
installed v3 start, together with the existing archive, retirement receipt,
prepared host, predecessor admission and three distinct receipt selectors.
The retained worker checks both private stores and preserves both predecessor
trees. Its lease deadline is bounded by the signed start. An elapsed start
refuses before writes. A fresh start requires an unused report path and reads
the existing working key. The fixed weekly runner stops at load.

The parent verifies the exact generation-four catalog, run, report, encrypted
backup and released signed settlement before accepting success. It can
return that already-settled proof without starting another worker. An
interrupted third execution requires a separate, verified recovery path.
The CLI exposes no freeze, publication, scheduler or activation options.

### Install the third start evidence

`prepare-third-selected-load-start` writes an exact private baseline outside
the prepared host. `install-third-selected-load-start` consumes that
baseline through the closed retained Windows worker. Both take the existing
prepared host, archive and retirement inputs, three selectors and the signed
second and third admissions. Supply the baseline path in
`--third-execution-baseline-file`.

The installer pins the prepared receipt and rechecks the catalog and weekly
journal under both private store transactions. It writes only the fixed
baseline and its stage. It can finish an exact flushed candidate or its linked
transition, preserving the settled predecessor evidence and ownership fence.
The parent independently reads the exact installed baseline before returning.
No third catalog effect or publication is part of this command.

The Windows job helper observes both empty job accounting and the root process
handle within the same deadline. A brief gap between the two observations
does not establish an exit. An invalid handle or deadline still fails closed.

### Inspect the third-load catalog commit gap

`inspect-third-selected-load-interruption` takes the same prepared host, three
selectors, signed admissions and detached start file as
`execute-third-selected-load`. It independently authenticates the installed
start and both predecessor loads, then reads the canonical SQLite catalog and
weekly journal. It recognizes generation four with the exact third import
committed, its first load attempt still running, the original third owner still
recorded and no load artifact. The lease result reports its observed expiry.

The signed inventory must match the complete live tree after accounting for the
installed start and its stage, and the exact third import report. The encrypted
backup must still match the generation-three bytes committed by the start
evidence. A refreshed or staged backup, an advanced journal, or any additional
run file requires a separate proof. The command reads both stores again before
returning, and grants no authority to acquire a lease, finish the interruption,
or publish.

### Prepare the third-load retry intent

`prepare-third-selected-load-resume` takes the same inputs as the interruption
inspector and an output path in `--third-resume-intent-file` outside the prepared
host. It rechecks the exact original commit gap and requires that the first
worker lease has expired. The detached signed record binds the generation-four
catalog revision, original journal and physical inventory, inherited backup,
report, completed predecessor prefix and original start. It pins one successor
fence and a three-minute retry deadline. Repeating preparation verifies the
existing intent against the same state and deadline before returning its digest.

The independent completion verifier can also recognize a settled retry. It
checks that the original catalog commit predates the first lease expiry,
reconstructs the original gap from the signed history, and verifies the
released successor journal and result against the installed intent. These
checks do not install the intent, acquire the successor lease or execute the
retry. Those operations require a separate guarded worker.

### Complete the third-load retry

`resume-third-selected-load` takes the same options as retry preparation, with
the detached signed intent as private input. The parent compares it with the
live commit gap and the retained worker checks it again. The worker pins both
SQLite databases and installs the intent under the journal and catalog guards,
then acquires the one successor fence. It recovers the already committed
import, preserves the report and catalog generation, updates the encrypted
backup, verifies the load journal and seals the result. The parent verifies
the released result independently. A repeat with the same intent returns that
result from retained evidence.

Before successor acquisition, rerun with the same detached signed intent.
Under both guards the worker can settle the fixed empty stage, its one complete
matching candidate, or its verified two-link alias, then use the same successor
fence. It preserves and refuses partial bytes, conflicting files, unexpected
stage entries or a changed journal. An interruption after acquisition or during
completion needs a separate proof. Publication and activation remain separately
controlled.

`inspect-third-selected-load-acquired-retry` takes the same private inputs as
`resume-third-selected-load`. It recognizes a durable acquisition of the exact
installed retry intent when only the ownership row changed. The inspector
replaces that row in memory with the signed prior owner and verifies the original
journal hash, catalog, import report, inherited backup and complete inventory.
It reports the observed retry fence and lease separately from the original
journal. A changed run, backup or settlement record requires its own proof.
The inspection is read-only and grants no authority to take another fence.

`prepare-third-selected-load-retry-successor` takes the same inputs as the
acquired-retry inspector and a detached output path in
`--third-retry-successor-file`. After the observed lease and the signed retry
deadline expire, it signs the next fence against the exact acquired owner,
observed journal and complete inventory. It keeps the original signed retry
as the authority for the prior catalog and report. Repeating preparation
returns the same valid record while its evidence and deadline match. A future
worker must recheck the live state under both writer guards before using it.

`resume-third-selected-load-retry-successor` consumes that detached successor.
The launcher and retained worker independently authenticate the two records.
The worker pins the exact acquired journal and catalog under both writer
guards, settles only the selected successor, and takes its authorized fence.
It preserves the committed catalog and import report and refreshes the
encrypted backup before settling. Independent readback verifies the released
result against both ownership transitions. Replaying through the successor,
original retry, or third-load execution command returns the retained result.

`inspect-third-selected-load-backup-interruption` verifies a crash after
backup refresh begins and before any load artifact is recorded. The optional
signed retry and successor files identify the ownership to rewind. The
inspector compares the full catalog and journal with the original signed
proof and recognizes either one complete flushed candidate or the installed
snapshot for the exact generation-four catalog. It restores the inherited
backup only in the inventory comparison. It preserves both files on disk
and reports the live fence and snapshot digest without authority to finish
the load.

`prepare-third-selected-load-backup-continuation` takes the inspector inputs
and a detached output path in `--third-backup-continuation-file`. After the
observed lease and its signed deadline expire, it signs one next fence against
the exact unresolved snapshot, its relative candidate path when flushed, the
live journal, inventory and original load
proof. Repeating preparation returns the same valid bytes while the evidence
and deadline match. Preparing the record leaves the existing backup, candidate,
catalog and journal untouched.

`resume-third-selected-load-backup-continuation` takes the same proof files
and the detached continuation. The retained worker verifies the current
inventory and catalog again under both SQLite guards. It installs the exact
signed record, adopts a flushed candidate by moving its pinned file, or
reuses the already installed snapshot. If interrupted after the move and
before taking the new fence, a retry verifies the recorded candidate and
reconstructs the precise signed inventory before finishing the same run.
Once released, the command returns the verified result without a new worker
or another catalog import.

The command inspect-third-selected-load-backup-continuation-acquired takes
the same proof files. It verifies the exact retained continuation after its
next lease was acquired and before any load artifact was saved. The verifier
checks the live journal against the signed predecessor by reversing just
that lease. It rechecks the catalog, physical snapshot, complete inventory,
and inherited proofs. It reports the live lease and both journal digests as
read-only observations. Further execution needs separate evidence and
authority for a successor.

The command prepare-third-selected-load-backup-next-fence takes those
same proof files and a detached output path in --third-backup-next-fence-file.
It waits until both the acquired lease and the prior continuation deadline
have elapsed, then signs the exact journal and inventory for the next fence.
Repeating preparation with the same evidence returns the same record during
the new deadline. Preparation leaves the existing run and snapshot in place.
