# Durable Gmail acquisition handoff (#30)

Implemented same-host acquisition, replay, local loading and freeze contract for
#30. Windows OAuth provisioning and an explicit poll are available for operator setup. Supervisor integration and full portable batch recovery remain
unfinished. No live ledger or schedule change is authorized by this document. Keep the
manual capture/Friday commands unchanged. Reuse `readSteveGmailWindow`,
`captureSteveEmail`, `listRetainedSteveEmailSources` and the existing production
lease; add one private batch module, not another journal or transaction layer.

## API and identities

`captureSteveGmailWindow({operatorDirectory, expectedAccountId,
expectedEditionId, startEpochMs, endEpochMs, getAccessToken?, fetcher?,
correctionOfByMessageId?})` returns only `{status:'missing'|'captured', replayed,
batchIds, messageCount, receipts:[{receiptId, sourceSha256,
firstObservedAtEpochMs, disposition}]}`. It performs capture, not worker loading.
An explicit `replaySteveGmailBatch({operatorDirectory, batchId,
expectedAccountId, expectedEditionId, correctionOfByMessageId?})` also permits
offline repair/approval of a previously completed batch. A read-only
`readSteveGmailHandoffStatus(...)` reports pending/complete identities and counts,
never opens a journal writer, creates a key, requests a token or repairs files.

Bind account identity to the exact configured `expectedAccountId` string, also
used for capture and retained-source lookup; preserve the provider account string
inside each snapshot and require the reader's case-insensitive profile binding.
This avoids provider lettercase changing receipt namespaces. Operators must use
the same configured spelling as existing manual receipts; do not migrate them.
Validate the dated edition, integer half-open window, unique message IDs,
projected snapshot schema/limits and original internal-date/ID order on read.

`batchId = SHA256(canonicalJson([kind,version,accountSha256,editionId,start,end,
orderedPairsOfMessageIdAndRawSha256]))`. Preserve every complete projected
snapshot and its original observation time in the immutable payload. Unchanged
polls reuse the first durable bytes: require matching snapshot contents except
new poll observation times; refuse changed FULL metadata for an established
same-ID/raw pair. Changed/new messages, corrections or windows produce another
batch; overlapping messages converge through existing receipt IDs. Bind payload
to canonical physical operator path, key ID, batch ID and first durable-save
time; HMAC-SHA256 with domain
`zivv-steve-gmail-batch/v1\0` and the existing backup key (load, never replace).
Signing proves local provenance, not arbitrary uploaded email authenticity.

## Storage, replay and concurrency

Store only `operator/email-acquisition/batches/<batchId>.json`; this directory is
the registry. No completion marker, mutable cursor, journal kind/table/schema or
recovery-format change. Derive capture completeness by matching **every** batch
message to its validated canonical `capture.json`, raw/source hashes and existing
journal-anchored receipt. Reuse the read-only retained-source validator; expose a
narrow message-resolution helper there if needed, including duplicate message
IDs that share one body receipt. Never trust a bare capture.json lookup or a
receipt-ID count. Derive load completeness separately from exact worker evidence.
A missing remote window creates no batch and cannot complete pending local work.

Before token acquisition, authenticate and replay all capture-incomplete batches
for the configured account+edition, across retained windows, then return without
fetching. Capture-complete/load-pending batches do not suppress future polling:
review-required evidence must not prevent discovering later mail. Fetch outside
the lease. After the reader
returns the entire bounded window, acquire the existing production lease and
`guardOperation`, recheck pending work, and exclusively install/flush the whole
found batch **before any capture**. Preserve a newly fetched result even if
another batch became pending during HTTP; then replay pending batches in durable
save-time/ID order. Release that lease before sequential `captureSteveEmail`
calls, since capture acquires its own lease. Re-read canonical receipt evidence
after all captures; report complete only when every message resolves. An
existing identical-content batch adopts its first bytes; conflicting valid
contents, unsafe paths or invalid signatures refuse before capture/fresh fetch.

