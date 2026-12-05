# Friday monitor evidence

The monitor planner creates a deduplication key and a fixed notice payload from one evidence-backed observation of a named Friday edition. It has no clock, mailbox connection, delivery credentials, or scheduling entry point.

- A completed mailbox scan can support a missing-source notice only when it proves absence through Friday 18:00 in America/Los_Angeles. An incomplete or failed scan supplies unknown evidence. A fresh scan can establish absence after Friday while the edition is still unresolved.
- A missed-start notice requires an independent watcher with an explicit expected-start time and a fresh observation that covers that instant. A runner's own lease or an unreachable host alone cannot supply that evidence. An independently readable run record or another reviewed start signal is required.
- The evidence adapter supplies the current time and maximum acceptable observation age. Evidence at the due time and at the age limit is accepted. Stale evidence yields no notice, and malformed or future observations fail closed.
- Repeated evidence for the same edition, notice kind, and due time produces the same payload and key. The payload contains only those fields and a schema version.

The planner leaves `weekly:run-import` and the manual acquisition and publication path unchanged. It needs an authenticated evidence adapter, a durable notification store and an independent watcher before use. Delivery also needs private credentials and a way to reconcile a send whose result is unknown. Successful-release notices require separate live-and-recorded publication evidence.

A separate stage observer reads an exact named run from a canonical private
journal snapshot. It reports the first unfinished stage, its known safe
failure code, the shared production lease state at observation time, and retained identifiers
where available. A missing local run row remains a local observation. An
independent missed-start notice requires a separate source that can observe
the expected run when the Windows host is unavailable. A completed journal
stage still needs the verified-release and published-state checks before a
success notification.

A fresh named-run observation can also plan attention for a blocked, failed
or interrupted stage once its production lease becomes inactive. A blocked
stage calls for review. A failed stage calls for checking its retained
failure before resuming. A running stage with an inactive lease calls for
reconciliation before retrying. The plan uses a stable edition, run and
revision key with a closed reason and action. The same durable notice outbox
can record that plan, claim it once, and reconcile delivery after an unknown
outcome. Gmail stage notices contain the edition, stage, safe reason and
operator action. Private run IDs and raw error details stay in local records. An active lease, stale
observation, missing run, pending stage or completed run produces no
stage alert. The observation identifies local journal state and lease status.
The independent missed-start source remains separate.

## Queue an observed stage from the operator journal

Build the reviewed checkout and choose an existing private outbox directory
outside the operator store and all Git worktrees. Supply an absolute path.
Initialize the new database once with a private JSON document containing
`outboxDirectory`.

```powershell
Get-Content -Raw -LiteralPath "$privateOutboxSetup" |
  node scripts/friday-notices.js initialize-outbox
```

A stage observation uses a private JSON document containing `checkoutRoot`,
`outboxDirectory`, `editionId` and the exact `runId`. The command reads the
configured shared run journal and records the current notice in the same
outbox. The report contains the edition, stage, and queue status.

```powershell
Get-Content -Raw -LiteralPath "$privateStageObservation" |
  node scripts/friday-notices.js record-run-attention
```

These commands queue evidence for the separately configured delivery worker.
The operator configures the storage access and invocation.

The watchdog outbox adapter verifies the configured independent Ed25519 key
and the exact signed edition, expected start, result and covered-through time.
It measures freshness from the covered-through time. A new signature cannot
extend old coverage. An exact due-time observation can produce one durable
missed-start claim. A failed, uncertain or incomplete observation produces no
claim. The observer can sign a report from its configured registry using a
separate Ed25519 key. The signer binds the exact edition and expected
start. A registry query failure produces signed unknown evidence, which
cannot queue a notice. Deploying the registry, choosing the observer and
provisioning the key remain operational work.

## Queue an independent observation

The operator supplies a private JSON document with these fields.

- `outboxDirectory` points to the initialized private notice outbox.
- `editionId`, `expectedStartEpochMs` and `maxEvidenceAgeMs` come from the
  operator's approved edition schedule and evidence freshness settings.
- `publicKeySpkiBase64` is the independently provisioned Ed25519 public key as
  base64-encoded DER SPKI.
- `observationBase64` is the complete signed report from the observer, encoded
  as base64 without changing its bytes.

Build the reviewed checkout before queueing.

```powershell
Get-Content -Raw -LiteralPath "$privateWatchdogObservation" |
  node scripts/friday-notices.js record-watchdog
```

Supply the trusted key and schedule from operator configuration. Treat the
observer's report as input for `observationBase64` only. The command verifies
the signature and exact edition and start time, then checks evidence freshness
with the local clock. It reports the edition and queue status. An unknown or
stale report queues nothing. Replaying a valid report uses the existing notice
key. Delivery is performed by the separately configured worker.

## Produce a signed report on the independent observer

Build the reviewed checkout on the separate observer. Give it a private
JSON document with `editionId`, `expectedStartEpochMs`, `endpoint`,
`accessToken`, and `signerPkcs8Base64`. The endpoint and schedule come from
operator configuration. The key is the observer's private Ed25519 PKCS8 DER
encoded as base64. Deliver the credential and key through protected stdin.

```text
node scripts/observe-friday-start.js < private-observer-input.json
```

The observer sends an authenticated GET to the configured HTTPS endpoint
with the exact edition and expected start in the query. A successful
registry response is a JSON object with unique fields `kind`
(`zivv-friday-start-registry-observation`), `version` (`1`), `editionId`,
`expectedStartEpochMs`, `status`, and `coveredThroughEpochMs`. The status
is `started`, `not-started`, or `unknown`. A known observation supplies a
coverage timestamp from the registry's independently readable start
records. An unknown observation has null coverage.

The registry must establish coverage independently of the Windows runner.
Use `not-started` only when the complete observation supports absence.
An unavailable registry, error response, redirect, or invalid response shape
yields a signed unknown observation. Future-dated coverage fails signing.
Persist the report privately and use its exact bytes for `observationBase64`
in the outbox input. The outbox verifies the signature and decides whether
coverage is fresh enough to queue.

## Optional verified-publication notice evidence

A separate verified-release inspection prepares evidence for one success notice
per edition. It checks the native acknowledgement at its canonical control
ancestor, the exact candidate and its live verification, and the matching
published cutoff and membership in the weekly ledger. The verified manifest binds the frozen weekly edition separately from the site dataset version. Current production control
must be idle on that release. During another rollout, or after rollback or a
newer publication, the inspector refuses to announce a stale release.

The inspection returns the verified live link, exact count of additions, and
edition-scoped deduplication key. It performs no promotion append, ledger write,
or send. A later adapter must still attach the relevant coverage gaps and
reconcile delivery.

The optional coverage summary reads the exact retained manifest, event chunks,
artist records and venue records listed in the verified candidate inventory.
It counts shows without artwork, distinct artists missing a usable link or
cited listening note, and distinct venues missing a map location. The frozen
edition supplies membership. The summary reports counts only and ignores
entities that appear exclusively outside that membership. Missing or changed
artifact bytes make coverage unavailable.