Keep the reader's 100-message/32 MiB serialized-snapshot bound; allow 64 KiB
additional batch metadata. Existing
`readRecoveryInstalledFile` caps at 16 MiB, so do not widen it or silently reduce
accepted windows. Use a dedicated bounded batch reader and the existing
`writeDurableFile` plus exclusive-link installation pattern: private ACLs,
canonical local paths outside Git, no symlinks, checked regular-file inode/link
identity, file/parent flush where supported and exact readback. A writable replay
may adopt a unique complete authenticated staging orphan or remove only its
proven installation alias. Preserve partial/ambiguous staging files and report
pending/refusal; never discard them or silently fetch around them. Read-only
status treats such files as pending and does no alias cleanup.

The retained registry and staging together are capped at 1,000 entries and
256 MiB of serialized files, checked before JSON parsing. Installation reserves
space for its temporary hard-link alias conservatively. Exceeding a bound returns
`GMAIL_BATCH_RETENTION_LIMIT`; it never deletes evidence or reduces the accepted
per-window size. Operator-assisted archival/retention remains part of #106.

## Admission, freeze and tests

No batch timestamp substitutes for `firstObservedAtEpochMs`: intake establishes
it at first committed receipt admission. Monday replay repairs an already
admitted receipt, but a still-uncaptured message gets
`SOURCE_WINDOW_REQUIRES_REVIEW`; retain its batch. Stop on capture failure,
derive capture-incomplete and replay the whole batch later without HTTP, including
after mailbox deletion. Existing capture repairs journal-before-file failures.
Reject unknown mapping keys; pass only explicitly selected `messageId ->
correctionOf` values to capture. No newest-message approval or inferred parent.
Capture-complete cached batches can be explicitly replayed with an approved mapping;
the existing correction journal remains the only approval authority.

The freeze pending gate runs under its existing lease: every message in
a batch first saved before cutoff requires a validated receipt and exact
successful same-delivery load (source hash and first-observed time), **even when
receipt first-observed time is at/after cutoff**. Review-required is never approval.
Keep existing weekly semantics and receipt/source-file checks. Authenticated
batches/stages after cutoff are excluded from this added temporal gate; malformed
or partial staging with no authenticatable time fails closed rather than being
silently classified as post-cutoff. An absent/empty batch area adds no key
requirement to the manual path. Read-only partial-capture status does not repair;
writable cached replay does. This closes the local acquired-before-freeze gap,
not the unavoidable crash interval before any complete remote result is saved.

## Explicit Windows OAuth poll

A Windows operator can provision the read-only Gmail OAuth grant under the
Windows identity that will run acquisition. Obtain the OAuth desktop client and a
refresh token for Gmail read-only using the operator's approved consent flow.
Keep the secret values out of shell arguments, environment variables, source
control and transcripts. Feed UTF-8 JSON containing `clientId`, optional
`clientSecret`, and `refreshToken` through a private stdin pipe from the
operator's secret manager to this command.

```powershell
node scripts/steve-gmail.js provision --credential-dir "C:\private\zivv-gmail"
```

Use a dedicated directory on a local Windows volume alongside the operator
store. The command restricts that directory to the current Windows user and
stores only DPAPI-protected values in `gmail-credentials.sqlite`. Repeating
provisioning with identical credentials is safe. To install a different grant,
use a new dedicated directory, prove its Gmail profile, and change the configured
path. Retain the old file privately until recovery has been verified. Reprovision
on replacement hardware or under another Windows identity. Keep this directory
outside the ledger, backups, and checkout.

Run `npm run build:etl` before using the script. Supply the confirmed account,
explicit Friday edition, and the half-open mailbox observation window in canonical UTC. For
example, this command selects a November window for an isolated run.

```powershell
node scripts/steve-gmail.js poll --credential-dir "C:\private\zivv-gmail" --operator-dir "C:\private\zivv-operator" --account "<confirmed-mailbox>" --edition "2026-11-20" --from "2026-11-20T08:00:00.000Z" --until "2026-11-23T08:00:00.000Z"
```

The poll replays pending cached batches before accessing credentials. Fresh
reads verify the Gmail profile and use the existing signed capture handoff.
The credential store serializes refreshes and commits a rotated refresh token before using the new access token. A competing poll reports a busy credential store for a later retry. If the OAuth provider revokes the old grant and the process stops before it can commit the replacement, provision a renewed grant in a new private directory.
A captured batch can contain review-required receipts. Corrections continue
through the existing explicit approval path.

The supervised poll can opt into stable mailbox evidence for an empty search.
It only searches through elapsed time, checks the same verified account before
and after listing, and requires the mailbox history ID to match across those
profiles. A changed cursor or an empty result with a positive size estimate
cannot support a missing-source notice. A verified captured message remains
usable when the mailbox changes mid-scan. This check describes the bounded Gmail
search and does not prove completeness beyond its configured window or search
scope. [Gmail profile history](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile)
and [message list pagination](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)
define the observations used here.

For one supervised invocation, use `poll-friday` with the configured private
credential directory, operator directory, confirmed account, expected edition,
and start of the search window. Use a start at or before Friday midnight Pacific
so the scan can include expected early arrivals.

```powershell
node scripts/steve-gmail.js poll-friday --credential-dir "C:\private\zivv-gmail" --operator-dir "C:\private\zivv-operator" --account "<confirmed-mailbox>" --edition "2026-11-20" --from "2026-11-19T08:00:00.000Z"
```

The command bounds the scan to the current instant and stops starting new
captures at Monday midnight Pacific. It retries only transient provider and
credential-lock failures, after two and eight seconds. Each attempt recalculates
the elapsed window and uses the retained handoff first. Only a completed stable
scan emits missing-source evidence. Captures and replay return receipt status
for review or loading through the existing private path. After the window
closes, use the existing explicit review path for late deliveries or pending
private evidence. This command does not install a schedule or send a notice.

Each supervised attempt gives the fresh Gmail search at most 60 seconds after
the access token is available. That single budget covers both profile checks,
pagination, and message bodies in addition to the existing per-request limit.
Cached batch replay and durable capture are outside the HTTP budget. An
expired scan reports `GMAIL_FRESH_SCAN_DEADLINE` without returning a partial
capture or a missing-source observation. The next explicit poll can recheck
after inspection of the failure.

For process-level supervision of one explicit poll on Windows, see the
[Windows Job runner runbook](windows-friday-job-runner.md).

## Recovery boundary still requiring implementation

The current operator recovery inventory rejects the new `email-acquisition`
tree with `UNCLASSIFIED_OPERATOR_ARTIFACT`. It does not silently omit the batches.
Do not delete retained batches to make recovery capture succeed. Issue #106
tracks authenticated inventory, successor-host admission and preservation of
pre-cutoff capture/load obligations. Batch signatures bind the original physical
operator directory; copying them to another host does not grant replay authority.
This gap must be resolved before unattended acquisition/recovery acceptance.
The [batch recovery plan](gmail-batch-recovery-plan.md) separates authenticated
inventory/read support from the closed capture (#109) and selected-source load
(#110) admissions; a pure proof result grants none of those permissions.

## Verification and remaining acceptance

Luna medium implemented the batch, resolver and local load seams and initial
tests. Sol high reviewed authority boundaries and identified source-binding,
late-arrival and aggregate-size gaps; root integrated the fixes and whole-path
tests. No measured token or monetary savings are claimed.

Tests exercise fake paginated API acquisition, duplicate IDs sharing one source,
stable real SQLite loads, cache-only repair, explicit correction approval through
the actual freeze stage, late pending/orphan installation, exact source binding,
partial/tampered/linked evidence and bounded storage. Acquisition/projection and
the existing intake tests remain the separate account/MIME/clock boundaries.

Full #30/#38 acceptance still requires credential setup, the installed supervisor,
broader process-kill/journal-before-file/missing-mailbox drills and #106 recovery
portability. The manual commands remain supported; no test activates a schedule,
publishes a candidate or sends a notification.

### Queue a missing-source notice from the supervised wake

The private `run-friday-wake` input can include `missingSourceNotice` with
an absolute `outboxDirectory` and a non-negative `maxEvidenceAgeMs` chosen
by the operator. Initialize that outbox separately and keep it outside the
shared operator store.

The wake queues a missing-source notice after the Friday alert deadline
only when the supervised mailbox scan confirms fresh absence and the loader
finds no retained source for the exact edition. A captured, retained, stale
or inconclusive source observation produces no missing-source notice. The
wake reports `noticeStatus` separately. `needs-attention` indicates that
queueing could not be verified, even when the load result is available.

The wake queues the notice only. An approved operator can review the
outcome and separately select the exact notice for delivery.
